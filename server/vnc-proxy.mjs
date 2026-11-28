import crypto from 'node:crypto';
import { finishSocket } from './socket-close.mjs';
import net from 'node:net';
import tls from 'node:tls';
import { VncAuthHandshake } from './vnc-auth.mjs';
import { SESSION_COOKIE_NAME, safeEqualString } from './auth.mjs';
import { isTrustedProxyIp, normalizeIp, parseCookies } from './http-utils.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EPHEMERAL_TTL_MS = 30 * 1000;
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const UPSTREAM_HANDSHAKE_TIMEOUT_MS = 8000;
const SAFE_HOST_RE = /^[a-z0-9.\-:\[\]]+$/i;
const VNC_WS_PATH_RE = /^\/api\/pve\/vnc-ws\/([A-Za-z0-9_-]{16,128})$/;
const TERM_WS_PATH_RE = /^\/api\/pve\/term-ws\/([A-Za-z0-9_-]{16,128})$/;

function computeWsAccept(secKey) {
  return crypto
    .createHash('sha1')
    .update(`${String(secKey).trim()}${WS_GUID}`)
    .digest('base64');
}

function sanitizeHostHeader(rawHost) {
  const first = String(rawHost || '').split(',')[0].trim();
  if (!first || first.length > 255 || !SAFE_HOST_RE.test(first)) return '';
  return first;
}

function extractOriginStrict(raw) {
  const str = String(raw || '').trim();
  if (!str || str.toLowerCase() === 'null') return '';
  try {
    const u = new URL(str);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin.toLowerCase();
  } catch {
    return '';
  }
}

function rejectUpgrade(socket, statusCode, statusText, message = '') {
  try {
    if (!socket.destroyed && socket.writable) {
      const body = String(message || statusText);
      const payload = [
        `HTTP/1.1 ${statusCode} ${statusText}`,
        'Connection: close',
        'Content-Type: text/plain; charset=utf-8',
        `Content-Length: ${Buffer.byteLength(body)}`,
        '',
        body,
      ].join('\r\n');
      socket.end(payload);
    }
  } catch {
    // ignore socket write error
  } finally {
    setImmediate(() => {
      if (!socket.destroyed) socket.destroy();
    });
  }
}

function buildWsBinaryFrame(payloadBuf) {
  const len = payloadBuf.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x82, len]), payloadBuf]);
  }
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x82;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payloadBuf]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x82;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payloadBuf]);
}

function buildWsControlFrame(opcode, payloadBuf = Buffer.alloc(0)) {
  const len = Math.min(payloadBuf.length, 125);
  return Buffer.concat([Buffer.from([0x80 | (opcode & 0x0f), len]), payloadBuf.subarray(0, len)]);
}

function buildWsClientMaskedFrame(payloadBuf, opcode = 0x02) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    mask.copy(header, 10);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payloadBuf[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, masked]);
}

/**
 * Minimal RFC 6455 frame parser for Demo interactive terminal & upstream OK-ack detection.
 * Returns { frames: [{ fin, opcode, payload }], rest: Buffer }
 */
function parseWsFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buf.length) break;
      payloadLen = buf.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buf.length) break;
      payloadLen = Number(buf.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskOffset = offset + headerLen;
    const dataOffset = maskOffset + (masked ? 4 : 0);
    if (dataOffset + payloadLen > buf.length) break;

    let payload;
    if (masked) {
      const mask = buf.subarray(maskOffset, maskOffset + 4);
      payload = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buf[dataOffset + i] ^ mask[i & 3];
      }
    } else {
      payload = buf.subarray(dataOffset, dataOffset + payloadLen);
    }

    frames.push({ fin, opcode, payload, totalLen: dataOffset + payloadLen - offset });
    offset = dataOffset + payloadLen;
  }
  return { frames, rest: buf.subarray(offset) };
}

