import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {
  normalizeIp,
  resolveBaseUrl,
  sendError,
  sendRedirect,
} from './http-utils.mjs';
import { finishSocket } from './socket-close.mjs';

const BASE_HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

const UPGRADE_HANDSHAKE_TIMEOUT_MS = 15 * 1000;

export function parseRequestHost(req) {
  const rawForwarded = String(req?.headers?.['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const rawHost = rawForwarded || String(req?.headers?.host || '').trim();
  if (!rawHost || rawHost.length > 255 || /[\x00-\x1f\x7f\s/\\@]/.test(rawHost)) {
    return '';
  }

  let hostname = rawHost;
  if (hostname.startsWith('[')) {
    const closeIdx = hostname.indexOf(']');
    if (closeIdx <= 1) return '';
    hostname = hostname.slice(1, closeIdx);
  } else {
    const colonIdx = hostname.lastIndexOf(':');
    if (colonIdx !== -1 && /^\d+$/.test(hostname.slice(colonIdx + 1))) {
      hostname = hostname.slice(0, colonIdx);
    }
  }

  return hostname.toLowerCase().replace(/\.$/, '');
}

export function isExcludedGatewayHost(host) {
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (net.isIP(host) !== 0) return true;
  return false;
}

function extractUrlHostname(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    return u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  } catch {
    return '';
  }
}

function collectHubOwnHosts(config, settings = {}) {
  const ownHosts = new Set();
  for (const candidate of [settings?.baseUrl, config?.publicBaseUrl, config?.baseUrl]) {
    const h = extractUrlHostname(candidate);
    if (h) ownHosts.add(h);
  }
  return ownHosts;
}

function resolveHubOrigin(req, config, settings = {}) {
  for (const candidate of [settings?.baseUrl, config?.publicBaseUrl, config?.baseUrl]) {
    const str = String(candidate || '').trim();
    if (!str) continue;
    try {
      const u = new URL(str);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch {
      // ignore invalid candidate
    }
  }
  return resolveBaseUrl(req, config, settings).replace(/\/+$/, '');
}

function buildOriginalUrl(req, host) {
  const rawProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  const rawUrl = String(req?.url || '/');
  const safePath = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return `${proto}://${host}${safePath}`;
}

function isBrowserNavigationRequest(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;

  const xrw = String(req?.headers?.['x-requested-with'] || '').trim().toLowerCase();
  if (xrw === 'xmlhttprequest') return false;

  const fetchMode = String(req?.headers?.['sec-fetch-mode'] || '').trim().toLowerCase();
  if (fetchMode === 'cors') return false;

  const accept = String(req?.headers?.accept || '').toLowerCase();
  if (accept.includes('application/json') && !accept.includes('text/html')) {
    return false;
  }

  return true;
}

export function stripHomeNetCookies(cookieHeader) {
  if (!cookieHeader) return '';
  const kept = [];
  for (const part of String(cookieHeader).split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    const key = (eqIdx === -1 ? trimmed : trimmed.slice(0, eqIdx)).trim();
    if (!key || /^homenet_/i.test(key)) continue;
    kept.push(trimmed);
  }
  return kept.join('; ');
}

function collectHopByHopSet(headers, { keepUpgrade = false } = {}) {
  const set = new Set(BASE_HOP_BY_HOP_HEADERS);
  const connVal = headers?.connection;
  if (connVal) {
    const raw = Array.isArray(connVal) ? connVal.join(',') : String(connVal);
    for (const token of raw.split(',')) {
      const name = token.trim().toLowerCase();
      if (name) set.add(name);
    }
  }
  if (keepUpgrade) {
    set.delete('upgrade');
    set.delete('connection');
  }
  return set;
}

function resolveUpstreamPath(target, reqUrl) {
  const raw = String(reqUrl || '/');
  const normalized = raw.startsWith('/') ? raw : `/${raw}`;
  const prefix =
    target.pathname && target.pathname !== '/'
      ? target.pathname.replace(/\/+$/, '')
      : '';
  return `${prefix}${normalized}`;
}

function buildUpstreamHeaders(req, { host, target, useLanAutologin, user, isUpgrade = false }) {
  const hopByHop = collectHopByHopSet(req.headers, { keepUpgrade: isUpgrade });
  const headers = {};

  for (const [rawKey, value] of Object.entries(req.headers || {})) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    if (key === 'host' || key === 'cookie' || key === 'x-homenet-user') continue;
    if (hopByHop.has(key)) continue;
    headers[key] = value;
  }

  const cleanedCookie = stripHomeNetCookies(req.headers?.cookie);
  if (cleanedCookie) {
    headers.cookie = cleanedCookie;
  }

  headers.host = useLanAutologin ? host : target.host;

  if (isUpgrade) {
    headers.connection = req.headers?.connection || 'Upgrade';
    if (req.headers?.upgrade) {
      headers.upgrade = req.headers.upgrade;
    }
  }

  const rawProto = String(req.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  headers['x-forwarded-proto'] =
    rawProto === 'http' || rawProto === 'https'
      ? rawProto
      : req.socket?.encrypted
        ? 'https'
        : 'http';
  headers['x-forwarded-host'] = host;

  const clientIp = normalizeIp(req.socket?.remoteAddress || '');
  const existingXff = String(req.headers?.['x-forwarded-for'] || '').trim();
  if (existingXff && clientIp) {
    headers['x-forwarded-for'] = `${existingXff}, ${clientIp}`;
  } else if (existingXff || clientIp) {
    headers['x-forwarded-for'] = existingXff || clientIp;
  }

  const cleanUser = String(user?.username || '').replace(/[\r\n\x00]/g, '').trim();
  if (cleanUser) {
    headers['x-homenet-user'] = cleanUser;
  }

  return headers;
}

function filterResponseHeaders(rawHeaders) {
  const hopByHop = collectHopByHopSet(rawHeaders, { keepUpgrade: false });
  const out = {};
  for (const [rawKey, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    if (hopByHop.has(key)) continue;
    out[rawKey] = value;
  }
  return out;
}

function resolveGatewayTarget(req, { config, db }) {
  const host = parseRequestHost(req);
  if (isExcludedGatewayHost(host)) return null;

  const settings = typeof db?.getSettings === 'function' ? db.getSettings() : {};
  const hubOwnHosts = collectHubOwnHosts(config, settings);
  if (hubOwnHosts.has(host)) return null;

  const route = typeof db?.getGatewayRoute === 'function' ? db.getGatewayRoute(host) : null;
  if (!route || !route.enabled || route.authMode !== 'gateway') return null;

  const lanAutologinUrl = String(config?.gateway?.lanAutologinUrl || '').trim();
  const useLanAutologin = Boolean(route.useLanAutologin && lanAutologinUrl);
  const rawTargetUrl = useLanAutologin ? lanAutologinUrl : route.upstreamUrl;

  let target = null;
  try {
    const parsed = new URL(rawTargetUrl);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
      target = parsed;
    }
  } catch {
    target = null;
  }

  return { host, route, settings, useLanAutologin, target };
}

function writeUpgradeResponseHeaders(upstreamRes) {
  const lines = [`HTTP/1.1 ${upstreamRes.statusCode || 101} ${upstreamRes.statusMessage || 'Switching Protocols'}`];
  if (Array.isArray(upstreamRes.rawHeaders) && upstreamRes.rawHeaders.length >= 2) {
    for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
      const name = String(upstreamRes.rawHeaders[i] || '').replace(/[\r\n]/g, '');
      const val = String(upstreamRes.rawHeaders[i + 1] || '').replace(/[\r\n]/g, '');
      if (name) lines.push(`${name}: ${val}`);
    }
  } else {
    for (const [name, value] of Object.entries(upstreamRes.headers || {})) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          lines.push(`${name}: ${String(item).replace(/[\r\n]/g, '')}`);
        }
      } else {
        lines.push(`${name}: ${String(value).replace(/[\r\n]/g, '')}`);
      }
    }
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
}

