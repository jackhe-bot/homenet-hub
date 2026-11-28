import test from 'node:test';
import assert from 'node:assert/strict';
import { VncAuthHandshake } from '../server/vnc-auth.mjs';
import { encryptVncChallenge } from '../public/js/vnc-client.js';
import http from 'node:http';
import crypto from 'node:crypto';
import { VncProxyManager } from '../server/vnc-proxy.mjs';
import { decodeWs, wsFrame, readRfbFrame } from './rfb-test-client.mjs';

const ticket = 'PVEVNC:test-ticket-not-a-real-secret';
const challenge = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

for (const minor of [3, 7, 8]) {
  test(`RFB 3.${minor}: replace empty client password with server ticket across byte boundaries`, () => {
    const sent = [];
    const auth = new VncAuthHandshake(ticket, data => sent.push(Buffer.from(data)));
    const version = Buffer.from(`RFB 003.00${minor}\n`);
    for (const byte of version) auth.server(Buffer.from([byte]));
    for (const byte of version) auth.client(Buffer.from([byte]));
    if (minor >= 7) {
      auth.server(Buffer.from([1]));
      auth.server(Buffer.from([2]));
      auth.client(Buffer.from([2]));
    } else {
      auth.server(Buffer.from([0, 0, 0, 2]));
    }
    for (const byte of challenge) auth.server(Buffer.from([byte]));
    const wrongResponse = encryptVncChallenge(challenge, '');
    auth.client(wrongResponse.subarray(0, 7));
    assert.equal(auth.done, false);
    auth.client(Buffer.concat([wrongResponse.subarray(7), Buffer.from([1])]));
    assert.equal(auth.done, true);
    const output = Buffer.concat(sent);
    const prefix = minor >= 7 ? 13 : 12;
    assert.deepEqual(output.subarray(prefix, prefix + 16), Buffer.from(encryptVncChallenge(challenge, ticket)));
    assert.deepEqual(output.subarray(prefix + 16), Buffer.from([1]));
    assert.ok(!output.includes(Buffer.from(ticket)));
  });
}

test('RFB None authentication remains unchanged', () => {
  const sent = [];
  const auth = new VncAuthHandshake(ticket, data => sent.push(Buffer.from(data)));
  auth.server(Buffer.from('RFB 003.008\n'));
  auth.client(Buffer.from('RFB 003.008\n'));
  auth.server(Buffer.from([1, 1]));
  auth.client(Buffer.from([1]));
  assert.equal(auth.done, true);
  assert.equal(Buffer.concat(sent).toString('hex'), Buffer.concat([Buffer.from('RFB 003.008\n'), Buffer.from([1])]).toString('hex'));
});

test('reject unsupported or unoffered security types', () => {
  const auth = new VncAuthHandshake(ticket, () => {});
  auth.server(Buffer.from('RFB 003.008\n'));
  auth.client(Buffer.from('RFB 003.008\n'));
  auth.server(Buffer.from([1, 2]));
  assert.throws(() => auth.client(Buffer.from([1])), /security/i);
});

test('actual WebSocket proxy completes challenge authentication and delivers framebuffer', async () => {
  const sockets = new Set();
  const upstream = http.createServer();
  upstream.on('upgrade', (req, sock) => {
    sockets.add(sock); sock.on('close', () => sockets.delete(sock));
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sock.write(wsFrame(Buffer.from('RFB 003.008\n')));
    let wire = Buffer.alloc(0), input = Buffer.alloc(0), stage = 0;
    sock.on('data', chunk => {
      wire = Buffer.concat([wire, chunk]);
      const parsed = decodeWs(wire); wire = parsed.rest;
      for (const frame of parsed.frames) if ([0, 2].includes(frame.opcode)) input = Buffer.concat([input, frame.payload]);
      while (true) {
        const need = [12, 1, 16, 1, 38][stage];
        if (!need || input.length < need) break;
        const data = input.subarray(0, need); input = input.subarray(need);
        if (stage === 0) sock.write(wsFrame([1, 2]));
        if (stage === 1) {
          // Split challenge across WebSocket messages and TCP writes.
          const first = wsFrame(challenge.subarray(0, 5));
          sock.write(first.subarray(0, 1)); sock.write(first.subarray(1));
          sock.write(wsFrame(challenge.subarray(5)));
        }
        if (stage === 2) {
          const valid = data.equals(Buffer.from(encryptVncChallenge(challenge, ticket)));
          sock.write(wsFrame(valid ? [0,0,0,0] : [0,0,0,1]));
          if (!valid) return sock.end();
        }
        if (stage === 3) {
          const init = Buffer.alloc(24); init.writeUInt16BE(2,0); init.writeUInt16BE(2,2);
          sock.write(wsFrame(init));
        }
        if (stage === 4) {
          const rect = Buffer.alloc(12); rect.writeUInt16BE(2,4); rect.writeUInt16BE(2,6);
          sock.write(wsFrame(Buffer.concat([Buffer.from([0,0,0,1]),rect,Buffer.alloc(16,127)])));
        }
        stage++;
      }
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const manager = new VncProxyManager({});
  const proxy = http.createServer();
  const config = { trustedProxy: { ips: [] } };
  proxy.on('upgrade', (req, socket, head) => manager.handleUpgrade(req, socket, head, {
    config,
    db: { getSession: key => key === 'test-session' ? {} : null },
    pve: { getHostWithSecret: () => ({ url: `http://127.0.0.1:${upstream.address().port}`, apiToken: 'test-token' }) },
  }));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const port = proxy.address().port;
  config.baseUrl = `http://127.0.0.1:${port}`;
  const session = manager.issueSession({adminSessionToken:'test-session',node:'pve',type:'qemu',vmid:100,port:5900,vncTicket:ticket});
  try {
    const result = await readRfbFrame({port,path:session.wsPath,cookie:'homenet_session=test-session',origin:config.baseUrl});
    assert.deepEqual(result, {securityResult:0,width:2,height:2,frameBytes:16});
  } finally {
    manager.stop(); for (const s of sockets) s.destroy();
    await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>upstream.close(r))]);
  }
});