function attachDemoTerminalSession(socket, entry, idleTimeoutMs) {
  const nodeName = entry.node || 'pve-demo';
  const targetLabel = entry.type === 'lxc' && entry.vmid ? `lxc-${entry.vmid}@${nodeName}` : `root@${nodeName}`;
  const prompt = `${targetLabel}:~# `;
  const sendText = (str) => {
    if (!socket.destroyed && socket.writable) {
      socket.write(buildWsBinaryFrame(Buffer.from(str, 'utf8')));
    }
  };

  sendText(`Welcome to PVE Demo Terminal (${nodeName}) — read-only interactive simulation\r\n${prompt}`);

  let rxBuf = Buffer.alloc(0);
  let lineBuf = '';

  const runCommand = (rawCmd) => {
    const cmd = rawCmd.trim();
    if (!cmd) {
      sendText(`\r\n${prompt}`);
      return;
    }
    if (cmd === 'clear') {
      sendText(`\x1b[2J\x1b[H${prompt}`);
      return;
    }
    let output = '';
    if (cmd === 'help') {
      output =
        'Available demo commands: help, uname -a, uptime, free -h, ls, clear\r\n' +
        '(Demo mode simulates a read-only Proxmox VE shell; no host commands are executed.)';
    } else if (cmd === 'uname -a' || cmd === 'uname') {
      output = `Linux ${nodeName} 6.8.12-4-pve #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux`;
    } else if (cmd === 'uptime') {
      output = ' 12:00:00 up 16 days, 12:51,  1 user,  load average: 0.68, 0.74, 0.62';
    } else if (cmd === 'free -h' || cmd === 'free') {
      output =
        '               total        used        free      shared  buff/cache   available\r\n' +
        'Mem:            32Gi        20Gi       4.2Gi       256Mi       7.8Gi        11Gi\r\n' +
        'Swap:          8.0Gi          0B       8.0Gi';
    } else if (cmd === 'ls' || cmd.startsWith('ls ')) {
      output = 'README.txt  backups  scripts';
    } else {
      output = `bash: ${cmd.split(/\s+/)[0]}: command not found (demo simulation — try 'help')`;
    }
    sendText(`\r\n${output}\r\n${prompt}`);
  };

  const handleTermPayload = (text) => {
    // Parse PVE termproxy frames:
    //   0:<len>:<data>  -> stdin
    //   1:<cols>:<rows>: -> resize
    //   2               -> keepalive ping
    if (text === '2') return;
    if (text.startsWith('1:')) return;

    let stdinData = '';
    if (text.startsWith('0:')) {
      const secondColon = text.indexOf(':', 2);
      if (secondColon > 2) {
        stdinData = text.slice(secondColon + 1);
      }
    } else {
      // Fallback: raw text input
      stdinData = text;
    }

    for (const ch of stdinData) {
      if (ch === '\r' || ch === '\n') {
        const current = lineBuf;
        lineBuf = '';
        runCommand(current);
      } else if (ch === '\x7f' || ch === '\b') {
        if (lineBuf.length > 0) {
          lineBuf = lineBuf.slice(0, -1);
          sendText('\b \b');
        }
      } else if (ch === '\x03') {
        lineBuf = '';
        sendText(`^C\r\n${prompt}`);
      } else if (ch >= ' ') {
        lineBuf += ch;
        sendText(ch);
      }
    }
  };

  socket.setTimeout(idleTimeoutMs, () => socket.destroy());
  socket.on('error', () => {
    if (!socket.destroyed) socket.destroy();
  });
  socket.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    if (rxBuf.length > 65536) {
      rxBuf = Buffer.alloc(0);
      return;
    }
    const { frames, rest } = parseWsFrames(rxBuf);
    rxBuf = Buffer.from(rest);
    for (const f of frames) {
      if (f.opcode === 0x08) {
        socket.end(buildWsControlFrame(0x08));
        return;
      }
      if (f.opcode === 0x09) {
        socket.write(buildWsControlFrame(0x0a, f.payload));
        continue;
      }
      if (f.opcode === 0x01 || f.opcode === 0x02) {
        handleTermPayload(f.payload.toString('utf8'));
      }
    }
  });
}

function negotiateSubprotocol(rawHeader) {
  if (!rawHeader) return '';
  const list = String(rawHeader)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.includes('binary')) return 'binary';
  return '';
}

export class VncProxyManager {
  constructor(config) {
    this.config = config;
    this._sessions = new Map();
    this._activeSockets = new Set();
  }

  _pruneExpired(now = Date.now()) {
    for (const [token, entry] of this._sessions.entries()) {
      if (entry.expiresAt <= now) {
        this._sessions.delete(token);
      }
    }
  }

