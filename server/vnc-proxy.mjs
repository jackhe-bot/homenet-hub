import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { SESSION_COOKIE_NAME, safeEqualString } from './auth.mjs';
import { isTrustedProxyIp, normalizeIp, parseCookies } from './http-utils.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EPHEMERAL_TTL_MS = 30 * 1000;
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const UPSTREAM_HANDSHAKE_TIMEOUT_MS = 8000;
const SAFE_HOST_RE = /^[a-z0-9.\-:\[\]]+$/i;
const VNC_WS_PATH_RE = /^\/api\/pve\/vnc-ws\/([A-Za-z0-9_-]{16,128})$/;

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
  const header = Buffer.alloc(4);
  header[0] = 0x82;
  header[1] = 126;
  header.writeUInt16BE(len, 2);
  return Buffer.concat([header, payloadBuf]);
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
    adminSessionToken,
    username,
    hostId = 'demo',
    node,
    type,
    vmid,
    port,
    vncTicket,
    isDemo = false,
  }) {
    this._pruneExpired();
    if (!adminSessionToken || typeof adminSessionToken !== 'string') {
      const err = new Error('Active admin session cookie is required for VNC console');
      err.statusCode = 403;
      throw err;
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + EPHEMERAL_TTL_MS;
    this._sessions.set(token, {
      token,
      adminSessionToken,
      username: String(username || ''),
      hostId: String(hostId || 'demo'),
      node: String(node || ''),
      type: String(type || ''),
      vmid: Number(vmid),
      port: Number(port || 0),
      vncTicket: String(vncTicket || ''),
      isDemo: Boolean(isDemo),
      expiresAt,
    });

    return {
      token,
      wsPath: `/api/pve/vnc-ws/${token}`,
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
    const match = pathname.match(VNC_WS_PATH_RE);
    if (!match) {
      return rejectUpgrade(socket, 404, 'Not Found', 'Unknown WebSocket endpoint');
    }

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

    // 3. Single-use ephemeral token lookup + constant-time admin session binding check
    const ephemeralToken = match[1];
    const entry = this._sessions.get(ephemeralToken);
    if (!entry || entry.expiresAt <= Date.now()) {
      this._sessions.delete(ephemeralToken);
      return rejectUpgrade(socket, 401, 'Unauthorized', 'Invalid or expired VNC token');
    }
    if (!safeEqualString(cookieSessionToken, entry.adminSessionToken)) {
      return rejectUpgrade(socket, 401, 'Unauthorized', 'VNC token session mismatch');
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

    // 5a. Demo mode: respond 101 + send RFB 003.008 greeting frame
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
      socket.setTimeout(IDLE_TIMEOUT_MS, () => socket.destroy());
      socket.on('error', () => {
        if (!socket.destroyed) socket.destroy();
      });
      socket.write(respLines.join('\r\n'));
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
    const upstreamPath =
      `/api2/json/nodes/${encodeURIComponent(entry.node)}/${encodeURIComponent(entry.type)}/${encodeURIComponent(String(entry.vmid))}/vncwebsocket` +
      `?port=${encodeURIComponent(String(entry.port))}&vncticket=${encodeURIComponent(entry.vncTicket)}`;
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
        rejectUpgrade(socket, 504, 'Gateway Timeout', 'Upstream PVE VNC handshake timed out');
      }
    }, UPSTREAM_HANDSHAKE_TIMEOUT_MS);
    handshakeTimer.unref();

    const failUpstream = (msg) => {
      clearTimeout(handshakeTimer);
      if (!handshakeDone) {
        handshakeDone = true;
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
        rejectUpgrade(socket, 502, 'Bad Gateway', msg || 'Upstream PVE VNC connection failed');
      } else {
        teardown();
      }
    };

    upstreamSocket.on('error', (err) => failUpstream(`Upstream VNC error: ${err.code || err.message}`));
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
      if (trailing.length > 0) {
        socket.write(trailing);
      }
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }

      // 15-minute idle timeout & bidirectional raw stream relay
      socket.setTimeout(IDLE_TIMEOUT_MS, teardown);
      upstreamSocket.setTimeout(IDLE_TIMEOUT_MS, teardown);
      socket.on('close', teardown);
      upstreamSocket.on('close', teardown);

      socket.pipe(upstreamSocket);
      upstreamSocket.pipe(socket);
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
