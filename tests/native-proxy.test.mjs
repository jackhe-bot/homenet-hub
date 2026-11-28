import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {handleNative,nativeTarget,rewriteNative} from '../server/native-proxy.mjs';
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r('http://127.0.0.1:'+s.address().port)));
const close=s=>new Promise(r=>s.close(r));
test('native proxy gates requests, scopes cookies, rewrites assets and never forwards Hub credentials',async()=>{
 let seen;
 const upstream=http.createServer((req,res)=>{seen=req.headers;if(req.url==='/jump'){res.writeHead(302,{location:'/login','set-cookie':'native=ok; Path=/; HttpOnly'});res.end();return;}res.writeHead(200,{'content-type':'text/html'});res.end('<html><head></head><body><script src="/assets/a.js"></script></body></html>');});
 const upstreamUrl=await listen(upstream);const config={pve:{url:upstreamUrl},openlucky:{url:upstreamUrl}};
 const server=http.createServer((req,res)=>{handleNative(req,res,{config,url:new URL(req.url,'http://localhost'),user:req.headers['x-test-auth']?{username:'test'}:null});});const base=await listen(server);
 try{
  assert.equal((await fetch(base+'/native/pve/')).status,401);
  const html=await (await fetch(base+'/native/pve/',{headers:{'x-test-auth':'1',cookie:'homenet_session=PRIVATE; PVEAuthCookie=native','x-admin-token':'PRIVATE'}})).text();
  assert.match(html,/\/native\/pve\/assets\/a.js/);assert.match(html,/bridge.js/);assert.equal(seen.cookie,'PVEAuthCookie=native');assert.equal(seen['x-admin-token'],undefined);
  const r=await fetch(base+'/native/openlucky/jump',{headers:{'x-test-auth':'1'},redirect:'manual'});assert.equal(r.headers.get('location'),'/native/openlucky/login');assert.match(r.headers.get('set-cookie'),/Path=\/native\/openlucky\//);
  assert.equal(nativeTarget('/native/unknown/',config),null);
  assert.match(rewriteNative('import{B as M1}from"./react-hash.js";x.jsx(M1,{children:y})','openlucky','/native/openlucky/'),/basename:"\/native\/openlucky"/);
 }finally{await close(server);await close(upstream);}
});

import net from 'node:net';import crypto from 'node:crypto';import {upgradeNative} from '../server/native-proxy.mjs';
test('native WebSocket upgrade remains authenticated and tunnels through fixed upstream',async()=>{
 const sockets=new Set();
 const upstream=http.createServer();upstream.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});upstream.on('upgrade',(req,socket,head)=>{const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');socket.on('data',d=>socket.write(d));if(head.length)socket.write(head);});
 const up=await listen(upstream);const config={pve:{url:up},openlucky:{url:up}};
 const server=http.createServer();server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});server.on('upgrade',(req,socket,head)=>upgradeNative(req,socket,head,{config,auth:{authenticateRequest:r=>r.headers.cookie==='homenet_session=test'?{}:null},db:{getSettings:()=>({})}}));const base=await listen(server);const port=new URL(base).port;
 async function connect(cookie){return await new Promise((resolve,reject)=>{const sock=net.connect(port,'127.0.0.1');let data='',sent=false;const timer=setTimeout(()=>{sock.destroy();reject(Error('WebSocket timeout'));},3000);sock.on('connect',()=>sock.write(`GET /native/pve/api2/json/ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${base}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: ${cookie}\r\n\r\n`));sock.on('data',d=>{data+=d;if(data.includes('403 Forbidden')||data.includes('ECHO_TEST')){clearTimeout(timer);sock.destroy();resolve(data);}else if(data.includes('101 Switching Protocols')&&!sent){sent=true;sock.write('ECHO_TEST');}});sock.on('error',reject);});}
 try{assert.match(await connect('none'),/403 Forbidden/);assert.match(await connect('homenet_session=test'),/ECHO_TEST/);}finally{for(const socket of sockets)socket.destroy();await close(server);await close(upstream);}
});
import vm from 'node:vm';
test('native bridge rewrites API and WebSocket URLs while preserving external hosts',async()=>{
 const upstream=http.createServer();const up=await listen(upstream);const config={pve:{url:up},openlucky:{url:up}};
 const server=http.createServer((req,res)=>handleNative(req,res,{config,user:{},url:new URL(req.url,'http://localhost')}));const base=await listen(server);
 try{
 const source=await(await fetch(base+'/native/pve/bridge.js')).text();let captured;
 const window={fetch:u=>{captured=u;},WebSocket:class{constructor(u){this.url=u;}},open:u=>u};
 const XHR=class{open(){}};const context={window,location:{href:'https://hub.example/native/pve/',origin:'https://hub.example',host:'hub.example',protocol:'https:'},URL,Request,XMLHttpRequest:XHR,Document:class{},document:{}};
 vm.runInNewContext(source,context);window.fetch('/api2/json/nodes');assert.equal(captured,'https://hub.example/native/pve/api2/json/nodes');assert.equal(new window.WebSocket('wss://hub.example/api2/ws').url,'wss://hub.example/native/pve/api2/ws');assert.equal(window.open('https://other.example/'),'https://other.example/');
 }finally{await close(server);await close(upstream);}
});
