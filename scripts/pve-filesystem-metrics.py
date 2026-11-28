#!/usr/bin/python3
"""Read fixed guests through the existing PVE key and pinned known_hosts.

Remote authorized_keys MUST force guest-filesystem-readonly.py and restrict the
key to source 192.168.31.10. No client-supplied host, path or command is accepted.
"""
import concurrent.futures
import datetime
import json
import os
import selectors
import subprocess
import time

GUESTS = {100: '192.168.31.2', 101: '192.168.31.11', 102: '192.168.31.12', 104: '192.168.31.13'}
KEY_FILE = '/root/.ssh/id_rsa'
KNOWN_HOSTS = '/root/.ssh/homenet_guest_fs_known_hosts'
TIMEOUT_SECONDS = 2.5
MAX_OUTPUT = 65536


def validate_sample(data, now=None):
    if not isinstance(data, dict) or data.get('ok') is not True:
        return None
    try:
        checked = datetime.datetime.fromisoformat(data['checkedAt'].replace('Z', '+00:00')).timestamp()
    except (KeyError, TypeError, ValueError):
        return None
    if abs((time.time() if now is None else now) - checked) > 120:
        return None
    rows = data.get('filesystems')
    root = data.get('rootFilesystem')
    if not isinstance(rows, list) or len(rows) > 64:
        return None
    for row in rows:
        if not isinstance(row, dict):
            return None
        values = [row.get(k) for k in ['totalBytes', 'usedBytes', 'freeBytes', 'availableBytes']]
        if any(isinstance(v, bool) or not isinstance(v, int) or not 0 <= v < 2**53 for v in values):
            return None
        total, used, free, available = values
        if total <= 0 or used + free != total or available > free:
            return None
    qga = data.get('sourceType') == 'qga-fsinfo'
    if qga and (len(rows) != 1 or not isinstance(root, dict) or root.get('availableBytes') != root.get('freeBytes')):
        return None
    if root is not None and (root not in rows or root.get('mountpoint') != ('C:\\' if qga else '/')):
        return None
    result = {'checkedAt': data['checkedAt'], 'rootFilesystem': root, 'filesystems': rows}
    if data.get('sourceType') in ['ssh-df', 'qga-fsinfo']:
        result['sourceType'] = data['sourceType']
    return result


def ssh_args(vmid):
    host = GUESTS[vmid]  # Raises for all unregistered VM IDs.
    return ['ssh', '-F', '/dev/null', '-T', '-n', '-i', KEY_FILE, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
            '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no',
            '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=2', '-o', 'ConnectionAttempts=1',
            '-o', 'UserKnownHostsFile=' + KNOWN_HOSTS, '-o', 'GlobalKnownHostsFile=/dev/null',
            '-o', 'LogLevel=ERROR', 'root@' + host, '/usr/local/sbin/homenet-istore-filesystem-readonly.sh' if vmid == 100 else '/usr/bin/python3 -I /usr/local/sbin/homenet-filesystem-readonly.py']


def parse_istore_df(raw, checked_at=None):
    # This guest has no Python: accept only our fixed two-mount df protocol.
    lines = raw.splitlines()
    if len(lines) != 4 or lines[0] != 'HOMENET_ISTORE_DF_V1' or not lines[1].startswith('Filesystem '):
        return None
    rows = {}
    for line in lines[2:]:
        fields = line.split()
        if len(fields) != 6:
            return None
        source, total, used, available, capacity, mountpoint = fields
        if mountpoint not in ['/', '/overlay'] or mountpoint in rows:
            return None
        if not all(value.isascii() and value.isdecimal() and len(value) <= 16 for value in [total, used, available]):
            return None
        total, used, available = [int(value) * 1024 for value in [total, used, available]]
        if not 0 <= available <= total - used <= total < 2**53 or total <= 0:
            return None
        if not capacity.endswith('%') or not capacity[:-1].isdigit() or not 0 <= int(capacity[:-1]) <= 100:
            return None
        rows[mountpoint] = (source, total, used, available)
    if set(rows) != {'/', '/overlay'} or rows['/'][0] != 'overlayfs:/overlay':
        return None
    device = rows['/overlay'][0]
    if not device.startswith('/dev/') or len(device) > 128 or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/._-' for c in device):
        return None
    # The overlay root and backing /overlay are the same capacity; never add them.
    source, total, used, available = rows['/']
    row = {'source': source, 'device': device, 'mountpoint': '/', 'fsType': 'overlay',
           'totalBytes': total, 'usedBytes': used, 'freeBytes': total - used, 'availableBytes': available}
    sample = {'ok': True, 'sourceType': 'ssh-df', 'checkedAt': checked_at or datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'rootFilesystem': row, 'filesystems': [row]}
    return validate_sample(sample)


def parse_windows_fsinfo(data, checked_at=None):
    # qm guest cmd returns the QGA filesystem array, not a JSON-RPC envelope.
    # Only the fixed system drive is counted; EFI/recovery/ISO/other drives are excluded.
    if not isinstance(data, list) or len(data) > 64:
        return None
    candidates = [row for row in data if isinstance(row, dict)
                  and isinstance(row.get('mountpoint'), str) and row['mountpoint'].upper() == 'C:\\']
    if len(candidates) != 1:
        return None
    volume = candidates[0]
    total, used = volume.get('total-bytes'), volume.get('used-bytes')
    if any(isinstance(v, bool) or not isinstance(v, int) or not 0 <= v < 2**53 for v in [total, used]):
        return None
    if total <= 0 or used > total:
        return None
    if not all(isinstance(volume.get(k), str) and 0 < len(volume[k]) <= 512
               and not any(ord(c) < 32 for c in volume[k]) for k in ['name', 'type']):
        return None
    row = {'source': volume['name'], 'device': 'C:', 'mountpoint': 'C:\\', 'fsType': volume['type'],
           'totalBytes': total, 'usedBytes': used, 'freeBytes': total - used, 'availableBytes': total - used}
    return validate_sample({'ok': True, 'sourceType': 'qga-fsinfo',
                            'checkedAt': checked_at or datetime.datetime.now(datetime.timezone.utc).isoformat(),
                            'rootFilesystem': row, 'filesystems': [row]})


def guest_args(vmid):
    # No dynamic VM ID, host, command, RPC or arbitrary guest-exec entrypoint.
    return ['/usr/sbin/qm', 'guest', 'cmd', '103', 'get-fsinfo'] if vmid == 103 else ssh_args(vmid)


def read_guest(vmid):
    process = None
    try:
        process = subprocess.Popen(guest_args(vmid), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        output = bytearray()
        deadline = time.monotonic() + TIMEOUT_SECONDS
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                ready = selector.select(min(remaining, 0.1))
                if not ready:
                    continue
                chunk = os.read(process.stdout.fileno(), 8192)
                if not chunk:
                    break
                output.extend(chunk)
                if len(output) > MAX_OUTPUT:
                    return None
        if process.wait(timeout=max(0.01, deadline - time.monotonic())) != 0:
            return None
        raw = output.decode('utf-8')
        if vmid == 100:
            return parse_istore_df(raw)
        data = json.loads(raw)
        return parse_windows_fsinfo(data) if vmid == 103 else validate_sample(data)
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
        return None
    finally:
        if process is not None:
            if process.poll() is None:
                process.kill()
                try:
                    process.wait(timeout=0.3)
                except subprocess.TimeoutExpired:
                    pass
            process.stdout.close()


def collect_filesystems():
    vmids = (*GUESTS, 103)
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        values = list(pool.map(read_guest, vmids))
    return {vmid: sample for vmid, sample in zip(vmids, values) if sample is not None}
