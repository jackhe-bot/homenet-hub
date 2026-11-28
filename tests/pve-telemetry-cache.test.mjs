import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelemetryCache} from '../server/adapters/pve-telemetry-cache.mjs';
const epoch=Date.now();

test('memory refreshes in 5s while disk and guest SSH only run every 25s',async()=>{
  let time=epoch;const operations=[];
  const cache=createTelemetryCache(async(_ctx,op)=>{operations.push(op);return new Map([[103,{checkedAt:new Date(time).toISOString(),memory:op==='guest-memory'?{totalBytes:120,availableBytes:60}:null,disk:op==='guest-metrics'?{mappedBytes:50,allocatedBytes:512}:null,filesystem:op==='guest-metrics'?{checkedAt:new Date(time).toISOString()}:null}]]);},{now:()=>time});
  let data=await cache.get('pve',{});assert.equal(data.get(103).memory,null);
  time+=1000;await cache.get('pve',{});assert.equal(operations.length,1);
  time=epoch+5000;data=await cache.get('pve',{});assert.equal(data.get(103).memory.availableBytes,60);
  assert.equal(data.get(103).disk.mappedBytes,50);assert.equal(Date.parse(data.get(103).disk.checkedAt),epoch);
  for(time=epoch+10000;time<=epoch+25000;time+=5000)await cache.get('pve',{});
  assert.deepEqual(operations,['guest-metrics','guest-memory','guest-memory','guest-memory','guest-memory','guest-metrics']);
});

test('parallel overview/detail requests share the same in-flight snapshot',async()=>{
  let release,calls=0;
  const cache=createTelemetryCache(()=>{calls++;return new Promise(r=>release=r);});
  const first=cache.get('pve',{}),second=cache.get('pve',{});
  assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);release(new Map());await first;
});

test('network duration cannot turn 5s polling into a 10s memory interval',async()=>{
  let time=epoch;const operations=[];
  const cache=createTelemetryCache(async(_ctx,op)=>{operations.push(op);time+=1000;return new Map();},{now:()=>time});
  await cache.get('pve',{});time=epoch+5000;await cache.get('pve',{});
  assert.deepEqual(operations,['guest-metrics','guest-memory']);
});

test('failed full reads do not create an SSH retry storm or relabel stale disk as fresh',async()=>{
  let time=epoch;const operations=[];
  const cache=createTelemetryCache(async(_ctx,op)=>{operations.push(op);if(time===epoch)return new Map([[102,{checkedAt:new Date(time).toISOString(),memory:{},disk:{mappedBytes:50}}]]);if(op==='guest-metrics')return null;return new Map([[102,{checkedAt:new Date(time).toISOString(),memory:{}}]]);},{now:()=>time});
  await cache.get('pve',{});
  time=epoch+25000;await cache.get('pve',{});
  time=epoch+30000;let data=await cache.get('pve',{});assert.equal(operations.at(-1),'guest-memory');assert.equal(Date.parse(data.get(102).disk.checkedAt),epoch);
  time=epoch+125000;await cache.get('pve',{});time+=5000;data=await cache.get('pve',{});assert.equal(data.get(102).disk,null);
});
