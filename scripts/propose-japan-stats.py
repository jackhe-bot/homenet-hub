#!/usr/bin/env python3
"""Prepare and validate Japan user-statistics config; NEVER replace active config."""
import copy, difflib, hashlib, json, pathlib, shutil, subprocess

def redact(v):
    if isinstance(v, dict):
        return {k: '[unchanged secret]' if k.lower() in {'id','password','privatekey','publickey','shortid','shortids'} else redact(x) for k,x in v.items()}
    if isinstance(v, list): return [redact(x) for x in v]
    return v

def propose(original):
    c=copy.deepcopy(original)
    targets=[ib for ib in c.get('inbounds',[]) if ib.get('protocol')=='vless' and int(ib.get('port',0))==443]
    if len(targets)!=1 or len(targets[0].get('settings',{}).get('clients',[]))!=1: raise ValueError('Expected the one known Japan VLESS 443 client; review changed configuration')
    if c.get('api') or c.get('stats') is not None: raise ValueError('Statistics already configured; do not overwrite')
    targets[0]['settings']['clients'][0]['email']='homenet-main'
    level=str(targets[0]['settings']['clients'][0].get('level',0))
    c['stats']={}
    c['api']={'tag':'homenet-stats-api','services':['StatsService']}
    policy=c.setdefault('policy',{}).setdefault('levels',{}).setdefault(level,{})
    policy.update({'statsUserUplink':True,'statsUserDownlink':True})
    c['inbounds'].append({'tag':'homenet-stats-api','listen':'127.0.0.1','port':10085,'protocol':'dokodemo-door','settings':{'address':'127.0.0.1'}})
    rules=c.setdefault('routing',{}).setdefault('rules',[])
    rules.insert(0,{'type':'field','inboundTag':['homenet-stats-api'],'outboundTag':'homenet-stats-api'})
    return c

if __name__=='__main__':
    source=pathlib.Path('/etc/xray-japan/config.json')
    folder=pathlib.Path('/root/homenet-traffic-review-20261129');folder.mkdir(mode=0o700,exist_ok=True)
    original=source.read_bytes();current=json.loads(original);candidate=propose(current)
    target=folder/'japan-config.candidate.json';target.write_text(json.dumps(candidate,ensure_ascii=False,indent=2)+'\n');target.chmod(0o600)
    backup=folder/'japan-config.original.json'
    if not backup.exists(): backup.write_bytes(original);backup.chmod(0o600)
    (folder/'source.sha256').write_text(hashlib.sha256(original).hexdigest()+'\n')
    diff=''.join(difflib.unified_diff(json.dumps(redact(current),indent=2).splitlines(True),json.dumps(redact(candidate),indent=2).splitlines(True),fromfile='active (redacted)',tofile='candidate (redacted)'))
    (folder/'japan-stats.diff').write_text(diff)
    result=subprocess.run(['/usr/local/bin/xray-japan','run','-test','-config',str(target)],capture_output=True,text=True)
    print(diff);print('CONFIG_TEST_EXIT',result.returncode);print(result.stdout);print(result.stderr)
    assert result.returncode==0
    assert source.read_bytes()==original, 'Active config changed concurrently'
    print('Prepared only. Active config and running process were not modified.')
