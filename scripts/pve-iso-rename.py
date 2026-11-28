#!/usr/bin/python3
"""Forced SSH command: rename an unreferenced ISO in enabled PVE ISO storage only."""
import ctypes, errno, fcntl, json, os, pathlib, re, stat, subprocess, sys

def run(args):
    return subprocess.check_output(args, text=True, timeout=15).strip()

def rename_iso(data):
    storage, old, new = (str(data.get(k,'')) for k in ('storage','volid','filename'))
    if not re.fullmatch(r'[A-Za-z][A-Za-z0-9_.-]{0,31}',storage): raise ValueError('Invalid storage')
    name_re=r'[A-Za-z0-9][A-Za-z0-9_.() +\-]{0,175}\.iso'
    if not old.startswith(storage+':iso/') or not re.fullmatch(name_re,old[len(storage)+5:],re.I): raise ValueError('Invalid source ISO')
    if not re.fullmatch(name_re,new,re.I) or '..' in new or '..' in old: raise ValueError('Invalid ISO filename')
    cfg=json.loads(run(['pvesh','get','/storage/'+storage,'--output-format','json']))
    if cfg.get('disable') or 'iso' not in cfg.get('content','').split(','): raise ValueError('Storage unavailable or ISO not allowed')
    # pvesm resolves custom storage layouts; no client-controlled filesystem paths.
    source=pathlib.Path(run(['pvesm','path',old]))
    if source.is_symlink() or not source.is_file(): raise ValueError('Source ISO missing or symlink')
    parent=source.parent.resolve(strict=True)
    source=parent/source.name;target=parent/new
    if target.exists() or target.is_symlink(): raise FileExistsError('Destination already exists')
    for p in pathlib.Path('/etc/pve/nodes').glob('*/qemu-server/*.conf'):
        if old in p.read_text(): raise ValueError('ISO is referenced by a VM or snapshot; detach it before renaming')
    before=source.stat()
    if not stat.S_ISREG(before.st_mode): raise ValueError('Source is not a regular file')
    # Linux renameat2 RENAME_NOREPLACE: atomic move, never overwrite destination.
    libc=ctypes.CDLL(None,use_errno=True)
    result=libc.renameat2(-100,os.fsencode(source),-100,os.fsencode(target),1)
    if result: raise OSError(ctypes.get_errno(),os.strerror(ctypes.get_errno()))
    after=target.stat()
    if (before.st_ino,before.st_size)!=(after.st_ino,after.st_size): raise RuntimeError('Rename identity verification failed')
    return {'ok':True,'oldVolid':old,'volid':storage+':iso/'+new,'size':after.st_size}

if __name__=='__main__':
    try:
        raw=sys.stdin.buffer.read(4097)
        if len(raw)>4096: raise ValueError('Request too large')
        data=json.loads(raw)
        if data.get('operation') in ('guest-metrics','guest-memory'):
            from homenet_guest_metrics import collect
            print(json.dumps(collect(memory_only=data['operation']=='guest-memory')));sys.exit(0)
        if data.get('operation'): raise ValueError('Unsupported operation')
        with open('/run/lock/homenet-iso-rename.lock','w') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            print(json.dumps(rename_iso(data)))
    except Exception as e:
        print(json.dumps({'ok':False,'error':str(e)}));sys.exit(1)
