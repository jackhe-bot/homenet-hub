import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGuestTelemetry } from '../server/adapters/pve-metrics.mjs';
import { PveAdapter } from '../server/adapters/pve.mjs';

const GiB = 1024 ** 3;
const vm = {vmid: 102, type: 'qemu', status: 'running', mem: Math.round(15.2 * GiB), maxmem: 16 * GiB, maxdisk: 512 * GiB};
const sample = () => ({checkedAt: new Date().toISOString(), memory: {totalBytes: 16 * GiB, availableBytes: 10 * GiB}, disk: {mappedBytes: 200 * GiB, allocatedBytes: 512 * GiB, volumes: []}});

test('guest available memory removes reclaimable cache without changing raw PVE values', () => {
  const result = applyGuestTelemetry(vm, sample());
  assert.equal(result.memoryUsage.usedBytes, 6 * GiB);
  assert.equal(result.memoryUsage.usedPct, 37.5);
  assert.equal(result.mem, vm.mem);
  assert.equal(result.diskUsage.mappedBytes, 200 * GiB);
  assert.equal(result.diskUsage.filesystem, null);
});

test('missing, stale and unsupported guest data stay unknown instead of zero or 100%', () => {
  for (const s of [null, {...sample(), checkedAt: '2000-01-01'}, {...sample(), memory: {totalBytes: 2 ** 64, availableBytes: 2 ** 64}}, {...sample(), memory: {totalBytes: 16 * GiB, availableBytes: null}}]) {
    const m = applyGuestTelemetry(vm, s).memoryUsage;
    assert.equal(m.status, 'unavailable'); assert.equal(m.usedBytes, null); assert.equal(m.usedPct, null);
  }
  assert.equal(applyGuestTelemetry(vm).diskUsage.mappedBytes, null);
  assert.equal(applyGuestTelemetry(vm, {...sample(), disk: {mappedBytes: null}}).diskUsage.status, 'unavailable');
});

test('zero mapped disk is valid while stopped VM memory is not reported as active usage', () => {
  const d = applyGuestTelemetry(vm, {...sample(), disk: {mappedBytes: 0, allocatedBytes: GiB}}).diskUsage;
  assert.equal(d.status, 'reported'); assert.equal(d.mappedBytes, 0);
  assert.equal(applyGuestTelemetry({...vm, status: 'stopped'}, sample()).memoryUsage.status, 'stopped');
});

test('LXC filesystem disk values are kept separate from thin disk mapping', () => {
  const result = applyGuestTelemetry({...vm, type: 'lxc', mem: GiB, maxmem: 4 * GiB, disk: 2 * GiB, maxdisk: 10 * GiB});
  assert.equal(result.memoryUsage.usedPct, 25);
  assert.equal(result.diskUsage.source, 'pve-lxc-filesystem');
  assert.equal(result.diskUsage.filesystem.usedBytes, 2 * GiB);
  assert.equal(result.diskUsage.mappedBytes, null);
});

test('live overview and detail attach the same telemetry to the matching guest', async () => {
  const adapter = new PveAdapter({mode: 'demo'});
  const host = {id:'test', name:'test', url:'https://192.0.2.1:8006', protectedVmids:[], vmIpHints:{}};
  const raw = {...vm, name:'ubuntu', cpu:0.01, cpus:8, uptime:100};
  adapter._resolveTargetHost = () => host;
  adapter._getGuestTelemetry = async () => new Map([[102, sample()]]);
  adapter._requestHost = async (_h, _m, path) => {
    if (path === '/api2/json/nodes') return [{node:'pve',status:'online'}];
    if (path.endsWith('/qemu')) return [raw, {...raw, vmid:103, name:'windows'}];
    if (path.endsWith('/status/current')) return raw;
    if (path.endsWith('/config')) return {name:'ubuntu',memory:16384,cores:8};
    if (path.endsWith('/status')) return {memory:{used:32*GiB,total:48*GiB},cpuinfo:{cpus:16},rootfs:{used:GiB,total:10*GiB}};
    if (path.includes('/access/permissions')) return {'/':{'VM.Audit':1}};
    if (path.endsWith('/version')) return {version:'9.2'};
    return [];
  };
  const overview = await adapter._fetchSingleHostOverview(host);
  assert.equal(overview.vms.find(v=>v.vmid===102).memoryUsage.usedBytes, 6*GiB);
  assert.equal(overview.vms.find(v=>v.vmid===103).memoryUsage.status, 'unavailable');
  const detail = await adapter.getGuestDetail('pve','qemu',102);
  assert.equal(detail.memoryUsage.usedBytes, 6*GiB);
  assert.equal(detail.diskUsage.mappedBytes, 200*GiB);
});


test('cached collection does not extend balloon sample age or stale host RSS', () => {
  const now = Date.now();
  const result = applyGuestTelemetry(vm, {...sample(), memory:{...sample().memory,sampledAt:(now-121000)/1000}}, now);
  assert.equal(result.memoryUsage.status,'unavailable');
  const stale = applyGuestTelemetry(vm,{...sample(),checkedAt:'2000-01-01',hostMemoryBytes:123},now);
  assert.equal(stale.memoryUsage.hostBytes,vm.mem);
});

test('current allocation and dynamic minimum stay separate from configured maximum', () => {
  const result = applyGuestTelemetry(vm,{...sample(),allocation:{currentBytes:12*GiB,minBytes:8*GiB}});
  assert.equal(result.memoryUsage.currentBytes,12*GiB);
  assert.equal(result.memoryUsage.minBytes,8*GiB);
  assert.equal(result.memoryUsage.allocatedBytes,16*GiB);
  assert.equal(result.memoryUsage.dynamic,true);
});
