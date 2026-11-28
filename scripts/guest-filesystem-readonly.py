#!/usr/bin/python3
"""Fixed SSH forced command: local block filesystem capacity only, no input/args."""
import datetime
import json
import os
import pathlib
import re
import stat
import sys

LOCAL_TYPES = {'ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'f2fs', 'vfat', 'exfat', 'ntfs', 'ntfs3'}


def unescape_mount(value):
    return re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1], 8)), value)


def mount_candidates(text):
    candidates = []
    for line in text.splitlines()[:8192]:
        left, sep, right = line.partition(' - ')
        fields, tail = left.split(), right.split()
        if not sep or len(fields) < 6 or len(tail) < 2 or tail[0] not in LOCAL_TYPES:
            continue
        device = fields[2]
        if not re.fullmatch(r'\d+:\d+', device) or device.startswith('7:'):
            continue  # Ignore loop/snap devices.
        source, mountpoint = unescape_mount(tail[1]), unescape_mount(fields[4])
        if not source.startswith('/dev/') or not mountpoint.startswith('/'):
            continue
        candidates.append({'device': device, 'source': source, 'mountpoint': mountpoint, 'fsType': tail[0]})
    # Bind mounts and btrfs subvolumes must not double count the same filesystem.
    candidates.sort(key=lambda row: (row['mountpoint'] != '/', row['mountpoint'].count('/'), len(row['mountpoint']), row['mountpoint']))
    unique = {}
    for row in candidates:
        unique.setdefault(row['device'], row)
    return list(unique.values())[:64]


def filesystem_row(mount, statvfs=os.statvfs, stat_file=os.stat):
    info = stat_file(mount['source'])
    if not stat.S_ISBLK(info.st_mode) or f'{os.major(info.st_rdev)}:{os.minor(info.st_rdev)}' != mount['device']:
        raise ValueError('Source is not the expected local block device')
    data = statvfs(mount['mountpoint'])
    unit = data.f_frsize or data.f_bsize
    total, free, available = data.f_blocks * unit, data.f_bfree * unit, data.f_bavail * unit
    if not 0 <= available <= free <= total or total <= 0:
        raise ValueError('Invalid filesystem counters')
    return {**mount, 'totalBytes': total, 'usedBytes': total - free, 'freeBytes': free,
            'availableBytes': available, 'reservedBytes': free - available}


def collect():
    rows = []
    for mount in mount_candidates(pathlib.Path('/proc/self/mountinfo').read_text()):
        try:
            rows.append(filesystem_row(mount))
        except (OSError, ValueError):
            continue
    return {'ok': True, 'checkedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'rootFilesystem': next((row for row in rows if row['mountpoint'] == '/'), None), 'filesystems': rows}


if __name__ == '__main__':
    if len(sys.argv) != 1:
        raise SystemExit('This fixed read operation accepts no arguments')
    print(json.dumps(collect(), ensure_ascii=True, separators=(',', ':')))
