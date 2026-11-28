#!/usr/bin/python3
"""Bounded read-only telemetry; invoked by the existing restricted SSH helper.

No guest command execution, disk activation, TRIM, cache drops or VM changes.
"""
import concurrent.futures
import datetime
import json
import pathlib
import re
import socket
import subprocess
import time


def attached_volumes(config):
    result = []
    for line in config.splitlines():
        if line.startswith('['):
            break  # Ignore snapshot configuration sections.
        key, sep, value = line.partition(':')
        if not sep or not re.fullmatch(r'(?:scsi|virtio|sata|ide)\d+', key):
            continue
        value = value.strip()
        if 'media=cdrom' in value or value.startswith(('none', 'cdrom')):
            continue
        volid = value.split(',', 1)[0]
        result.append({'key': key, 'volid': volid, 'lv': volid.split(':', 1)[-1]})
    return result


def thin_disk_usage(config, lvs, storages):
    volumes = []
    attached = attached_volumes(config)
    for disk in attached:
        storage = storages.get(disk['volid'].split(':', 1)[0], {})
        row = lvs.get((storage.get('vgname'), disk['lv']))
        if row and row.get('pool_lv') != storage.get('thinpool'):
            row = None
        if not row or row.get('segtype') != 'thin':
            continue
        try:
            size, data_pct = int(float(row['lv_size'])), float(row['data_percent'])
            if not 0 <= data_pct <= 100:
                continue
        except (KeyError, ValueError, TypeError):
            continue
        volumes.append({'key': disk['key'], 'volid': disk['volid'], 'allocatedBytes': size,
                        'mappedBytes': round(size * data_pct / 100), 'mappedPct': data_pct})
    # Partial volume data must not be presented as a complete guest total.
    if not attached or len(volumes) != len(attached):
        return None
    return {'allocatedBytes': sum(v['allocatedBytes'] for v in volumes),
            'mappedBytes': sum(v['mappedBytes'] for v in volumes), 'volumes': volumes}


def balloon_memory(vmid, socket_dir='/var/run/qemu-server', guest_os_type=''):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(0.7)
        sock.connect(f'{socket_dir}/{int(vmid)}.qmp')
        with sock.makefile('rwb') as stream:
            stream.readline(65536)

            def query(execute, arguments=None):
                packet = {'execute': execute, 'id': execute}
                if arguments is not None:
                    packet['arguments'] = arguments
                stream.write((json.dumps(packet) + '\n').encode())
                stream.flush()
                for _ in range(20):
                    reply = json.loads(stream.readline(65536))
                    if reply.get('id') == execute:
                        return reply.get('return')
                return None

            query('qmp_capabilities')
            data = query('qom-get', {'path': '/machine/peripheral/balloon0', 'property': 'guest-stats'}) or {}
            allocated = query('query-balloon') or {}
    result = memory_from_stats(data, guest_os_type=guest_os_type)
    if result and isinstance(allocated.get('actual'), int):
        result['currentAllocatedBytes'] = allocated['actual']
    return result


def memory_from_stats(data, now=None, guest_os_type=''):
    stats = data.get('stats', {})
    # virtio-win reports GlobalMemoryStatusEx.ullAvailPhys as MEMFREE.
    # AVAIL has a different Windows meaning; never use it for physical pressure.
    windows = str(guest_os_type).lower().startswith('win')
    available_key = 'stat-free-memory' if windows else 'stat-available-memory'
    total, available = stats.get('stat-total-memory'), stats.get(available_key)
    last = data.get('last-update', 0)
    if not last or abs((time.time() if now is None else now) - last) > 120:
        return None
    if not isinstance(total, int) or not isinstance(available, int) or not 0 <= available <= total < 2**53:
        return None  # UINT64_MAX is QEMU's "unsupported", not a huge memory value.
    return {'totalBytes': total, 'availableBytes': available, 'sampledAt': last,
            'source': 'windows-available-physical' if windows else 'linux-mem-available'}