  issueSession({
    kind = 'vnc',
    adminSessionToken,
    username,
    hostId = 'demo',
    node,
    type,
    vmid = null,
    port,
    vncTicket,
    termUser = '',
    isDemo = false,
  }) {
    this._pruneExpired();
    const sessionKind = kind === 'term' ? 'term' : 'vnc';
    if (!adminSessionToken || typeof adminSessionToken !== 'string') {
      const err = new Error(
        sessionKind === 'term'
          ? 'Active admin session cookie is required for terminal console'
          : 'Active admin session cookie is required for VNC console'
      );
      err.statusCode = 403;
      throw err;
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + EPHEMERAL_TTL_MS;
    this._sessions.set(token, {
      token,
      kind: sessionKind,
      adminSessionToken,
      username: String(username || ''),
      hostId: String(hostId || 'demo'),
      node: String(node || ''),
      type: String(type || ''),
      vmid: vmid !== null && vmid !== undefined ? Number(vmid) : null,
      port: Number(port || 0),
      vncTicket: String(vncTicket || ''),
      termUser: String(termUser || ''),
      isDemo: Boolean(isDemo),
      expiresAt,
    });

    return {
      token,
      wsPath: sessionKind === 'term' ? `/api/pve/term-ws/${token}` : `/api/pve/vnc-ws/${token}`,
      expiresInSec: Math.round(EPHEMERAL_TTL_MS / 1000),
    };
  }

  _verifySameOriginStrict(req, config, settings = {}) {
    const sourceOrigin = extractOriginStrict(req.headers.origin);
    if (!sourceOrigin) {
      return { ok: false, reason: 'Missing or invalid WebSocket Origin header' };
    }

    const allowedOrigins = new Set();
    const reqHost = sanitizeHostHeader(req.headers.host);
    if (reqHost) {
      allowedOrigins.add(`http://${reqHost}`.toLowerCase());
      allowedOrigins.add(`https://${reqHost}`.toLowerCase());
    }

    const directIp = normalizeIp(req.socket?.remoteAddress || '');
    if (isTrustedProxyIp(directIp, config.trustedProxy?.ips || [])) {
      const fwdHost = sanitizeHostHeader(req.headers['x-forwarded-host']);
      if (fwdHost) {
        allowedOrigins.add(`http://${fwdHost}`.toLowerCase());
        allowedOrigins.add(`https://${fwdHost}`.toLowerCase());
      }
    }

    for (const configured of [config.baseUrl, settings?.baseUrl]) {
      const norm = extractOriginStrict(configured);
      if (norm) allowedOrigins.add(norm);
    }

    if (!allowedOrigins.has(sourceOrigin)) {
      return { ok: false, reason: `Cross-origin WebSocket blocked (${sourceOrigin})` };
    }
    return { ok: true };
  }

  handleUpgrade(req, socket, head, { auth, pve, config, db }) {
    this._pruneExpired();

    const rawUrl = String(req.url || '');
    if (
      rawUrl.includes('\0') ||
      rawUrl.includes('\\') ||
      /%00|%5c|%2e%2e/i.test(rawUrl)
    ) {
      return rejectUpgrade(socket, 403, 'Forbidden', 'Forbidden WebSocket path');
    }

    const qIdx = rawUrl.indexOf('?');
    const pathname = (qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx)).replace(/\/{2,}/g, '/');
    const vncMatch = pathname.match(VNC_WS_PATH_RE);
    const termMatch = !vncMatch ? pathname.match(TERM_WS_PATH_RE) : null;
    if (!vncMatch && !termMatch) {
      return rejectUpgrade(socket, 404, 'Not Found', 'Unknown WebSocket endpoint');
    }
    const expectedKind = termMatch ? 'term' : 'vnc';
    const ephemeralToken = termMatch ? termMatch[1] : vncMatch[1];

    // 1. Strict CSWSH Origin check (must be present & same-origin with Host)
    const originCheck = this._verifySameOriginStrict(
      req,
      config,
      db && typeof db.getSettings === 'function' ? db.getSettings() : {}
    );
    if (!originCheck.ok) {
      return rejectUpgrade(socket, 403, 'Forbidden', originCheck.reason);
    }

    // 2. Strict homenet_session cookie check
    const cookies = parseCookies(req.headers.cookie);
    const cookieSessionToken = cookies[SESSION_COOKIE_NAME];
    if (!cookieSessionToken) {
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Missing session cookie');
    }
    const activeSession = db && typeof db.getSession === 'function'
      ? db.getSession(cookieSessionToken)
      : null;
    if (!activeSession) {
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Invalid or expired session');
    }

    // 3. Single-use ephemeral token lookup + constant-time admin session & kind binding check
    const entry = this._sessions.get(ephemeralToken);
    if (!entry || entry.expiresAt <= Date.now()) {
      this._sessions.delete(ephemeralToken);
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Invalid or expired console token');
    }
    if (entry.kind !== expectedKind) {
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Console token endpoint mismatch');
    }
    if (!safeEqualString(cookieSessionToken, entry.adminSessionToken)) {
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Console token session mismatch');
    }

    // Immediately consume single-use token (replay must fail with 401)
    this._sessions.delete(ephemeralToken);

    // 4. Validate client RFC 6455 headers
    const clientWsKey = String(req.headers['sec-websocket-key'] || '').trim();
    if (!clientWsKey) {
      return rejectUpgrade(socket, 400, 'Bad Request', 'Missing Sec-WebSocket-Key');
    }
    const clientAccept = computeWsAccept(clientWsKey);
    const requestedProto = negotiateSubprotocol(req.headers['sec-websocket-protocol']);

    // Track socket for graceful shutdown
    this._activeSockets.add(socket);
    socket.once('close', () => this._activeSockets.delete(socket));

    // 5a. Demo mode: respond 101 + VNC RFB greeting OR interactive Demo terminal shell
    if (entry.isDemo) {
      const respLines = [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${clientAccept}`,
      ];
      if (requestedProto) {
        respLines.push(`Sec-WebSocket-Protocol: ${requestedProto}`);
      }
      respLines.push('', '');
      socket.write(respLines.join('\r\n'));

      if (entry.kind === 'term') {
        attachDemoTerminalSession(socket, entry, IDLE_TIMEOUT_MS);
        if (head && head.length > 0) {
          socket.emit('data', head);
        }
        return;
      }

      socket.setTimeout(IDLE_TIMEOUT_MS, () => socket.destroy());
      socket.on('error', () => {
        if (!socket.destroyed) socket.destroy();
      });
      socket.write(buildWsBinaryFrame(Buffer.from('RFB 003.008\n', 'ascii')));
      return;
    }

    // 5b. Live mode: connect to upstream Proxmox VE vncwebsocket via native tls/net
    const host = pve && typeof pve.getHostWithSecret === 'function'
      ? pve.getHostWithSecret(entry.hostId)
      : null;
    if (!host || !host.url || !host.apiToken) {
      return rejectUpgrade(socket, 502, 'Bad Gateway', 'Target PVE host configuration unavailable');
    }

    let hostUrl;
    try {
      hostUrl = new URL(host.url);
    } catch {
      return rejectUpgrade(socket, 502, 'Bad Gateway', 'Invalid upstream PVE host URL');
    }

    const isHttps = hostUrl.protocol === 'https:';
    const upstreamPort = Number(hostUrl.port || (isHttps ? 443 : 80));
    let upstreamPath;
    if (entry.kind === 'term' && entry.type === 'node') {
      upstreamPath =
        `/api2/json/nodes/${encodeURIComponent(entry.node)}/vncwebsocket` +
        `?port=${encodeURIComponent(String(entry.port))}&vncticket=${encodeURIComponent(entry.vncTicket)}`;
    } else {
      upstreamPath =
        `/api2/json/nodes/${encodeURIComponent(entry.node)}/${encodeURIComponent(entry.type)}/${encodeURIComponent(String(entry.vmid))}/vncwebsocket` +
        `?port=${encodeURIComponent(String(entry.port))}&vncticket=${encodeURIComponent(entry.vncTicket)}`;
    }
    const upstreamKey = crypto.randomBytes(16).toString('base64');
    const expectedUpstreamAccept = computeWsAccept(upstreamKey);

    let handshakeDone = false;
    let headerBuf = Buffer.alloc(0);

    // Scoped TLS verification ONLY on this upstream PVE socket — NEVER mutate global NODE_TLS_REJECT_UNAUTHORIZED
    const upstreamSocket = isHttps
      ? tls.connect({
          host: hostUrl.hostname,
          port: upstreamPort,
          servername: net.isIP(hostUrl.hostname) ? undefined : hostUrl.hostname,
          rejectUnauthorized: !host.tlsInsecure,
        })
      : net.connect({
          host: hostUrl.hostname,
          port: upstreamPort,
        });

    this._activeSockets.add(upstreamSocket);

    const teardown = () => {
      this._activeSockets.delete(upstreamSocket);
      this._activeSockets.delete(socket);
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      if (!socket.destroyed) socket.destroy();
    };

    const handshakeTimer = setTimeout(() => {
      if (!handshakeDone) {
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
        rejectUpgrade(socket, 504, 'Gateway Timeout', 'Upstream PVE console handshake timed out');
      }
    }, UPSTREAM_HANDSHAKE_TIMEOUT_MS);
    handshakeTimer.unref();

    const failUpstream = (msg) => {
      clearTimeout(handshakeTimer);
      if (!handshakeDone) {
        handshakeDone = true;
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
        rejectUpgrade(socket, 502, 'Bad Gateway', msg || 'Upstream PVE console connection failed');
      } else {
        teardown();
      }
    };

    upstreamSocket.on('error', (err) => failUpstream(`Upstream console error: ${err.code || err.message}`));
    socket.on('error', teardown);

    const onConnected = () => {
      const reqLines = [
        `GET ${upstreamPath} HTTP/1.1`,
        `Host: ${hostUrl.host}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${upstreamKey}`,
        'Sec-WebSocket-Version: 13',
        `Authorization: PVEAPIToken=${host.apiToken}`,
      ];
      if (requestedProto) {
        reqLines.push(`Sec-WebSocket-Protocol: ${requestedProto}`);
      }
      reqLines.push('', '');
      upstreamSocket.write(reqLines.join('\r\n'));
    };

    upstreamSocket.once(isHttps ? 'secureConnect' : 'connect', onConnected);

    const onUpstreamData = (chunk) => {
      if (handshakeDone) return;
      headerBuf = Buffer.concat([headerBuf, chunk]);
      if (headerBuf.length > 16384) {
        return failUpstream('Upstream WebSocket response headers too large');
      }
      const sepIdx = headerBuf.indexOf('\r\n\r\n');
      if (sepIdx === -1) return;

      clearTimeout(handshakeTimer);
      handshakeDone = true;
      upstreamSocket.removeListener('data', onUpstreamData);

      const headerText = headerBuf.subarray(0, sepIdx).toString('latin1');
      const trailing = headerBuf.subarray(sepIdx + 4);
      const lines = headerText.split('\r\n');
      const statusLine = lines[0] || '';
      if (!/^HTTP\/1\.[01]\s+101\b/i.test(statusLine)) {
        return failUpstream(`Upstream PVE rejected WebSocket upgrade (${statusLine.slice(0, 80)})`);
      }

      const respHeaders = {};
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(':');
        if (colon <= 0) continue;
        respHeaders[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }

      if (respHeaders['sec-websocket-accept'] !== expectedUpstreamAccept) {
        return failUpstream('Upstream WebSocket Sec-WebSocket-Accept mismatch');
      }

      const negotiatedProto = respHeaders['sec-websocket-protocol'] || requestedProto;
      const clientResp = [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${clientAccept}`,
      ];
      if (negotiatedProto) {
        clientResp.push(`Sec-WebSocket-Protocol: ${negotiatedProto}`);
      }
      clientResp.push('', '');

      socket.write(clientResp.join('\r\n'));

      // 15-minute idle timeout
      socket.setTimeout(IDLE_TIMEOUT_MS, teardown);
      upstreamSocket.setTimeout(IDLE_TIMEOUT_MS, teardown);
      // Normal WebSocket shutdown must flush its close frame before FIN.
      // Immediate destroy here turns a completed console session into a gateway reset.
      const closePeer = (closed, peer, hadError) => {
        this._activeSockets.delete(closed);
        if (hadError) teardown(); else finishSocket(peer);
      };
      socket.once('end', () => finishSocket(upstreamSocket));
      upstreamSocket.once('end', () => finishSocket(socket));
      socket.once('close', hadError => closePeer(socket, upstreamSocket, hadError));
      upstreamSocket.once('close', hadError => closePeer(upstreamSocket, socket, hadError));

      if (entry.kind === 'term') {
        // Server-side termproxy auth: inject RFC 6455 masked "<user>:<ticket>\n" BEFORE relaying browser frames,
        // and strip PVE's initial 2-byte "OK" auth acknowledgement frame cleanly so browser never sees credentials or stray OK.
        const authPayload = Buffer.from(`${entry.termUser}:${entry.vncTicket}\n`, 'utf8');
        upstreamSocket.write(buildWsClientMaskedFrame(authPayload, 0x02));

        let ackPendingBuf = Buffer.from(trailing);
        let pipedUpstream = false;

        const finishTermUpstreamRelay = (remainingBuf) => {
          if (pipedUpstream) return;
          pipedUpstream = true;
          upstreamSocket.removeListener('data', onFirstTermChunk);
          if (remainingBuf && remainingBuf.length > 0 && !socket.destroyed) {
            socket.write(remainingBuf);
          }
          upstreamSocket.pipe(socket);
        };

        const inspectInitialAck = () => {
          if (ackPendingBuf.length === 0) return false;
          const { frames } = parseWsFrames(ackPendingBuf);
          if (frames.length > 0) {
            const first = frames[0];
            if (
              (first.opcode === 0x01 || first.opcode === 0x02) &&
              first.payload.length === 2 &&
              first.payload.toString('ascii') === 'OK'
            ) {
              finishTermUpstreamRelay(ackPendingBuf.subarray(first.totalLen));
              return true;
            }
            finishTermUpstreamRelay(ackPendingBuf);
            return true;
          }
          if (ackPendingBuf.length > 16) {
            finishTermUpstreamRelay(ackPendingBuf);
            return true;
          }
          return false;
        };

        const onFirstTermChunk = (data) => {
          if (pipedUpstream) return;
          ackPendingBuf = Buffer.concat([ackPendingBuf, data]);
          inspectInitialAck();
        };

        if (!inspectInitialAck()) {
          upstreamSocket.on('data', onFirstTermChunk);
        }

        if (head && head.length > 0) {
          upstreamSocket.write(head);
        }
        socket.pipe(upstreamSocket);
        return;
      }

      // PVE's WebSocket upgrade and RFB challenge authentication are separate.
      // Replace the challenge response on the server, keeping the ticket private.
      const relay = (target, source, bytes) => {
        if (!bytes.length || target.destroyed) return;
        if (!target.write(bytes)) {
          source.pause();
          target.once('drain', () => { if (!source.destroyed) source.resume(); });
        }
      };
      const rfb = new VncAuthHandshake(entry.vncTicket, bytes => {
        relay(upstreamSocket, socket, buildWsClientMaskedFrame(bytes));
      });
      let serverFrames = Buffer.alloc(0);
      let clientFrames = Buffer.alloc(0);
      const authTimer = setTimeout(() => { if (!rfb.done) teardown(); }, 15000);
      authTimer.unref();
      socket.once('close', () => clearTimeout(authTimer));
      const onVncServer = (data) => {
        relay(socket, upstreamSocket, data);
        if (rfb.done) return;
        try {
          serverFrames = Buffer.concat([serverFrames, data]);
          if (serverFrames.length > 65536) throw new Error('RFB handshake limit');
          const parsed = parseWsFrames(serverFrames);
          serverFrames = parsed.rest;
          for (const frame of parsed.frames) {
            if (frame.opcode === 0x02 || frame.opcode === 0x00) rfb.server(frame.payload);
          }
          if (rfb.done) { serverFrames = Buffer.alloc(0); clearTimeout(authTimer); }
        } catch { teardown(); }
      };
      const onVncClient = (data) => {
        try {
          clientFrames = Buffer.concat([clientFrames, data]);
          if (clientFrames.length > 16 * 1024 * 1024) throw new Error('VNC frame limit');
          const parsed = parseWsFrames(clientFrames);
          let offset = 0;
          for (const frame of parsed.frames) {
            if (frame.opcode === 0x02 || frame.opcode === 0x00) {
              // Reframe fragments as complete binary messages: RFB is a byte stream.
              rfb.client(frame.payload);
            } else {
              relay(upstreamSocket, socket, clientFrames.subarray(offset, offset + frame.totalLen));
            }
            offset += frame.totalLen;
          }
          clientFrames = parsed.rest;
          if (rfb.done) { serverFrames = Buffer.alloc(0); clearTimeout(authTimer); }
        } catch { teardown(); }
      };
      upstreamSocket.on('data', onVncServer);
      socket.on('data', onVncClient);
      if (trailing.length) onVncServer(trailing);
      if (head?.length) onVncClient(head);
    };

    upstreamSocket.on('data', onUpstreamData);
    upstreamSocket.on('close', () => {
      if (!handshakeDone) {
        failUpstream('Upstream PVE closed connection before WebSocket upgrade');
      }
    });
  }

  stop() {
    this._sessions.clear();
    for (const sock of Array.from(this._activeSockets)) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    this._activeSockets.clear();
  }
}