export async function handleServiceGateway(req, res, { config, db, auth }) {
  const match = resolveGatewayTarget(req, { config, db });
  if (!match) return false;

  const { host, route, settings, useLanAutologin, target } = match;
  const user = auth.authenticateRequest(req);

  if (!user) {
    if (isBrowserNavigationRequest(req)) {
      const hubOrigin = resolveHubOrigin(req, config, settings);
      const originalUrl = buildOriginalUrl(req, host);
      const redirectTo = `${hubOrigin}/?next=${encodeURIComponent(originalUrl)}`;
      sendRedirect(res, redirectTo, 302);
      return true;
    }
    sendError(res, 401, 'Authentication required');
    return true;
  }

  if (!target) {
    sendError(res, 502, `Invalid upstream configuration for ${host}`);
    return true;
  }

  const transport = target.protocol === 'https:' ? https : http;
  const headers = buildUpstreamHeaders(req, {
    host,
    target,
    useLanAutologin,
    user,
    isUpgrade: false,
  });

  const upstreamReq = transport.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || undefined,
      path: resolveUpstreamPath(target, req.url),
      method: req.method,
      headers,
      rejectUnauthorized: !route.tlsInsecure,
    },
    (upstreamRes) => {
      const statusCode = upstreamRes.statusCode || 502;
      const outHeaders = filterResponseHeaders(upstreamRes.headers);

      if (!res.headersSent) {
        res.writeHead(statusCode, outHeaders);
      }

      if (req.method === 'HEAD' || statusCode === 204 || statusCode === 304) {
        upstreamRes.resume();
        if (!res.writableEnded) res.end();
        return;
      }

      upstreamRes.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
      res.on('close', () => {
        if (!res.writableEnded) upstreamReq.destroy();
      });
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      sendError(res, 502, `Gateway upstream error (${host}): ${err?.message || 'unreachable'}`);
    } else if (!res.writableEnded) {
      res.destroy();
    }
  });

  req.on('aborted', () => {
    upstreamReq.destroy();
  });

  req.on('error', () => {
    upstreamReq.destroy();
  });

  const hasBody =
    req.headers['content-length'] !== undefined ||
    req.headers['transfer-encoding'] !== undefined ||
    !['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase());

  if (hasBody) {
    req.pipe(upstreamReq);
  } else {
    upstreamReq.end();
  }

  return true;
}

