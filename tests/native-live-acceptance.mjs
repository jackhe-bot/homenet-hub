import fs from 'node:fs';
import {loadConfig} from '../server/config.mjs';import {HubDatabase} from '../server/db.mjs';import {readRfbFrame} from './rfb-test-client.mjs';
const initial=JSON.parse(fs.readFileSync(0,'utf8'));const vmid=String(initial.vmid||100);const c=loadConfig(),db=new HubDatabase(c);
const s=db.db.prepare('SELECT token FROM sessions WHERE expires_at > ? LIMIT 1').get(new Date().toISOString());if(!s)throw Error('No active HomeNet session');
const base='http://127.0.0.1:8787',hub='homenet_session='+s.token,origin=new URL(initial.origin || c.baseUrl).origin;
const endpoint=new URL(origin), node=encodeURIComponent(initial.node || 'pve'), username=initial.username || 'root@pam';
async function post(path,body,cookie,csrf){const r=await fetch(base+path,{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/x-www-form-urlencoded',...(csrf?{CSRFPreventionToken:csrf}:{})},body:new URLSearchParams(body),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Native POST '+path+' failed '+r.status);return (await r.json()).data;}
try{
 const auth=await post('/native/pve/api2/json/access/ticket',{username,password:initial.ticket},hub);
 const cookie=hub+'; PVEAuthCookie='+encodeURIComponent(auth.ticket);
 const nodes=await fetch(base+'/native/pve/api2/json/nodes',{headers:{Cookie:cookie},signal:AbortSignal.timeout(10000)});if(!nodes.ok)throw Error('Native authenticated nodes rejected');
 const vnc=await post('/native/pve/api2/json/nodes/'+node+'/qemu/'+vmid+'/vncproxy',{websocket:'1'},cookie,auth.CSRFPreventionToken);
 const frame=await readRfbFrame({host:endpoint.hostname,port:Number(endpoint.port || (endpoint.protocol === 'https:' ? 443 : 80)),secure:endpoint.protocol === 'https:',servername:endpoint.hostname,path:'/native/pve/api2/json/nodes/'+node+'/qemu/'+vmid+'/vncwebsocket?port='+vnc.port+'&vncticket='+encodeURIComponent(vnc.ticket),cookie,origin,password:vnc.ticket});
 console.log(JSON.stringify({nativeTicketLogin:true,publicTlsWebsocket:true,authenticatedNodes:nodes.status,websocketAndRfbAuthenticated:true,width:frame.width,height:frame.height,frameBytes:frame.frameBytes}));
}finally{db.close();}
