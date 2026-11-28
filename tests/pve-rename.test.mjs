import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { PveAdapter, parseCapabilities } from '../server/adapters/pve.mjs';
import { validateGuestRename } from '../server/adapters/pve-guest-name.mjs';
import { handlePveRoutes } from '../server/routes/pve.mjs';

test('guest rename validates DNS input and distinguishes PVE fields', () => {
  assert.deepEqual(validateGuestRename('qemu', ' win-11.home '), { name: 'win-11.home', field: 'name' });
  assert.deepEqual(validateGuestRename('lxc', 'ct-100'), { name: 'ct-100', field: 'hostname' });
  for (const name of ['', null, 23, {}, '中文', 'my_vm', '-vm', 'vm-', '.vm', 'vm.', 'vm..home', 'a\nb', 'vm;reboot', '$(id)', 'a'.repeat(256)]) {
    assert.throws(() => validateGuestRename('qemu', name), { statusCode: 400 });
  }
  assert.throws(() => validateGuestRename('node', 'pve'), { statusCode: 400 });
});

test('rename privilege requires Options for this guest, not CPU or another VM', () => {
  assert.equal(parseCapabilities({ '/vms/102': { 'VM.Config.CPU': 1 } }, 102).canRename, false);
  assert.equal(parseCapabilities({ '/vms/104': { 'VM.Config.Options': 1 } }, 102).canRename, false);
  assert.equal(parseCapabilities({ '/vms/102': { 'VM.Config.Options': 1 } }, 102).canRename, true);
});

function liveAdapter({ type = 'qemu', privilege = true, fail = false, currentName = 'before' } = {}) {
  const adapter = Object.create(PveAdapter.prototype);
  const calls = [];
  const host = { id: 'host-a', isDemo: false };
  adapter._resolveTargetHost = (target) => { assert.equal(target.hostId, 'host-a'); return host; };
  adapter._requestHost = async (gotHost, method, path, payload) => {
    assert.equal(gotHost, host); calls.push({ method, path, payload });
    if (path.endsWith('/status/current')) return { name: 'old-status', status: 'running' };
    if (path.endsWith('/access/permissions')) return { '/vms/102': { [privilege ? 'VM.Config.Options' : 'VM.Config.CPU']: 1 } };
    if (method === 'GET' && path.endsWith('/config')) return { [type === 'lxc' ? 'hostname' : 'name']: currentName, digest: 'config-digest', memory: 16384, net0: 'untouched' };
    if (method === 'PUT' && path.endsWith('/config')) { if (fail) throw Object.assign(new Error('digest conflict'), { statusCode: 409 }); return null; }
    throw new Error(`Unexpected API call ${method} ${path}`);
  };
  return { adapter, calls };
}

for (const type of ['qemu', 'lxc']) test(`${type} rename only writes its config name with concurrency digest`, async () => {
  const { adapter, calls } = liveAdapter({ type });
  const result = await adapter.renameGuest('pve', type, 102, 'after.home', { hostId: 'host-a' });
  assert.equal(result.name, 'after.home'); assert.equal(result.previousName, 'before');
  assert.deepEqual(calls.filter((c) => c.method !== 'GET'), [{ method: 'PUT', path: `/api2/json/nodes/pve/${type}/102/config`, payload: { [type === 'lxc' ? 'hostname' : 'name']: 'after.home', digest: 'config-digest' } }]);
});

test('permission failure and invalid input cannot make any write', async () => {
  const { adapter, calls } = liveAdapter({ privilege: false });
  await assert.rejects(adapter.renameGuest('pve', 'qemu', 102, 'valid', { hostId: 'host-a' }), { statusCode: 403 });
  await assert.rejects(adapter.renameGuest('pve', 'qemu', '102;reboot', 'valid', { hostId: 'host-a' }), { statusCode: 400 });
  assert.equal(calls.some((c) => c.method !== 'GET'), false);
});

test('same name is a no-op; PVE conflicts propagate and cannot report success', async () => {
  const same = liveAdapter({ currentName: 'same' });
  assert.equal((await same.adapter.renameGuest('pve', 'qemu', 102, 'same', { hostId: 'host-a' })).changed, false);
  assert.equal(same.calls.some((c) => c.method === 'PUT'), false);
  const conflicting = liveAdapter({ fail: true });
  await assert.rejects(conflicting.adapter.renameGuest('pve', 'qemu', 102, 'after', { hostId: 'host-a' }), { statusCode: 409 });
});

test('demo refresh/detail data retains rename without changing runtime/resources', async () => {
  const adapter = new PveAdapter({});
  adapter._resolveTargetHost = () => ({ id: 'demo', isDemo: true });
  const guest = adapter._demoGuests[0];
  const before = structuredClone(guest);
  await adapter.renameGuest(guest.node, guest.type, guest.vmid, 'renamed', { hostId: 'demo' });
  const after = structuredClone(adapter._findDemoGuest(guest.node, guest.type, guest.vmid));
  assert.equal(after.name, 'renamed'); assert.equal(after.config.name, 'renamed');
  delete before.name; delete after.name; delete before.config.name; delete after.config.name;
  assert.deepEqual(after, before);
});

async function route(body, { user = { username: 'tester' }, failure = false, changed = true } = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.method = 'PATCH'; req.headers = {};
  let status; let response; const audits = []; const calls = [];
  const res = { writeHead(code) { status = code; }, end(value) { response = JSON.parse(value); } };
  const url = new URL('http://unit.test/api/pve/nodes/pve/qemu/102/name?hostId=fallback');
  await handlePveRoutes({ req, res, pathname: url.pathname, url, user,
    db: { addAudit: (item) => audits.push(item) },
    pve: { async renameGuest(...args) {
      calls.push(args); if (failure) throw new Error('upstream failed');
      return { ok: true, hostId: 'host-a', node: 'pve', type: 'qemu', vmid: 102, previousName: 'before', name: 'after', changed };
    } },
  });
  return { status, response, audits, calls };
}

test('rename route is authenticated, whitelist-only and audits actual successful changes', async () => {
  assert.equal((await route({ name: 'after' }, { user: null })).calls.length, 0);
  for (const extra of [{ memory: 32 }, { net0: 'evil' }, { action: 'reboot' }]) {
    const result = await route({ name: 'after', ...extra });
    assert.equal(result.status, 400); assert.equal(result.calls.length, 0); assert.equal(result.audits.length, 0);
  }
  const result = await route({ name: 'after', hostId: 'host-a' });
  assert.equal(result.status, 200); assert.equal(result.audits[0].action, 'pve_guest_rename');
  assert.deepEqual(result.calls[0], ['pve', 'qemu', '102', 'after', { hostId: 'host-a' }]);
  assert.equal((await route({ name: 'after' }, { changed: false })).audits.length, 0);
  await assert.rejects(route({ name: 'after' }, { failure: true }), /upstream failed/);
});
