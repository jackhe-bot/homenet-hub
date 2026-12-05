import { API_CSP, SECURITY_HEADERS } from '../http-utils.mjs';

const MAX_SSE_CLIENTS = 64;
const HEARTBEAT_INTERVAL_MS = 20_000;
const RETRY_HINT_MS = 3_000;

/** @type {Set<{ id: number, req: any, res: any, user: any, heartbeatTimer: any, closed: boolean, createdAt: number }>} */
const sseClients = new Set();
let nextClientId = 1;
let nextEventSeq = 1;

/** @type {Set<(count: number) => void>} */
const clientCountListeners = new Set();

function notifyClientCountChanged() {
  const count = sseClients.size;
  for (const fn of clientCountListeners) {
    try {
      fn(count);
    } catch {
      // Ignore listener errors
    }
  }
}

export function onAgentChatSseClientCountChange(listener) {
  if (typeof listener !== 'function') return () => {};
  clientCountListeners.add(listener);
  return () => {
    clientCountListeners.delete(listener);
  };
}

export function getAgentChatSseClientCount() {
  return sseClients.size;
}

function removeClient(client) {
  if (!client || client.closed) return;
  client.closed = true;
  if (client.heartbeatTimer) {
    clearInterval(client.heartbeatTimer);
    client.heartbeatTimer = null;
  }
  const existed = sseClients.delete(client);
  if (existed) {
    notifyClientCountChanged();
  }
}

function safeWrite(client, chunk) {
  if (!client || client.closed || client.res.writableEnded || client.res.destroyed) {
    removeClient(client);
    return false;
  }
  try {
    client.res.write(chunk);
    return true;
  } catch {
    removeClient(client);
    try {
      client.res.end();
    } catch {
      // ignore
    }
    return false;
  }
}

function formatSseFrame(eventType, payload, seq) {
  const cleanType = String(eventType || 'message').replace(/[\r\n]/g, '');
  let json = '{}';
  try {
    json = JSON.stringify(payload ?? {});
  } catch {
    json = '{}';
  }
  return `id: ${seq}\nevent: ${cleanType}\ndata: ${json}\n\n`;
}

/**
 * Attach an authenticated HTTP request/response pair to the shared Agent Chat SSE stream.
 */
export function attachAgentChatSseClient(req, res, { user = null } = {}) {
  // Evict oldest connection if we ever hit the safety cap
  if (sseClients.size >= MAX_SSE_CLIENTS) {
    const oldest = sseClients.values().next().value;
    if (oldest) {
      removeClient(oldest);
      try {
        oldest.res.end();
      } catch {
        // ignore
      }
    }
  }

  req.setTimeout?.(0);
  res.setTimeout?.(0);
  req.socket?.setKeepAlive?.(true, 15_000);
  req.socket?.setNoDelay?.(true);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...SECURITY_HEADERS,
    'Content-Security-Policy': API_CSP,
  });
  res.flushHeaders?.();

  const client = {
    id: nextClientId++,
    req,
    res,
    user: user ? { id: user.id, username: user.username } : null,
    heartbeatTimer: null,
    closed: false,
    createdAt: Date.now(),
  };

  sseClients.add(client);
  notifyClientCountChanged();

  const onClose = () => {
    removeClient(client);
  };
  req.on('close', onClose);
  req.on('aborted', onClose);
  res.on('close', onClose);
  res.on('error', onClose);

  // Send retry hint + ready frame immediately so proxies flush headers right away
  const seq = nextEventSeq++;
  const readyFrame =
    `retry: ${RETRY_HINT_MS}\n` +
    formatSseFrame(
      'ready',
      {
        connected: true,
        serverTime: new Date().toISOString(),
        clients: sseClients.size,
      },
      seq
    );
  safeWrite(client, readyFrame);

  const timer = setInterval(() => {
    if (client.closed) return;
    safeWrite(client, `: ping ${Date.now()}\n\n`);
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  client.heartbeatTimer = timer;

  return client;
}

/**
 * Broadcast an event to all connected Agent Chat SSE clients.
 * Zero-cost no-op when no clients are connected.
 */
export function emitAgentChatEvent(eventType, payload = {}) {
  if (sseClients.size === 0) return 0;
  const seq = nextEventSeq++;
  const enriched = {
    ...(payload && typeof payload === 'object' ? payload : {}),
    type: String(eventType || 'message'),
    at: payload?.at || new Date().toISOString(),
  };
  const frame = formatSseFrame(eventType, enriched, seq);
  let delivered = 0;
  for (const client of [...sseClients]) {
    if (safeWrite(client, frame)) {
      delivered += 1;
    }
  }
  return delivered;
}

/**
 * Gracefully close all active SSE streams and stop heartbeat timers.
 * Must be called on server stop / test teardown so Node exits cleanly.
 */
export function closeAllAgentChatSseClients() {
  const snapshot = [...sseClients];
  for (const client of snapshot) {
    removeClient(client);
    try {
      if (!client.res.writableEnded && !client.res.destroyed) {
        client.res.end();
      }
    } catch {
      // ignore
    }
  }
}
