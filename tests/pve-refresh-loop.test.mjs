import test from 'node:test';
import assert from 'node:assert/strict';
import {createPollingLoop, createRefreshQueue} from '../public/js/pve-refresh-loop.mjs';

const flush = async () => { for (let i=0;i<10;i++) await Promise.resolve(); };
function fakeClock() {
  let time=0,seq=0;
  const timers=new Map();
  return {now:()=>time, timers,
    setTimer(fn,delay){const id=++seq;timers.set(id,{fn,at:time+delay});return id;},
    clearTimer(id){timers.delete(id);},
    async advance(ms){const target=time+ms;let steps=0;while(true){await flush();const next=[...timers.entries()].filter(([,t])=>t.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;if(++steps>100)throw Error('timer loop');time=next[1].at;timers.delete(next[0]);next[1].fn();}time=target;await flush();},
  };
}
function visibility() {const listeners=new Set();return {visible:true,listeners,addEventListener(_e,fn){listeners.add(fn);},removeEventListener(_e,fn){listeners.delete(fn);},change(value){this.visible=value;for(const fn of listeners)fn();}};}

test('foreground updates every 5s, never overlaps and stops scheduling after unmount',async()=>{
  const clock=fakeClock(), vis=visibility();let calls=0,release;
  const loop=createPollingLoop({...clock,visibilityTarget:vis,isVisible:()=>vis.visible,request:()=>{calls++;if(calls===1)return new Promise(r=>release=r);}});
  loop.start();loop.start();assert.equal(vis.listeners.size,1);
  await clock.advance(5000);assert.equal(calls,1);
  await clock.advance(15000);assert.equal(calls,1);
  release();await flush();await clock.advance(0);assert.equal(calls,2);
  await clock.advance(5000);assert.equal(calls,3);
  loop.stop();assert.equal(clock.timers.size,0);assert.equal(vis.listeners.size,0);
  await clock.advance(60000);assert.equal(calls,3);
});

test('hidden pages use 30s and returning to foreground immediately refreshes',async()=>{
  const clock=fakeClock(),vis=visibility();let calls=0;
  const loop=createPollingLoop({...clock,visibilityTarget:vis,isVisible:()=>vis.visible,request:async()=>{calls++;}});
  loop.start();vis.change(false);await clock.advance(29999);assert.equal(calls,0);
  await clock.advance(1);assert.equal(calls,1);
  await clock.advance(1000);vis.change(true);await flush();assert.equal(calls,2);
  await clock.advance(5000);assert.equal(calls,3);loop.stop();
});

test('completion after teardown cannot restart timers',async()=>{
  const clock=fakeClock();let release,calls=0;
  const loop=createPollingLoop({...clock,request:()=>{calls++;return new Promise(r=>release=r);}});
  loop.start({immediate:true});await flush();loop.stop();release();await flush();
  assert.equal(clock.timers.size,0);await clock.advance(100000);assert.equal(calls,1);
});

test('automatic ticks coalesce while explicit refreshes collapse to one post-write follow-up',async()=>{
  let calls=0,release;const seen=[];
  const queue=createRefreshQueue(async options=>{calls++;seen.push(options.host);if(calls===1)await new Promise(r=>release=r);});
  const first=queue.request({host:'old'});queue.request({automatic:true});queue.request({host:'new'});queue.request({host:'latest'});
  assert.equal(calls,1);release();await first;assert.equal(calls,2);assert.deepEqual(seen,['old','latest']);
  queue.stop();await queue.request({host:'ignored'});assert.equal(calls,2);
});

test('a failed background poll retains its schedule without unhandled rejection',async()=>{
  const clock=fakeClock();let failures=0,calls=0;
  const loop=createPollingLoop({...clock,request:async()=>{calls++;throw Error('offline');},onError:()=>{failures++;}});
  loop.start();await clock.advance(10000);assert.equal(calls,2);assert.equal(failures,2);assert.equal(clock.timers.size,1);loop.stop();
});
