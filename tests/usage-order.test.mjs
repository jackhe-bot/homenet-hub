import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {HubDatabase} from '../server/db.mjs';
import {applyUsageSnapshot,getUsageAccounting} from '../server/usage-accounting.mjs';

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-usage-order-'));
  const db=new HubDatabase({dataDir:dir,dbPath:path.join(dir,'test.sqlite'),probeIntervalMin:15,openlucky:{},headscale:{}});
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const uuid='11111111-1111-4111-8111-111111111111';
  const node=db.createNode({name:'fixture',staticCredential:uuid,port:443});
  const sub=db.createSubscription({name:'fixture',nodeIds:[node.id],quotaGb:500});
  const base=Date.now()-10000;
  const sample=(at,up,patch={})=>({subscriptionId:sub.id,nodeId:node.id,credentialHash:crypto.createHash('sha256').update(uuid).digest('hex'),sourceKind:'xray-user',sourceEpoch:'fixture:1',uploadTotal:up,downloadTotal:0,observedAt:new Date(base+at).toISOString(),...patch});
  return {db,sub,node,sample};
}

test('delayed old source counters cannot rewind a newer cursor and be charged twice',t=>{
  const {db,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(0,0));applyUsageSnapshot(db,sample(5000,200));
  assert.equal(applyUsageSnapshot(db,sample(2000,100)).stale,true);
  applyUsageSnapshot(db,sample(8000,210));assert.equal(db.getSubscription(sub.id).uploadBytes,210);
});

test('old unavailability replay cannot hide a later measured source',t=>{
  const {db,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(0,0));applyUsageSnapshot(db,sample(5000,200));
  assert.equal(applyUsageSnapshot(db,sample(2000,0,{available:false})).stale,true);
  assert.equal(getUsageAccounting(db,sub).mode,'complete');
  assert.equal(db.getSubscription(sub.id).uploadBytes,200);
});

test('latest attempted time orders failures and successful recovery without dropping the gap',t=>{
  const {db,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(0,0));applyUsageSnapshot(db,sample(3000,200));
  const failed=sample(6000,0,{available:false});applyUsageSnapshot(db,failed);
  assert.equal(getUsageAccounting(db,sub).sources[0].status,'unavailable');
  assert.equal(applyUsageSnapshot(db,sample(5000,220)).stale,true);
  assert.equal(getUsageAccounting(db,sub).sources[0].status,'unavailable');
  assert.equal(applyUsageSnapshot(db,failed).duplicate,true);
  applyUsageSnapshot(db,sample(8000,250));assert.equal(getUsageAccounting(db,sub).mode,'complete');
  assert.equal(db.getSubscription(sub.id).uploadBytes,250);
});

test('unavailable duplicate cannot override success at that same timestamp',t=>{
  const {db,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(0,0));const current=sample(5000,200);applyUsageSnapshot(db,current);
  assert.equal(applyUsageSnapshot(db,{...current,available:false}).duplicate,true);
  assert.equal(getUsageAccounting(db,sub).mode,'complete');
  assert.throws(()=>applyUsageSnapshot(db,{...current,uploadTotal:201}),/Conflicting snapshot/);
});
