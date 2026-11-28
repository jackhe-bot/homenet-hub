import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadConfig} from '../server/config.mjs';
import {HubDatabase} from '../server/db.mjs';
import {pageInfo} from '../public/js/pagination.js';
test('security and audit pagination reaches history and clamps shrinking result sets',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hub-paging-'));const db=new HubDatabase({...loadConfig(),dataDir:dir,dbPath:path.join(dir,'db.sqlite'),demoMode:false});
 try{
 for(let i=0;i<235;i++){db.addAudit({actor:'tester',module:i%2?'pve':'auth',action:'test',target:String(i)});db.recordSecurityEvent({source:'openlucky',category:'proxy_error',title:'event '+i,detail:String(i),host:i%2?'one.example':'two.example'});}
 const a=db.auditPage({limit:20,page:1}),b=db.auditPage({limit:20,page:2});assert.equal(a.total,235);assert.equal(new Set([...a.items,...b.items].map(x=>x.id)).size,40);assert.equal(db.auditPage({limit:20,page:999}).items.length,15);
 const e=db.listSecurityEvents({hours:0,limit:20,page:12});assert.equal(e.total,235);assert.equal(e.items.length,15);
 const filtered=db.listSecurityEvents({hours:0,host:'one.example',limit:20,page:999});assert.equal(filtered.total,117);assert.equal(filtered.page,6);assert.equal(filtered.items.length,17);
 assert.equal(pageInfo(0,999,20).page,1);assert.equal(pageInfo(21,999,20).page,2);
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
