import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {HubDatabase} from '../server/db.mjs';
import {buildSubscriptionHeaders} from '../server/clash-builder.mjs';
import {applyUsageSnapshot,getUsageAccounting,resetUsagePeriod,invalidateSharedUsageSources} from '../server/usage-accounting.mjs';
import {createApp} from '../server/index.mjs';

const uuid = '11111111-1111-4111-8111-111111111111';
const credentialHash = crypto.createHash('sha256').update(uuid).digest('hex');
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-traffic-'));
  const db=new HubDatabase({dataDir:dir,dbPath:path.join(dir,'test.sqlite'),probeIntervalMin:15,openlucky:{},headscale:{}});
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const node=db.createNode({name:'Japan',staticCredential:uuid,port:443});
  const sub=db.createSubscription({name:'main',nodeIds:[node.id],quotaGb:500});
  let at=Date.now();
  const sample=(up,down,patch={})=>({subscriptionId:sub.id,nodeId:node.id,credentialHash,sourceKind:'3x-ui-user',sourceEpoch:'xui:1:0',uploadTotal:up,downloadTotal:down,observedAt:new Date(at+=1000).toISOString(),...patch});
  return {db,node,sub,sample};
}

test('old 640 GiB counters form a baseline; only real increments reach bytes/header',t=>{
  const {db,sub,sample}=fixture(t),old=640*1024**3;
  assert.equal(applyUsageSnapshot(db,sample(old,old)).baseline,true);
  assert.equal(db.getSubscription(sub.id).uploadBytes,0);
  const current=sample(old+120,old+2097152),r=applyUsageSnapshot(db,current);
  assert.equal(r.addedUpload,120);assert.equal(r.addedDownload,2097152);
  const header=buildSubscriptionHeaders(db.getSubscription(sub.id),db.getSettings())['Subscription-Userinfo'];
  assert.equal(header,'upload=120; download=2097152; total=536870912000; expire=0');
  assert.equal(getUsageAccounting(db,sub).mode,'complete');
  assert.equal(applyUsageSnapshot(db,current).duplicate,true);
  assert.equal(db.getSubscription(sub.id).downloadBytes,2097152);
});

test('new quota period cannot inherit traffic from before reset; node monthly quotas stay independent',t=>{
  const {db,node,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(10000,20000));applyUsageSnapshot(db,sample(11000,22000));
  db.updateNode(node.id,{uploadBytes:0,downloadBytes:0,lastResetMonth:'2026-12'});
  applyUsageSnapshot(db,sample(12000,23000));assert.equal(db.getSubscription(sub.id).uploadBytes,2000);
  resetUsagePeriod(db,sub.id);assert.equal(getUsageAccounting(db,sub).sources[0].status,'baseline_pending');
  assert.equal(applyUsageSnapshot(db,sample(13000,24000)).baseline,true);
  assert.equal(db.getSubscription(sub.id).uploadBytes,0);
  applyUsageSnapshot(db,sample(13123,24456));assert.equal(db.getSubscription(sub.id).uploadBytes,123);assert.equal(db.getSubscription(sub.id).downloadBytes,456);
});

test('source restarts, counter rollback and source-kind changes establish new baselines',t=>{
  const {db,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(1000,1000));applyUsageSnapshot(db,sample(1100,1200));
  assert.equal(applyUsageSnapshot(db,sample(50,60)).counterReset,true);
  applyUsageSnapshot(db,sample(55,66));assert.equal(db.getSubscription(sub.id).uploadBytes,105);
  assert.equal(applyUsageSnapshot(db,sample(500,600,{sourceEpoch:'xray:new',sourceKind:'xray-user'})).baseline,true);
  assert.equal(db.getSubscription(sub.id).downloadBytes,206);
});

test('shared static identities are never charged to multiple subscriptions, including a later unshare',t=>{
  const {db,node,sub,sample}=fixture(t);
  applyUsageSnapshot(db,sample(1000,1000));
  const other=db.createSubscription({name:'other',nodeIds:[node.id]});invalidateSharedUsageSources(db);
  assert.throws(()=>applyUsageSnapshot(db,sample(1200,1400)),/Shared static/);
  assert.equal(getUsageAccounting(db,sub).sources[0].status,'shared_identity');
  db.deleteSubscription(other.id);
  assert.equal(applyUsageSnapshot(db,sample(2000,3000)).baseline,true);
  assert.equal(db.getSubscription(sub.id).downloadBytes,0);
  applyUsageSnapshot(db,sample(2010,3020));assert.equal(db.getSubscription(sub.id).downloadBytes,20);
});

