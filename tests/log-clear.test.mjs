import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadConfig} from '../server/config.mjs';import {HubDatabase} from '../server/db.mjs';
test('manual cleanup honors filters, protects archives, freezes selection and prevents re-ingestion',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hub-clear-'));const config={...loadConfig(),dataDir:dir,dbPath:path.join(dir,'db.sqlite'),demoMode:false};let db=new HubDatabase(config);
 try{
  const put=(key,extra={})=>db.recordSecurityEvent({dedupeKey:key,source:'openlucky',category:'proxy_error',host:'one.example',title:key,...extra});
  const old=put('old'),other=put('other',{host:'two.example'}),pin=put('pin',{pinned:true}),attack=put('attack',{source:'waf',category:'attack'});
  const preview=db.previewSecurityEventClear({hours:0,host:'one.example'});assert.deepEqual(preview.ids,[old.id]);assert.equal(preview.skipped,2);
  const fresh=put('fresh');
  const result=db.clearSecurityEvents([...preview.ids,pin.id,attack.id],{actor:'tester'});assert.deepEqual(result,{cleared:1,skipped:2});
  assert.equal(db.listSecurityEvents({hours:0}).total,4);assert.equal(db.getSecuritySummary24h().anomalyHits24h,4);
  assert.equal(put('old').inserted,false);assert.equal(db.listSecurityEvents({hours:0}).total,4);
  assert.equal(db.db.prepare('SELECT cleared_by FROM security_events WHERE id=?').get(old.id).cleared_by,'tester');
  assert.equal(db.listSecurityEvents({hours:0,host:'two.example'}).items[0].id,other.id);assert.ok(db.listSecurityEvents({hours:0}).items.some(x=>x.id===fresh.id));
  // Retention may delete the payload, but a compact dedupe mark still blocks old imports.
  db.db.prepare('UPDATE security_events SET created_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z',old.id);db.pruneExpiredLogs();
  db.close();db=new HubDatabase(config);assert.equal(put('old').cleared,true);assert.equal(db.listSecurityEvents({hours:0}).total,4);
  assert.throws(()=>db.clearSecurityEvents('all'));
  const escalation=put('old',{source:'waf',category:'attack'});assert.equal(escalation.retentionTier,'permanent');assert.equal(db.listSecurityEvents({hours:0}).total,5);
  // Re-check protection at execution time, after the user saw the preview.
  const second=db.previewSecurityEventClear({hours:0,host:'two.example'});db.setSecurityEventPinned(other.id,true);
  assert.deepEqual(db.clearSecurityEvents(second.ids),{cleared:0,skipped:1});
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
