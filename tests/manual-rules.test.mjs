import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RULE_TYPES, normalizeManualRule, normalizeManualRules, parseManualRuleText, formatManualRule, referencedRuleProviders } from '../public/js/manual-rule-model.js';
import { HubDatabase } from '../server/db.mjs';
import { normalizeRuleGroup, composeTemplateGroups } from '../server/rule-templates.mjs';
import { buildClashYaml } from '../server/clash-builder.mjs';
import { createApp } from '../server/index.mjs';

const row = (type='DOMAIN',content='example.com',policy='DIRECT',position='prepend',options=[]) => ({type,content,policy,position,options});
const node = { id:'fixture',name:'Fixture',domain:'proxy.example',port:443,protocol:'vless',tls:false,enabled:true,staticCredential:'11111111-1111-4111-8111-111111111111',credentialMode:'node_static' };
function database(t) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-manual-'));
  const db=new HubDatabase({dataDir,dbPath:path.join(dataDir,'test.sqlite'),probeIntervalMin:15,openlucky:{},headscale:{}});
  t.after(()=>{db.close();assert.ok(path.resolve(dataDir).startsWith(path.join(path.resolve(os.tmpdir()),'homenet-manual-')));fs.rmSync(dataDir,{recursive:true,force:true});});return db;
}

test('manual model covers 35 Windows-compatible core types and round-trips examples',()=>{
  assert.equal(RULE_TYPES.length,35);assert.ok(!RULE_TYPES.some(x=>['UID','SUB-RULE'].includes(x.value)));
  for(const type of RULE_TYPES){const r=normalizeManualRule(row(type.value,type.example,'DIRECT',type.value==='MATCH'?'append':'prepend'));assert.deepEqual(parseManualRuleText(formatManualRule(r),r.position),[r]);}
  assert.equal(normalizeManualRule(row('domain','EXAMPLE.COM.')).content,'example.com');
  assert.equal(normalizeManualRule(row('DOMAIN','公司.example')).content,'xn--55qx5d.example');
});

test('manual validation rejects injection, unsafe ranges, incompatible types/options and malformed logic',()=>{
  const bad=[row('DOMAIN','evil.example\nMATCH,DIRECT'),row('DOMAIN','https://example.com'),row('DOMAIN','example.com:443'),row('IP-CIDR','192.0.2.1/99'),row('IP-CIDR','999.0.0.0/8'),row('IP-CIDR6','192.0.2.1/24'),row('SRC-PORT','100-1'),row('DST-PORT','65536'),row('IP-ASN','4294967296'),row('DSCP','64'),row('NETWORK','ICMP'),row('IN-TYPE','MIXED'),row('IN-TYPE','HYSTERIA'),row('UID','1000'),row('SUB-RULE','foo'),row('DOMAIN-REGEX','(?=evil)'),row('DOMAIN-REGEX','(a)\\1'),row('DOMAIN-REGEX','a{2,4}'),row('DOMAIN-REGEX','a{1001}'),row('DOMAIN-REGEX','\\u1234'),row('DOMAIN-REGEX','\\q'),row('DOMAIN','example.com','MISSING'),row('DOMAIN','example.com','DIRECT','prepend',['src']),row('IP-CIDR','192.0.2.0/24','DIRECT','prepend',['unknown']),row('AND','((MATCH,DIRECT),(DOMAIN,example.com))'),row('NOT','((DOMAIN,a.example),(DOMAIN,b.example))'),row('AND','((DOMAIN,a.example))')];
  for(const value of bad)assert.throws(()=>normalizeRuleGroup({name:'bad',kind:'manual',manualRules:[value]}),{statusCode:400});
  for(const options of [123,{},'no-resolve'])assert.throws(()=>normalizeRuleGroup({name:'bad',kind:'manual',manualRules:[{...row(),options}]}),{statusCode:400});
  assert.throws(()=>parseManualRuleText('DOMAIN,example.com','prepend'),/处理策略/);
  assert.throws(()=>normalizeManualRules([]));assert.throws(()=>normalizeManualRules(Array(1001).fill(row())));
  assert.throws(()=>parseManualRuleText('DOMAIN,ok.example,DIRECT\nBAD,x,DIRECT','prepend'),/第 2 行/);
});

