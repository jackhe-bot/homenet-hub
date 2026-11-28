import tls from 'node:tls';
import net from 'node:net';
import crypto from 'node:crypto';
import { encryptVncChallenge } from '../public/js/vnc-client.js';

export function wsFrame(payload, masked = false, opcode = 2, fin = true) {
  payload = Buffer.from(payload);
  const header = Buffer.alloc(payload.length < 126 ? 2 : payload.length < 65536 ? 4 : 10);
  header[0] = (fin ? 128 : 0) | opcode;
  header[1] = (masked ? 128 : 0) | (payload.length < 126 ? payload.length : payload.length < 65536 ? 126 : 127);
  if (header.length === 4) header.writeUInt16BE(payload.length, 2);
  if (header.length === 10) header.writeBigUInt64BE(BigInt(payload.length), 2);
  if (!masked) return Buffer.concat([header, payload]);
  const mask = crypto.randomBytes(4);
  return Buffer.concat([header, mask, Buffer.from(payload.map((b, i) => b ^ mask[i % 4]))]);
}

export function decodeWs(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const start = offset, opcode = buffer[offset] & 15, masked = buffer[offset + 1] & 128;
    let length = buffer[offset + 1] & 127, header = 2;
    if (length === 126) { if (offset + 4 > buffer.length) break; length = buffer.readUInt16BE(offset + 2); header = 4; }
    if (length === 127) { if (offset + 10 > buffer.length) break; length = Number(buffer.readBigUInt64BE(offset + 2)); header = 10; }
    if (offset + header + (masked ? 4 : 0) + length > buffer.length) break;
    const mask = buffer.subarray(offset + header, offset + header + 4);
    offset += header + (masked ? 4 : 0);
    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    offset += length;
    frames.push({ opcode, payload, wire: buffer.subarray(start, offset) });
  }
  return { frames, rest: buffer.subarray(offset) };
}

/** Complete RFB authentication, ServerInit and first raw framebuffer, not just 101. */
export async function readRfbFrame({ host = '127.0.0.1', port, path, cookie, origin, password = '', secure = false, servername = host }) {
  const socket = secure ? tls.connect({host,port,servername}) : net.connect({ host, port });
  let wire = Buffer.alloc(0), bytes = Buffer.alloc(0), upgraded = false, wake, failure;
  const notify = () => { if (wake) { const fn = wake; wake = null; fn(); } };
  const timer = setTimeout(() => { failure = new Error('RFB handshake/frame timeout'); socket.destroy(); notify(); }, 12000);
  socket.on('error', e => { failure = e; notify(); });
  socket.on('close', () => { failure ||= new Error('RFB connection closed'); notify(); });
  socket.on('data', chunk => {
    wire = Buffer.concat([wire, chunk]);
    if (!upgraded) {
      const end = wire.indexOf('\r\n\r\n');
      if (end < 0) return;
      if (!/^HTTP\/1.1 101/.test(wire.toString('ascii', 0, end))) { failure = new Error('WS upgrade rejected'); notify(); return; }
      upgraded = true; wire = wire.subarray(end + 4);
    }
    const parsed = decodeWs(wire); wire = parsed.rest;
    for (const frame of parsed.frames) {
      if ([0, 2].includes(frame.opcode)) bytes = Buffer.concat([bytes, frame.payload]);
      if (frame.opcode === 9) socket.write(wsFrame(frame.payload, true, 10));
    }
    notify();
  });
  const read = async length => {
    while (bytes.length < length) { if (failure) throw failure; await new Promise(resolve => { wake = resolve; }); }
    const value = bytes.subarray(0, length); bytes = bytes.subarray(length); return value;
  };
  const send = b => socket.write(wsFrame(b, true));
  try {
    socket.write(`GET ${path} HTTP/1.1\r\nHost: ${servername}:${port}\r\nOrigin: ${origin}\r\nCookie: ${cookie}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n\r\n`);
    const version = await read(12); send(version);
    const count = (await read(1))[0], types = await read(count);
    if (!types.includes(2)) throw new Error('Test requires VNC challenge authentication');
    send([2]);
    send(encryptVncChallenge(await read(16), password));
    const securityResult = (await read(4)).readUInt32BE();
    if (securityResult) throw new Error('RFB Authentication failed');
    send([1]);
    const init = await read(24), width = init.readUInt16BE(), height = init.readUInt16BE(2);
    await read(init.readUInt32BE(20));
    // 32-bit little endian truecolor, followed by Raw-only SetEncodings.
    send([0,0,0,0,32,24,0,1,0,255,0,255,0,255,0,8,16,0,0,0]);
    send([2,0,0,1,0,0,0,0]);
    const request = Buffer.alloc(10); request[0] = 3; request.writeUInt16BE(width,6); request.writeUInt16BE(height,8); send(request);
    const update = await read(4);
    if (update[0] !== 0 || !update.readUInt16BE(2)) throw new Error('Missing framebuffer update');
    const rect = await read(12), w = rect.readUInt16BE(4), h = rect.readUInt16BE(6);
    if (rect.readInt32BE(8) !== 0 || w * h > 16000000) throw new Error('Unexpected framebuffer encoding/size');
    const pixels = await read(w * h * 4);
    return { securityResult, width, height, frameBytes: pixels.length };
  } finally {
    clearTimeout(timer);
    if (!socket.destroyed) {
      // RFC6455 normal closure, then drain FIN; do not manufacture a TCP reset.
      socket.end(wsFrame(Buffer.from([3, 232]), true, 8));
      const cleanup = setTimeout(() => socket.destroy(), 2000); cleanup.unref();
      socket.once('close', () => clearTimeout(cleanup));
    }
  }
}
