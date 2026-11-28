import { finishSocket } from './socket-close.mjs';
import http from 'node:http';
import https from 'node:https';
import {sendError,verifyCsrfOrigin} from './http-utils.mjs';

export function nativeTarget(pathname,config){
 const m=pathname.match(/^\/native\/(pve|openlucky)(\/.*)?$/);if(!m)return null;
 const raw=m[1]==='pve'?config.pve.url:config.openlucky.url;
 if(!raw)return null;
 const target=new URL(raw);if(!['http:','https:'].includes(target.protocol)||target.username||target.password)throw Error('Invalid native upstream');
 return {service:m[1],prefix:'/native/'+m[1]+'/',target,path:m[2]||'/',tlsInsecure:m[1]==='pve'&&config.pve.tlsInsecure};
}
export function rewriteNative(text,service,prefix){
 // Original native applications keep their own authentication, isolated cookie paths.
 if(service==='openlucky'){
  const alias=text.match(/\bB as (\w+)}from["']\.\/react-/)?.[1];
  if(alias)text=text.replace(new RegExp('(\\.jsx\\('+alias+',\\{)children:'),'$1basename:'+JSON.stringify(prefix.slice(0,-1))+',children:');
 }
 return text.replace(/((?:src|href|action)=["'])\/(?!\/|native\/)/g,'$1'+prefix)
 .replace(/url\((["']?)\/(?!\/|native\/)/g,'url($1'+prefix);
}
function bridge(prefix,origin){return `(()=>{const base=${JSON.stringify(prefix)},up=${JSON.stringify(origin)};function map(v){if(typeof v!=='string')return v;try{const u=new URL(v,location.href);if(u.host!==location.host&&u.host!==new URL(up).host)return v;if(u.pathname.startsWith(base))return u.href;return (u.protocol==='ws:'||u.protocol==='wss:'?(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host:location.origin)+base+u.pathname.replace(/^\\//,'')+u.search+u.hash;}catch{return v;}}const cd=Object.getOwnPropertyDescriptor(Document.prototype,'cookie');if(cd?.get&&cd?.set)Object.defineProperty(document,'cookie',{get(){return cd.get.call(document);},set(v){if(!/^homenet_/i.test(String(v)))cd.set.call(document,String(v).replace(/;\\s*path=[^;]*/ig,'')+'; Path='+base);}});const f=window.fetch;window.fetch=(v,o)=>f(v instanceof Request?new Request(map(v.url),v):map(v),o);const x=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...args){return x.call(this,m,map(u),...args);};for(const k of ['WebSocket','EventSource']){const C=window[k];if(C)window[k]=new Proxy(C,{construct:(t,args)=>Reflect.construct(t,[map(args[0]),...args.slice(1)])});}const o=window.open;window.open=function(u,...a){return o.call(this,map(u),...a);};})();`;}
function upstreamHeaders(req,n){
 const h={host:n.target.host,'accept-encoding':'identity'};
 for(const k of ['accept','content-type','content-length','user-agent','range','if-none-match','if-modified-since','csrfpreventiontoken','x-openlucky','sec-websocket-key','sec-websocket-version','sec-websocket-protocol','upgrade','connection'])if(req.headers[k])h[k]=req.headers[k];
 if(req.headers.cookie)h.cookie=req.headers.cookie.split(';').filter(c=>!/^\s*homenet_/i.test(c)).join(';');
 if(req.headers.origin)h.origin=n.target.origin;
 if(req.headers.referer)h.referer=n.target.origin+'/';
 return h;
}
function cookiePath(cookie,prefix){return cookie.replace(/;\s*domain=[^;]*/ig,'').replace(/;\s*path=[^;]*/ig,'')+'; Path='+prefix;}
export function handleNative(req,res,{config,user,url}){
 if(!url.pathname.startsWith('/native/'))return false;
 if(!user){sendError(res,401,'请先登录 HomeNet Hub');return true;}
 const n=nativeTarget(url.pathname,config);if(!n){sendError(res,404,'原生后台未配置');return true;}
 if(!url.pathname.endsWith('/') && url.pathname==='/native/'+n.service){res.writeHead(302,{Location:n.prefix});res.end();return true;}
 if(n.path==='/bridge.js'){res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store'});res.end(bridge(n.prefix,n.target.origin));return true;}
 const transport=n.target.protocol==='https:'?https:http;
 const up=transport.request({protocol:n.target.protocol,hostname:n.target.hostname,port:n.target.port,path:n.path+url.search,method:req.method,headers:upstreamHeaders(req,n),rejectUnauthorized:!n.tlsInsecure},r=>{
  r.on('error',()=>res.destroy());
  const headers={...r.headers};delete headers['transfer-encoding'];delete headers.connection;
  if(headers['set-cookie'])headers['set-cookie']=headers['set-cookie'].map(c=>cookiePath(c,n.prefix));
  if(headers.location){try{const loc=new URL(headers.location,n.target);if(loc.origin===n.target.origin)headers.location=n.prefix+loc.pathname.replace(/^\//,'')+loc.search+loc.hash;}catch{delete headers.location;}}
  const type=String(headers['content-type']||'');const rewrite=/(?:html|javascript|css)/.test(type);
  // Native PVE uses inline ExtJS bootstrapping; scope its required policy to native pages only.
  headers['content-security-policy']="default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'; object-src 'none'";
  headers['cache-control']='no-store';headers['x-content-type-options']='nosniff';
  if(!rewrite){res.writeHead(r.statusCode,headers);r.pipe(res);return;}
  const chunks=[];let size=0;
  r.on('data',d=>{size+=d.length;if(size>16*1024*1024){r.destroy();res.destroy();}else chunks.push(d);});
  r.on('end',()=>{let text=rewriteNative(Buffer.concat(chunks).toString('utf8'),n.service,n.prefix);
   if(type.includes('html'))text=text.replace(/<head([^>]*)>/i,`<head$1><base href="${n.prefix}"><script src="${n.prefix}bridge.js"></script>`);
   delete headers['content-length'];delete headers['content-encoding'];delete headers.etag;
   res.writeHead(r.statusCode,headers);res.end(text);
  });
 });
 up.setTimeout(30000,()=>up.destroy());up.on('error',()=>{if(!res.headersSent)sendError(res,502,'原生后台连接失败');else res.destroy();});req.pipe(up);return true;
}
export function upgradeNative(req,socket,head,{config,auth,db}){
 if(!String(req.url).startsWith('/native/'))return false;
 const reject=()=>{socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');};
 const origin=verifyCsrfOrigin({headers:req.headers,socket:req.socket,method:'POST'},config,db.getSettings());
 if(!origin.ok||!auth.authenticateRequest(req)){reject();return true;}
 const url=new URL(req.url,'http://localhost');const n=nativeTarget(url.pathname,config);if(!n){reject();return true;}
 const transport=n.target.protocol==='https:'?https:http;
 const up=transport.request({protocol:n.target.protocol,hostname:n.target.hostname,port:n.target.port,path:n.path+url.search,headers:upstreamHeaders(req,n),rejectUnauthorized:!n.tlsInsecure});
 up.on('upgrade',(response,remote,uphead)=>{
  up.setTimeout(0);remote.setTimeout(0);
  socket.write('HTTP/1.1 101 Switching Protocols\r\n'+Object.entries(response.headers).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n');
  if(uphead.length)socket.write(uphead);if(head.length)remote.write(head);socket.pipe(remote).pipe(socket);
  remote.on('error',()=>socket.destroy());socket.on('error',()=>remote.destroy());socket.on('close',hadError=>{if(hadError)remote.destroy();else finishSocket(remote);});remote.on('close',hadError=>{if(hadError)socket.destroy();else finishSocket(socket);});
 });
 up.on('response',r=>{socket.end('HTTP/1.1 '+r.statusCode+' Rejected\r\nConnection: close\r\n\r\n');r.resume();});
 up.on('error',()=>socket.destroy());up.setTimeout(15000,()=>up.destroy());up.end();return true;
}