test('logical nesting limit, provider references, batch positions and single final MATCH are enforced',()=>{
  let expression='(DOMAIN,example.com)';for(let i=0;i<4;i++)expression='(NOT,('+expression+'))';
  assert.throws(()=>normalizeManualRule(row('NOT','('+expression+')')),/嵌套/);
  const logical=normalizeManualRule(row('AND','((RULE-SET,grp_test_0),(NOT,((NETWORK,UDP))))'));
  assert.deepEqual(referencedRuleProviders(logical),['grp_test_0']);
  const pre=parseManualRuleText('#comment\n- DOMAIN,example.com,DIRECT','prepend');
  const post=parseManualRuleText('"PROCESS-PATH,C:\\\\App\\\\app.exe,PROXY"\nMATCH,PROXY','append');
  assert.equal(post[0].content,'C:\\App\\app.exe');assert.equal(normalizeManualRules([...post,...pre])[0].position,'prepend');
  assert.throws(()=>normalizeManualRules([row('MATCH','','DIRECT','prepend')]));
  assert.throws(()=>normalizeManualRules([row('MATCH','','DIRECT','append'),row('DOMAIN','x.example','DIRECT','append')]));
  assert.throws(()=>normalizeManualRules([row(),row()]));
});

test('manual groups compose in template order, deduplicate, validate references and conflicting fallbacks',()=>{
  const one={id:'grp_one',manualRules:[row(),row('MATCH','','DIRECT','append')]};
  const two={id:'grp_two',manualRules:[row(),row('DOMAIN','second.example','PROXY','append')]};
  const result=composeTemplateGroups({groupIds:[one.id,two.id]},[one,two]);
  assert.equal(result.manualRules.length,3);assert.equal(result.manualRules.at(-1).type,'MATCH');assert.equal(result.manualRules[1].content,'second.example');
  assert.throws(()=>composeTemplateGroups({groupIds:[one.id,'grp_bad']},[one,{id:'grp_bad',manualRules:[row('MATCH','','PROXY','append')]}]),/不同的 MATCH/);
  assert.throws(()=>composeTemplateGroups({groupIds:['grp_ref']},[{id:'grp_ref',manualRules:[row('RULE-SET','grp_remote_0')]}]),/未选择/);
});

test('manual group persistence and edits survive subscription refresh; protected direct rules and DNS retain priority',t=>{
  const db=database(t);
  const company=db.createRuleGroup({name:'公司',directDomains:['corp.example']});
  const home=db.createRuleGroup({name:'家庭',directDomains:['home.example'],directCidrs:['198.51.100.0/24']});
  const manual=db.createRuleGroup({name:'手动',kind:'manual',manualRules:[row('DOMAIN','front.example','REJECT'),row('PROCESS-PATH','C:\\App\\app.exe','PROXY','append'),row('MATCH','','DIRECT','append')]});
  for(const baseTemplate of ['standard','minimal']){
    const base=db.createRuleTemplate({name:'base'+baseTemplate,baseTemplate,groupIds:[company.id,home.id]});
    const mixed=db.createRuleTemplate({name:'mixed'+baseTemplate,baseTemplate,groupIds:[manual.id,company.id,home.id]});
    const sub=db.createSubscription({name:'sub'+baseTemplate,ruleTemplate:mixed.id});
    const yaml=buildClashYaml(sub,[node],db.getSettings(),db.listRuleTemplates());
    const plain=buildClashYaml({...sub,ruleTemplate:base.id},[node],db.getSettings(),db.listRuleTemplates());
    for(const protectedRule of ['DOMAIN-SUFFIX,corp.example,DIRECT','DOMAIN-SUFFIX,home.example,DIRECT','IP-CIDR,198.51.100.0/24,DIRECT','IP-CIDR,100.64.0.0/10,DIRECT','IP-CIDR6,fc00::/7,DIRECT'])assert.ok(yaml.indexOf(protectedRule)<yaml.indexOf('DOMAIN,front.example,REJECT'));
    assert.equal(yaml.slice(yaml.indexOf('dns:'),yaml.indexOf('# Rule template:')),plain.slice(plain.indexOf('dns:'),plain.indexOf('# Rule template:')));
    assert.equal((yaml.match(/MATCH,/g)||[]).length,1);assert.ok(yaml.indexOf('PROCESS-PATH,')<yaml.indexOf('MATCH,DIRECT'));assert.ok(yaml.includes('C:\\\\App\\\\app.exe'));
    assert.throws(()=>db.updateRuleGroup(manual.id,{manualRules:[row('RULE-SET','missing')]}),/未选择/);
    assert.equal(db.getRuleGroup(manual.id).manualRules[0].content,'front.example');
  }
  db.updateRuleGroup(manual.id,{manualRules:[row('DOMAIN','updated.example','PROXY')]});
  const persisted=new HubDatabase(db.config);assert.equal(persisted.getRuleGroup(manual.id).manualRules[0].content,'updated.example');persisted.close();
});

