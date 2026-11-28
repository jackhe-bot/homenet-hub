#!/usr/bin/env python3
"""Forced-command SSH endpoint. Only owns managed Split DNS entries; never runs supplied commands."""
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
import yaml

CONFIG = Path('/etc/headscale/config.yaml')
STATE = Path('/var/lib/homenet-mesh-dns')


def validate_policies(raw):
    if not isinstance(raw, dict) or len(raw) > 128:
        raise ValueError('最多配置 128 个域名')
    out = {}
    for domain, servers in raw.items():
        if not isinstance(domain, str) or len(domain) > 253 or '.' not in domain or domain != domain.lower():
            raise ValueError('域名格式无效')
        if not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', p) for p in domain.split('.')):
            raise ValueError('域名格式无效')
        if not isinstance(servers, list) or not 1 <= len(servers) <= 4:
            raise ValueError('每个域名需配置 1 到 4 个 DNS 地址')
        addresses = []
        for value in servers:
            if not isinstance(value, str):
                raise ValueError('DNS 地址格式无效')
            ip = ipaddress.ip_address(value)
            if ip.is_unspecified or ip.is_multicast or ip.is_loopback or ip.is_link_local or '%' in value:
                raise ValueError('DNS 地址不能是回环、多播或未指定地址')
            addresses.append(str(ip))
        out[domain] = list(dict.fromkeys(addresses))
    return dict(sorted(out.items()))


def atomic_write(path, data, mode=0o600, owner=None):
    fd, temp = tempfile.mkstemp(prefix='.' + path.name, dir=path.parent)
    try:
        os.fchmod(fd, mode)
        if owner is not None:
            os.fchown(fd, *owner)
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def current_state(config=CONFIG, state_dir=STATE):
    content = config.read_bytes()
    data = yaml.safe_load(content)
    saved = state_dir / 'managed.json'
    managed = json.loads(saved.read_text()).get('policies', {}) if saved.exists() else {}
    dns = data.get('dns', {})
    return {'configured': True, 'revision': hashlib.sha256(content + json.dumps(managed, sort_keys=True).encode()).hexdigest(),
            'managed': managed, 'effective': dns.get('nameservers', {}).get('split', {}) or {},
            'globalNameservers': dns.get('nameservers', {}).get('global', []) or [],
            'overrideLocalDns': bool(dns.get('override_local_dns', False)),
            'appliedAt': json.loads(saved.read_text()).get('appliedAt') if saved.exists() else None}


def execute(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=25)
    if result.returncode:
        # Never echo configtest output: it may contain sensitive configuration values.
        raise RuntimeError('配置校验或服务应用失败；原配置将保留/恢复')


def wait_health(config_data):
    address = config_data.get('listen_addr', '127.0.0.1:8080')
    if not re.fullmatch(r'127\.0\.0\.1:\d+', address):
        raise RuntimeError('控制端健康检查地址不受支持')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(40):
        try:
            with opener.open('http://' + address + '/health', timeout=0.4) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(0.15)
    raise RuntimeError('控制端健康检查未通过')


def apply_policies(request, config=CONFIG, state_dir=STATE, runner=execute, health=wait_health):
    before = current_state(config, state_dir)
    if request.get('revision') != before['revision']:
        raise ValueError('DNS 配置已被修改，请刷新后重试')
    policies = validate_policies(request.get('policies'))
    original = config.read_bytes()
    data = yaml.safe_load(original)
    dns = data.setdefault('dns', {})
    nameservers = dns.setdefault('nameservers', {})
    split = dict(nameservers.get('split') or {})
    protected = [data.get('server_url', '').split('://')[-1].split('/')[0].split(':')[0], dns.get('base_domain', '')]
    for domain in policies:
        if any(name and (name == domain or name.endswith('.' + domain)) for name in protected):
            raise ValueError('规则不能覆盖控制端域名或 MagicDNS 域名')
        if domain in split and domain not in before['managed'] and split[domain] != policies[domain]:
            raise ValueError('域名已有其他来源的 DNS 配置，请先核实')
    for domain, old in before['managed'].items():
        if domain in split and split[domain] != old:
            raise ValueError('已管理域名被外部修改，请先核实')
        split.pop(domain, None)
    split.update(policies)
    nameservers['split'] = dict(sorted(split.items()))
    # Split-only DNS: all other domains keep their client resolver and network.
    nameservers['global'] = []
    dns['override_local_dns'] = False
    if data == yaml.safe_load(original) and policies == before['managed']:
        return {**before, 'changed': False}
    mode = config.stat().st_mode & 0o777
    owner = (config.stat().st_uid, config.stat().st_gid)
    candidate = config.parent / ('homenet-dns-' + uuid.uuid4().hex + '.yaml')
    atomic_write(candidate, yaml.safe_dump(data, sort_keys=False, allow_unicode=True).encode(), mode, owner)
    changed = False
    saved_path = state_dir / 'managed.json'
    old_saved = saved_path.read_bytes() if saved_path.exists() else None
    try:
        runner(['/usr/bin/headscale', '-c', str(candidate), 'configtest'])
        backup = state_dir / ('config-before-' + str(time.time_ns()) + '.yaml')
        atomic_write(backup, original)
        atomic_write(config, candidate.read_bytes(), mode, owner)
        changed = True
        runner(['/usr/bin/systemctl', 'restart', 'headscale'])
        health(data)
        atomic_write(saved_path, json.dumps({'policies': policies, 'appliedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}, sort_keys=True).encode())
        return {**current_state(config, state_dir), 'changed': True}
    except Exception:
        if changed:
            atomic_write(config, original, mode, owner)
            if old_saved is None:
                saved_path.unlink(missing_ok=True)
            else:
                atomic_write(saved_path, old_saved)
            runner(['/usr/bin/systemctl', 'restart', 'headscale'])
            health(yaml.safe_load(original))
        raise
    finally:
        candidate.unlink(missing_ok=True)


def main():
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError('请求过大')
    request = json.loads(raw)
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if request.get('action') == 'status':
            result = current_state()
        elif request.get('action') == 'apply':
            result = apply_policies(request)
        else:
            raise ValueError('不支持的操作')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(json.dumps({'error': str(exc) if isinstance(exc, (ValueError, RuntimeError)) else 'DNS 配置操作失败'}, ensure_ascii=False))
        sys.exit(1)
