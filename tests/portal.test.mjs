import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.mjs';
import { portalFromRules } from '../server/routes/portal.mjs';

test('首次首页使用现有反代分组，同域规则去重，忽略泛域名',()=>{
  const source={pairedDomains:[{domain:'git.example.com',groupName:'开发',defaultRule:{name:'GitLab'}},{domain:'git.example.com',groupName:'开发'},{domain:'*.example.com',groupName:'开发'}]};
  const portal=portalFromRules(source);assert.equal(portal.services.length,1);
  assert.equal(portal.groups.find(g=>g.id===portal.services[0].groupId).name,'开发');
  assert.equal(portal.services[0].name,'GitLab');assert.match(portal.services[0].icon,/^\/portal-icons\//);
  assert.deepEqual(portalFromRules(source),portal);
});

test('门户配置保留在数据库中，拒绝未登录写入、过期覆盖及无效关联',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homenet-portal-test-'));
  const options={skipDotEnv:true,HOST:'127.0.0.1',PORT:0,DATA_DIR:dir,DEMO_MODE:'true',ADMIN_TOKEN:'portal-test-only-token',ENABLE_SCHEDULER:'false'};
  let app=createApp(options),base='';
  async function start(){const {port}=await app.start();base=`http://127.0.0.1:${port}`;}
  const request=async(method,body)=>fetch(base+'/api/portal',{method,headers:{'X-Admin-Token':options.ADMIN_TOKEN,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  try{
    await start();assert.equal((await fetch(base+'/api/portal')).status,401);
    const initial=await(await request('GET')).json();
    const config={...initial,services:[{id:'service-1',name:'Example',href:'https://example.com/',groupId:'default',icon:'',pinned:true}]};
    assert.equal((await request('PUT',config)).status,200);
    assert.equal((await request('PUT',config)).status,409);
    const saved=await(await request('GET')).json();
    for(const patch of [{href:'javascript:alert(1)'},{href:'https://user:password@example.com'},{groupId:'missing'},{icon:'https://example.com/icon.png'}]){
      assert.equal((await request('PUT',{...saved,services:[{...saved.services[0],...patch}]})).status,400);
    }
    assert.equal((await request('PUT',{...saved,groups:[{id:'default',name:'x'},{id:'other',name:'x'}]})).status,400);
    await app.stop();app=createApp(options);await start();
    assert.deepEqual(await(await request('GET')).json(),saved);
  }finally{await app.stop();}
});
