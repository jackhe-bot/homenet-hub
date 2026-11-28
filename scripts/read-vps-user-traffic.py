#!/usr/bin/python3
"""Read one configured user's cumulative counters; never reset Xray counters."""
import datetime
import hashlib
import json
import pathlib
import sqlite3
import subprocess


def credential_hash(value):
    return hashlib.sha256(str(value).strip().lower().encode()).hexdigest()


def matching_client(settings, expected):
    clients = settings.get('clients', [])
    matches = [c for c in clients if credential_hash(c.get('id', c.get('password', ''))) == expected]
    if len(matches) != 1 or not matches[0].get('email'):
        raise ValueError('The expected credential has no unique named statistics identity')
    return matches[0]


def read_xui(request):
    with sqlite3.connect('file:/etc/x-ui/x-ui.db?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute('BEGIN')
        inbounds = list(db.execute('SELECT id,port,settings,last_traffic_reset_time FROM inbounds WHERE port=? AND protocol=?', (int(request['port']), 'vless')))
        if len(inbounds) != 1:
            raise ValueError('Expected exactly one inbound')
        inbound = inbounds[0]
        client = matching_client(json.loads(inbound['settings']), request['credentialHash'])
        rows = list(db.execute('SELECT up,down,reset FROM client_traffics WHERE inbound_id=? AND email=?', (inbound['id'], client['email'])))
        if len(rows) != 1:
            raise ValueError('Expected exactly one persistent client counter')
        row = rows[0]
        return {'uploadTotal': int(row['up']), 'downloadTotal': int(row['down']), 'sourceEpoch': f"xui:{inbound['id']}:{inbound['last_traffic_reset_time'] or 0}:{row['reset'] or 0}"}


def read_xray(request):
    config = json.loads(pathlib.Path('/etc/xray-japan/config.json').read_text())
    if not isinstance(config.get('stats'), dict) or 'StatsService' not in config.get('api', {}).get('services', []):
        raise ValueError('User statistics API is not enabled')
    targets = [i for i in config.get('inbounds', []) if i.get('protocol') == 'vless' and int(i.get('port', 0)) == int(request['port'])]
    if len(targets) != 1:
        raise ValueError('Expected exactly one inbound')
    client = matching_client(targets[0].get('settings', {}), request['credentialHash'])
    level = config.get('policy', {}).get('levels', {}).get(str(client.get('level', 0)), {})
    if not level.get('statsUserUplink') or not level.get('statsUserDownlink'):
        raise ValueError('User traffic policy is not enabled')
    prefix = 'user>>>' + client['email'] + '>>>traffic>>>'
    raw = subprocess.check_output(['/usr/local/bin/xray-japan', 'api', 'statsquery', '--server=127.0.0.1:10085', '-reset=false', '-pattern=' + prefix], text=True, timeout=8)
    counters = {item['name']: int(item.get('value', 0)) for item in (json.loads(raw).get('stat') or [])}
    # An enabled counter that has not seen traffic is legitimately zero.
    pid = int(subprocess.check_output(['systemctl', 'show', '-p', 'MainPID', '--value', 'xray-japan.service'], text=True).strip())
    start = pathlib.Path(f'/proc/{pid}/stat').read_text().rsplit(') ', 1)[1].split()[19]
    boot = pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    return {'uploadTotal': counters.get(prefix + 'uplink', 0), 'downloadTotal': counters.get(prefix + 'downlink', 0), 'sourceEpoch': f'xray:{boot}:{start}'}


def read_snapshot(request):
    # Timestamp source measurement start, not delayed SSH completion at collector.
    observed_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if request['sourceKind'] == '3x-ui-user':
        result = read_xui(request)
    elif request['sourceKind'] == 'xray-user':
        result = read_xray(request)
    else:
        raise ValueError('Unsupported source')
    if any(result[k] < 0 for k in ['uploadTotal', 'downloadTotal']):
        raise ValueError('Invalid negative counter')
    return {**result, 'observedAt': observed_at}

