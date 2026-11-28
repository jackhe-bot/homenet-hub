import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGuestFilesystem} from '../server/adapters/pve-filesystem-normalize.mjs';
const row = () => ({source:'/dev/mapper/vg-root',device:'253:0',mountpoint:'/',fsType:'ext4',totalBytes:10000,usedBytes:4000,freeBytes:6000,availableBytes:5500});
const sample=()=>{const root=row();return {checkedAt:new Date().toISOString(),rootFilesystem:root,filesystems:[root]};};

test('root filesystem keeps used, free, available and reserved separate',()=>{
  const result=normalizeGuestFilesystem(sample());
  assert.equal(result.usedBytes,4000);assert.equal(result.availableBytes,5500);assert.equal(result.reservedBytes,500);
  assert.equal(result.sourceType,'ssh-statvfs');
});
test('missing, stale, partial or inconsistent root capacity is unknown',()=>{
  for(const value of [null,{...sample(),checkedAt:'2000-01-01'},{...sample(),rootFilesystem:null}])assert.equal(normalizeGuestFilesystem(value),null);
  const bad=sample();bad.filesystems[0].usedBytes=10001;assert.equal(normalizeGuestFilesystem(bad),null);
});