test('authenticated API creates, updates and exports manual groups; malformed options return 400',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-manual-api-'));
  const token='manual-rule-test-only',app=createApp({skipDotEnv:true,PORT:0,HOST:'127.0.0.1',DATA_DIR:dataDir,DEMO_MODE:'false',ADMIN_TOKEN:token,WEBHOOK_SECRET:'test-only',ENABLE_SCHEDULER:'false'});
  const {port}=await app.start();t.after(async()=>{await app.stop();fs.rmSync(dataDir,{recursive:true,force:true});});
  const api=async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${port}${url}`,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
  const bad=await api('/api/rule-groups','POST',{name:'bad',kind:'manual',manualRules:[{...row(),options:123}]});assert.equal(bad.status,400);
  const group=await api('/api/rule-groups','POST',{name:'手动测试',kind:'manual',manualRules:[row()]});assert.equal(group.status,201);
  const template=await api('/api/rule-templates','POST',{name:'手动模板',groupIds:[group.data.group.id]});assert.equal(template.status,201);
  const fixture=await api('/api/vps/nodes','POST',{name:'Fixture',protocol:'vless',domain:'proxy.example',port:443,tls:false});assert.equal(fixture.status,201);
  const sub=await api('/api/subscriptions','POST',{name:'测试订阅',ruleTemplate:template.data.template.id,nodeIds:[fixture.data.node.id]});assert.equal(sub.status,201);
  let yaml=await api(`/api/subscriptions/${sub.data.subscription.id}/yaml`);assert.ok(yaml.data.yaml.includes('DOMAIN,example.com,DIRECT'));
  assert.equal((await api(`/api/rule-groups/${group.data.group.id}`,'PATCH',{manualRules:[row('DOMAIN','new.example','PROXY')]})).status,200);
  yaml=await api(`/api/subscriptions/${sub.data.subscription.id}/yaml`);assert.ok(yaml.data.yaml.includes('DOMAIN,new.example,PROXY'));assert.ok(!yaml.data.yaml.includes('DOMAIN,example.com,DIRECT'));
  assert.equal((await api(`/api/rule-groups/${group.data.group.id}`,'DELETE')).status,409);
});

test('manual DIRECT domain DNS exceptions preserve exact/suffix scope without promoting route position',t=>{
  const db=database(t);
  const manual=db.createRuleGroup({name:'DNS only',kind:'manual',manualRules:[row('DOMAIN','exact.corp.example','DIRECT','append'),row('DOMAIN-SUFFIX','suffix.corp.example','DIRECT','append'),row('DOMAIN-REGEX','.*regex.*','DIRECT','append')]});
  const template=db.createRuleTemplate({name:'DNS only',groupIds:[manual.id]});
  const sub=db.createSubscription({name:'DNS only',ruleTemplate:template.id});
  const yaml=buildClashYaml(sub,[node],db.getSettings(),db.listRuleTemplates());
  const dns=yaml.slice(yaml.indexOf('dns:'),yaml.indexOf('# Rule template:'));
  assert.ok(dns.includes('"exact.corp.example":\n      - "system"'));
  assert.ok(!dns.includes('+.exact.corp.example'));
  assert.ok(dns.includes('"+.suffix.corp.example":\n      - "system"'));
  assert.ok(!dns.includes('regex'));
  assert.ok(yaml.indexOf('DOMAIN,exact.corp.example,DIRECT')>yaml.indexOf('  - GEOIP,CN,DIRECT'));
  assert.ok(!yaml.includes('DOMAIN-SUFFIX,exact.corp.example,DIRECT'));
});