test('missing sources and staleness do not become zero traffic or complete coverage',t=>{
  const {db,node,sub,sample}=fixture(t);
  assert.equal(getUsageAccounting(db,sub).mode,'unavailable');
  applyUsageSnapshot(db,sample(0,0,{available:false}));assert.equal(getUsageAccounting(db,sub).mode,'unavailable');
  applyUsageSnapshot(db,sample(1000,1000));
  assert.equal(getUsageAccounting(db,sub,Date.now()+300000).sources[0].status,'stale');
  applyUsageSnapshot(db,sample(0,0,{available:false}));
  assert.equal(getUsageAccounting(db,sub).sources[0].status,'unavailable');
  applyUsageSnapshot(db,sample(1500,1600));assert.equal(db.getSubscription(sub.id).downloadBytes,600);
  const second=db.createNode({name:'unconfigured',staticCredential:'different'});
  db.updateSubscription(sub.id,{nodeIds:[node.id,second.id]});assert.equal(getUsageAccounting(db,db.getSubscription(sub.id)).mode,'partial');
});

test('counter identity, timestamp order, quota enforcement and invalid input guards',t=>{
  const {db,sub,sample}=fixture(t);
  assert.throws(()=>applyUsageSnapshot(db,sample(0,0,{credentialHash:'0'.repeat(64)})),/identity/);
  assert.throws(()=>applyUsageSnapshot(db,sample(-1,0)),/non-negative/);
  assert.throws(()=>applyUsageSnapshot(db,sample(null,0)),/non-negative/);
  const first=sample(10,20);applyUsageSnapshot(db,first);
  assert.throws(()=>applyUsageSnapshot(db,{...first,uploadTotal:11}),/Conflicting/);
  assert.equal(applyUsageSnapshot(db,{...first,observedAt:new Date(Date.parse(first.observedAt)-1000).toISOString()}).stale,true);
  db.updateSubscription(sub.id,{quotaBytes:100});
  applyUsageSnapshot(db,sample(60,80));assert.equal(db.getSubscription(sub.id).status,'exhausted');
});

test('webhook authentication -> cumulative baseline -> real header delta -> reset boundary',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-traffic-api-'));
  const token='test-only-admin',secret='test-only-webhook';
  const app=createApp({skipDotEnv:true,PORT:0,HOST:'127.0.0.1',DATA_DIR:dir,DEMO_MODE:'false',ADMIN_TOKEN:token,WEBHOOK_SECRET:secret,ENABLE_SCHEDULER:'false'});
  const {port}=await app.start();
  t.after(async()=>{await app.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${port}`;
  const api=async(url,method='GET',body,headers={Authorization:'Bearer '+token})=>{
    const r=await fetch(base+url,{method,headers:{...headers,...(body ? {'Content-Type':'application/json'} : {})},...(body ? {body:JSON.stringify(body)} : {})});
    return {status:r.status,data:await r.json()};
  };
  const node=(await api('/api/vps/nodes','POST',{name:'fixture',domain:'proxy.example',port:443,staticCredential:uuid})).data.node;
  const sub=(await api('/api/subscriptions','POST',{name:'main',nodeIds:[node.id],quotaGb:500})).data.subscription;
  const payload={subscriptionId:sub.id,nodeId:node.id,credentialHash,sourceKind:'xray-user',sourceEpoch:'test:1',uploadTotal:1000000000,downloadTotal:2000000000,observedAt:new Date().toISOString()};
  assert.equal((await api('/api/webhook/usage-snapshot','POST',payload,{})).status,401);
  const wh={'X-Webhook-Secret':secret};
  assert.equal((await api('/api/webhook/usage-snapshot','POST',payload,wh)).data.baseline,true);
  const newer={...payload,uploadTotal:payload.uploadTotal+1024,downloadTotal:payload.downloadTotal+2097152,observedAt:new Date(Date.now()+1000).toISOString()};
  assert.equal((await api('/api/webhook/usage-snapshot','POST',newer,wh)).data.addedDownload,2097152);
  assert.equal((await api('/api/webhook/usage-snapshot','POST',newer,wh)).data.duplicate,true);
  const response=await fetch(base+'/sub/'+sub.token,{headers:{'User-Agent':'clash-verge/test'}});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Subscription-Userinfo'),'upload=1024; download=2097152; total=536870912000; expire=0');
  assert.equal((await api('/api/subscriptions/'+sub.id+'/accounting')).data.accounting.mode,'complete');
  assert.equal((await api('/api/subscriptions/'+sub.id+'/reset','POST',{})).status,200);
  const afterReset={...newer,uploadTotal:newer.uploadTotal+500,downloadTotal:newer.downloadTotal+500,observedAt:new Date(Date.now()+2000).toISOString()};
  assert.equal((await api('/api/webhook/usage-snapshot','POST',afterReset,wh)).data.baseline,true);
  assert.equal((await api('/api/subscriptions/'+sub.id+'/yaml')).data.headers['Subscription-Userinfo'],'upload=0; download=0; total=536870912000; expire=0');
});