def _guest_filesystems():
    try:
        from homenet_guest_filesystem import collect_filesystems
    except ImportError:
        return {}
    return collect_filesystems()


def collect(memory_only=False):
    # Start SSH reads alongside local LVM/QMP reads, not serially afterwards.
    filesystem_pool = None if memory_only else concurrent.futures.ThreadPoolExecutor(max_workers=1)
    filesystem_future = None if memory_only else filesystem_pool.submit(_guest_filesystems)
    node = socket.gethostname().split('.', 1)[0]
    folder = pathlib.Path('/etc/pve/nodes') / node / 'qemu-server'
    configs = sorted(folder.glob('*.conf'))[:256]
    lvs, storages = {}, {}
    if not memory_only:
        raw = subprocess.check_output(['lvs', '--reportformat', 'json', '--units', 'b', '--nosuffix',
                                       '-o', 'vg_name,lv_name,lv_size,data_percent,segtype,pool_lv'], text=True, timeout=4)
        rows = [row for report in json.loads(raw).get('report', []) for row in report.get('lv', [])]
        lvs = {(str(r.get('vg_name', '')).strip(), str(r.get('lv_name', '')).strip()): r for r in rows}
        storages, current = {}, None
        for line in pathlib.Path('/etc/pve/storage.cfg').read_text().splitlines():
            if line and not line[0].isspace():
                match = re.fullmatch(r'lvmthin:\s+([A-Za-z][A-Za-z0-9_.-]{0,31})', line)
                current = {} if match else None
                if match:
                    storages[match[1]] = current
            elif current is not None:
                parts = line.split()
                if len(parts) == 2 and parts[0] in ['vgname', 'thinpool']:
                    current[parts[0]] = parts[1]
    checked = datetime.datetime.now(datetime.timezone.utc).isoformat()

    def guest(path):
        vmid = int(path.stem)
        config = path.read_text()
        cfg = {}
        for line in config.splitlines():
            if line.startswith('['): break
            key, sep, value = line.partition(':')
            if sep and key in ['memory', 'balloon']:
                try: cfg[key] = int(value.strip())
                except ValueError: pass
            elif sep and key == 'ostype':
                cfg[key] = value.strip()
        try:
            memory = balloon_memory(vmid, guest_os_type=cfg.get('ostype', ''))
        except (OSError, ValueError, json.JSONDecodeError):
            memory = None
        try:
            pid = int(pathlib.Path(f'/var/run/qemu-server/{vmid}.pid').read_text())
            host_memory = next(int(line.split()[1]) * 1024 for line in pathlib.Path(f'/proc/{pid}/status').read_text().splitlines() if line.startswith('VmRSS:'))
        except (OSError, ValueError, StopIteration):
            host_memory = None
        maximum = cfg.get('memory', 0) * 1024**2
        minimum = cfg.get('balloon', 0) * 1024**2
        allocation = {'maxBytes': maximum, 'minBytes': minimum if 0 < minimum < maximum else maximum, 'currentBytes': memory.get('currentAllocatedBytes', maximum) if memory else maximum}
        return {'guestOsType': cfg.get('ostype', ''), 'allocation': allocation, 'hostMemoryBytes': host_memory, 'vmid': vmid, 'node': node, 'checkedAt': checked, 'memory': memory,
                'disk': None if memory_only else thin_disk_usage(config, lvs, storages)}

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        guests = list(pool.map(guest, configs))
    try:
        filesystem_samples = {} if filesystem_future is None else filesystem_future.result(timeout=3)
    except Exception:
        filesystem_samples = {}
    finally:
        if filesystem_pool is not None:
            filesystem_pool.shutdown(wait=False, cancel_futures=True)
    for item in guests:
        item['filesystem'] = filesystem_samples.get(item['vmid'])
    return {'ok': True, 'node': node, 'checkedAt': checked, 'guests': guests}


if __name__ == '__main__':
    print(json.dumps(collect()))
