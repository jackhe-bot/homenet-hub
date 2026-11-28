#!/usr/bin/python3
"""Independent business telemetry collector. Existing proxy configs stay untouched.

Execute once from a systemd timer. Cursors and replay protection live in HomeNet DB.
"""
import argparse
import concurrent.futures
import datetime
import fcntl
import os
import stat
import json
import pathlib
import subprocess
import urllib.error
import urllib.request


def collect_node(config, source, reader):
    request = {k: source[k] for k in ['credentialHash', 'sourceKind', 'port']}
    args = ['ssh', '-T', '-p', str(source.get('sshPort', 22)), '-i', config['sshKey'], '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=' + config['knownHosts'], '-o', 'ConnectTimeout=5', 'root@' + source['host'], 'python3 -']
    program = reader + '\nimport json\ntry:\n print(json.dumps({"ok":True,**read_snapshot(' + repr(request) + ')}))\nexcept Exception as error:\n print(json.dumps({"ok":False,"error":str(error)}))\n'
    payload = {'subscriptionId': config['subscriptionId'], 'nodeId': source['nodeId'], 'credentialHash': source['credentialHash'], 'sourceKind': source['sourceKind']}
    try:
        result = subprocess.run(args, input=program, capture_output=True, text=True, timeout=20)
        if result.returncode:
            raise RuntimeError('SSH source unavailable')
        data = json.loads(result.stdout)
        if not data.get('ok'):
            raise RuntimeError(data.get('error', 'Source unavailable'))
        sampled_at = datetime.datetime.fromisoformat(data['observedAt'].replace('Z', '+00:00'))
        if sampled_at.tzinfo is None:
            raise ValueError('Source timestamp must include timezone')
        payload.update({k: data[k] for k in ['sourceEpoch', 'uploadTotal', 'downloadTotal', 'observedAt']})
    except Exception:
        payload['available'] = False
    if payload.get('available') is False:
        payload['observedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    return source['name'], payload


def _run_once(config_path, check_only=False):
    config = json.loads(pathlib.Path(config_path).read_text())
    secret = '' if check_only else pathlib.Path(config['webhookSecretFile']).read_text().strip()
    if not check_only and not secret:
        raise ValueError('Empty webhook secret')
    reader = pathlib.Path(__file__).with_name('read-vps-user-traffic.py').read_text()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    failed = False
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(collect_node, config, source, reader) for source in config['sources']]
        for future in futures:
            name, payload = future.result()
            if check_only:
                print(json.dumps({'source':name, 'available':payload.get('available',True), 'credentialMatched':True if payload.get('available',True) else None, 'hasCounters':all(k in payload for k in ['uploadTotal','downloadTotal'])}))
                continue
            req = urllib.request.Request(config['snapshotEndpoint'], data=json.dumps(payload).encode(), headers={'Content-Type':'application/json', 'X-Webhook-Secret':secret}, method='POST')
            try:
                with opener.open(req, timeout=12) as response:
                    data = json.load(response)
                # Never log endpoint tokens, SSH keys, UUIDs, credentials or payload hashes.
                print(json.dumps({'source':name, 'available':payload.get('available', True), 'baseline':data.get('baseline', False), 'addedUpload':data.get('addedUpload', 0), 'addedDownload':data.get('addedDownload', 0)}))
            except urllib.error.HTTPError as error:
                failed = True
                print(json.dumps({'source':name, 'receiverStatus':error.code}))
            except Exception:
                failed = True
                print(json.dumps({'source':name, 'receiverStatus':'unavailable'}))
    return 1 if failed else 0


LOCK_FILE = '/run/lock/homenet-traffic-collector.lock'


def run(config_path, check_only=False):
    # All mutating entry points/config variants share one persistent lock inode.
    # Read-only --check cannot post counters and need not block production.
    if check_only:
        return _run_once(config_path, True)
    fd = os.open(LOCK_FILE, os.O_CREAT | os.O_RDWR | os.O_CLOEXEC | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid():
            raise ValueError('Collector lock must be a current-user-owned regular file')
        os.fchmod(fd, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'collector':'already_running','skipped':True}))
            return 0
        return _run_once(config_path, False)
    finally:
        os.close(fd)  # Never unlink: other invocations must see the same inode.


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--check', action='store_true', help='Read sources only; never post or change counters')
    args = parser.parse_args()
    raise SystemExit(run(args.config,args.check))