export function upgradeServiceGateway(req, socket, head, { config, db, auth }) {
  const match = resolveGatewayTarget(req, { config, db });
  if (!match) return false;

  const { host, route, useLanAutologin, target } = match;
  const user = auth.authenticateRequest(req);
  if (!user) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return true;
  }

  if (!target) {
    socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
    return true;
  }

  const transport = target.protocol === 'https:' ? https : http;
  const headers = buildUpstreamHeaders(req, {
    host,
    target,
    useLanAutologin,
    user,
    isUpgrade: true,
  });

  const upstreamReq = transport.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || undefined,
    path: resolveUpstreamPath(target, req.url),
    method: req.method || 'GET',
    headers,
    rejectUnauthorized: !route.tlsInsecure,
  });

  upstreamReq.setTimeout(UPGRADE_HANDSHAKE_TIMEOUT_MS, () => {
    upstreamReq.destroy(new Error('Upstream WebSocket handshake timed out'));
  });

  upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    upstreamReq.setTimeout(0);
    upstreamSocket.setTimeout(0);
    socket.setTimeout(0);

    socket.write(writeUpgradeResponseHeaders(upstreamRes));
    if (upstreamHead && upstreamHead.length > 0) {
      socket.write(upstreamHead);
    }
    if (head && head.length > 0) {
      upstreamSocket.write(head);
    }

    socket.pipe(upstreamSocket);
    upstreamSocket.pipe(socket);

    upstreamSocket.on('error', () => socket.destroy());
    socket.on('error', () => upstreamSocket.destroy());
    socket.on('close', (hadError) => {
      if (hadError) upstreamSocket.destroy();
      else finishSocket(upstreamSocket);
    });
    upstreamSocket.on('close', (hadError) => {
      if (hadError) socket.destroy();
      else finishSocket(socket);
    });
  });

  upstreamReq.on('response', (upstreamRes) => {
    const code = upstreamRes.statusCode || 502;
    const msg = upstreamRes.statusMessage || 'Upgrade Rejected';
    if (!socket.destroyed && socket.writable) {
      socket.end(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\n\r\n`);
    }
    upstreamRes.resume();
  });

  upstreamReq.on('error', () => {
    if (!socket.destroyed && socket.writable) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
    } else {
      socket.destroy();
    }
  });

  socket.on('error', () => {
    upstreamReq.destroy();
  });

  upstreamReq.end();
  return true;
}
