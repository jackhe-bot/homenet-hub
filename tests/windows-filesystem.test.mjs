import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {normalizeGuestFilesystem} from '../server/adapters/pve-filesystem-normalize.mjs';

const sample = (windows = true) => {
  const root = {source: windows ? 'volume' : '/dev/dm-0', device: windows ? 'C:' : '253:0', mountpoint: windows ? 'C:\\' : '/', fsType: windows ? 'NTFS' : 'ext4', totalBytes: 10000, usedBytes: 4000, freeBytes: 6000, availableBytes: windows ? 6000 : 5500};
  return {checkedAt: new Date().toISOString(), ...(windows ? {sourceType:'qga-fsinfo'} : {}), rootFilesystem:root, filesystems:[root]};
};

test('Windows C drive keeps capacity and used/free without Linux reserved bytes', () => {
  const result = normalizeGuestFilesystem(sample());
  assert.equal(result.sourceType, 'qga-fsinfo');
  assert.equal(result.mountpoint, 'C:\\');
  assert.equal(result.usedBytes, 4000);
  assert.equal(result.availableBytes, 6000);
  assert.equal(result.reservedBytes, 0);
});

test('QGA cannot masquerade as Linux or another mount, duplicate roots fail closed', () => {
  for (const mountpoint of ['C:', 'C:/', 'C:\\Windows', '\\\\host\\C$', '/', 'c:\\', 'D:\\']) {
    const data = sample();
    data.filesystems[0].mountpoint = mountpoint;
    assert.equal(normalizeGuestFilesystem(data), null);
  }
  const noTag = sample(); delete noTag.sourceType;
  assert.equal(normalizeGuestFilesystem(noTag), null);
  const linuxTag = sample(false); linuxTag.sourceType = 'qga-fsinfo';
  assert.equal(normalizeGuestFilesystem(linuxTag), null);
  const duplicate = sample(); duplicate.filesystems.push({...duplicate.filesystems[0]});
  assert.equal(normalizeGuestFilesystem(duplicate), null);
});

test('stale, partial and inconsistent Windows usage remains unknown', () => {
  for (const mutate of [
    (x) => x.checkedAt = '2000-01-01',
    (x) => delete x.filesystems[0].usedBytes,
    (x) => x.filesystems[0].usedBytes = true,
    (x) => x.filesystems[0].usedBytes = 10001,
    (x) => x.filesystems[0].availableBytes--,
    (x) => x.rootFilesystem = null,
  ]) {
    const data = sample(); mutate(data);
    assert.equal(normalizeGuestFilesystem(data), null);
  }
});

test('Linux statvfs and iStore df retain reserved capacity and source', () => {
  assert.equal(normalizeGuestFilesystem(sample(false)).reservedBytes, 500);
  const istore = sample(false); istore.sourceType = 'ssh-df';
  assert.equal(normalizeGuestFilesystem(istore).sourceType, 'ssh-df');
});

test('system drive label works in details, card and table without layout changes', () => {
  const source = readFileSync(new URL('../public/js/views/pve-usage.js', import.meta.url), 'utf8')
    .replace(/^import[^\n]+\n/, '').replaceAll('export function ', 'function ');
  const context = vm.createContext({esc: (s) => String(s).replaceAll('"', '&quot;'), fmtBytes:(n) => `${n} B`});
  vm.runInContext(source, context);
  const data = {diskUsage:{filesystem:normalizeGuestFilesystem(sample()), allocatedBytes:20000, mappedBytes:5000}};
  const details = context.guestDiskHtml(data);
  assert.match(details, /系统盘 C:\\/);
  assert.match(details, /系统盘已用 \/ 容量/);
  assert.doesNotMatch(details, /普通用户可用|系统根分区/);
  for (const table of [false, true]) {
    const html = context.guestDiskMeterHtml(data, {table});
    assert.match(html, /系统盘 C:\\/);
    assert.match(html, /pve-compact-disk/);
    assert.match(html, /progress-fill/);
    assert.match(html, /width:20.0%/);
  }
  data.diskUsage.filesystem = normalizeGuestFilesystem(sample(false));
  assert.match(context.guestDiskHtml(data), /系统盘 \/ 的文件系统计数/);
  assert.match(context.guestDiskHtml(data), /普通用户可用/);
});
