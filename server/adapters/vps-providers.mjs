import net from 'node:net';
import { isValidHttpUrl } from '../http-utils.mjs';

/**
 * 真实 TCP 连通性与 RTT 延迟探针（零外部依赖，使用 node:net）
 */
export function probeNodeTcp(host, port = 443, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const cleanHost = String(host || '').trim();
    const cleanPort = Number(port || 443);
    if (!cleanHost) {
      return resolve({ reachable: false, latencyMs: 0, error: 'Missing host or IP' });
    }
    if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
      return resolve({ reachable: false, latencyMs: 0, error: 'Invalid TCP port' });
    }

    const startedAt = process.hrtime.bigint();
    let settled = false;
    const socket = new net.Socket();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      const elapsedNs = process.hrtime.bigint() - startedAt;
      const latencyMs = Math.max(1, Math.round(Number(elapsedNs) / 1e6));
      finish({ reachable: true, latencyMs, error: '' });
    });

    socket.once('timeout', () => {
      finish({ reachable: false, latencyMs: 0, error: `TCP connect timeout (${timeoutMs}ms)` });
    });

    socket.once('error', (err) => {
      finish({ reachable: false, latencyMs: 0, error: err.message || 'TCP connect error' });
    });

    try {
      socket.connect(cleanPort, cleanHost);
    } catch (err) {
      finish({ reachable: false, latencyMs: 0, error: err.message || 'TCP socket failure' });
    }
  });
}

/**
 * 节点级 3x-ui 面板适配器（按节点独立凭据与入口，不依赖全局面板）
 */
class ThreeXuiNodeAdapter {
  constructor(node) {
    this.node = node;
    this.baseUrl = String(node.adapterEndpoint || '').replace(/\/+$/, '');
    this.cookie = '';
  }

  async _login() {
    if (!isValidHttpUrl(this.baseUrl, { allowEmpty: false })) {
      throw new Error('3x-ui adapterEndpoint is missing or invalid (must be http/https)');
    }
    const body = new URLSearchParams({
      username: this.node.adapterUsername || 'admin',
      password: this.node.adapterSecret || '',
    });
    const res = await fetch(`${this.baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });
    const setCookie = res.headers.get('set-cookie') || '';
    const match = setCookie.match(/(3x-ui|session)=[^;]+/i);
    if (!res.ok || !match) {
      throw new Error(`3x-ui login failed (HTTP ${res.status})`);
    }
    this.cookie = match[0];
  }

  async _request(pathname, options = {}, retried = false) {
    if (!this.cookie) await this._login();
    const res = await fetch(`${this.baseUrl}${pathname}`, {
      ...options,
      headers: {
        Cookie: this.cookie,
        Accept: 'application/json',
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 401 && !retried) {
      this.cookie = '';
      await this._login();
      return this._request(pathname, options, true);
    }
    if (!res.ok) {
      throw new Error(`3x-ui request ${pathname} failed (HTTP ${res.status})`);
    }
    return res.json();
  }

  async syncTraffic() {
    const data = await this._request('/panel/api/inbounds/list');
    const list = Array.isArray(data.obj) ? data.obj : [];
    const target = list.find((ib) => Number(ib.id) === Number(this.node.adapterInboundId)) || list[0];
    if (!target) {
      return { ok: false, error: 'Inbound not found on 3x-ui' };
    }
    return {
      ok: true,
      uploadBytes: Number(target.up || 0),
      downloadBytes: Number(target.down || 0),
      clients: Array.isArray(target.clientStats) ? target.clientStats : [],
    };
  }

  async setClientEnabled(clientUuid, enabled) {
    const data = await this._request(`/panel/api/inbounds/get/${this.node.adapterInboundId}`);
    const inbound = data.obj;
    if (!inbound) throw new Error('Inbound not found on 3x-ui');
    const settings = JSON.parse(inbound.settings || '{}');
    const clients = Array.isArray(settings.clients) ? settings.clients : [];
    const target = clients.find((c) => c.id === clientUuid || c.password === clientUuid);
    if (!target) return { ok: false, skipped: true, reason: 'Client not found in inbound' };
    target.enable = Boolean(enabled);
    await this._request(`/panel/api/inbounds/updateClient/${encodeURIComponent(clientUuid)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: Number(this.node.adapterInboundId),
        settings: JSON.stringify({ clients: [target] }),
      }),
    });
    return { ok: true };
  }

  async syncDeviceLimit(subscription) {
    const clientUuid = String(subscription?.uuid || '').trim();
    if (!clientUuid) {
      return { ok: false, skipped: true, reason: 'Subscription missing client uuid' };
    }
    const data = await this._request(`/panel/api/inbounds/get/${this.node.adapterInboundId}`);
    const inbound = data.obj;
    if (!inbound) throw new Error('Inbound not found on 3x-ui');
    const settings = JSON.parse(inbound.settings || '{}');
    const clients = Array.isArray(settings.clients) ? settings.clients : [];
    const target = clients.find(
      (c) =>
        c.id === clientUuid ||
        c.password === clientUuid ||
        (subscription.email && c.email === subscription.email)
    );
    if (!target) return { ok: false, skipped: true, reason: 'Client not found in inbound' };
    const limitIp = Math.max(0, Math.round(Number(subscription.maxDevices || 0)));
    target.limitIp = limitIp;
    const clientId = target.id || target.password || clientUuid;
    await this._request(`/panel/api/inbounds/updateClient/${encodeURIComponent(clientId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: Number(this.node.adapterInboundId),
        settings: JSON.stringify({ clients: [target] }),
      }),
    });
    return { ok: true, mode: '3x-ui', limitIp };
  }
}

/**
 * 节点级 Xray Stats HTTP 适配器
 */
class XrayStatsNodeAdapter {
  constructor(node) {
    this.node = node;
    this.endpoint = String(node.adapterEndpoint || '').replace(/\/+$/, '');
  }

  async syncTraffic() {
    if (!isValidHttpUrl(this.endpoint, { allowEmpty: false })) {
      throw new Error('xray-stats adapterEndpoint is missing or invalid (must be http/https)');
    }
    const headers = { Accept: 'application/json' };
    if (this.node.adapterSecret) {
      headers.Authorization = `Bearer ${this.node.adapterSecret}`;
    }
    const res = await fetch(this.endpoint, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`xray-stats endpoint returned HTTP ${res.status}`);
    const payload = await res.json();
    return {
      ok: true,
      uploadBytes: Number(payload.uploadBytes ?? payload.up ?? 0),
      downloadBytes: Number(payload.downloadBytes ?? payload.down ?? 0),
    };
  }

  async setClientEnabled() {
    return { ok: true, skipped: true, reason: 'xray-stats is read-only' };
  }

  async syncDeviceLimit() {
    return { ok: true, mode: 'control-plane-only' };
  }
}

/**
 * 节点级 Webhook 适配器
 */
class WebhookNodeAdapter {
  constructor(node) {
    this.node = node;
    this.endpoint = String(node.adapterEndpoint || '').trim();
  }

  async syncTraffic() {
    return { ok: true, skipped: true, reason: 'Webhook adapter receives inbound push via /api/webhook/usage' };
  }

  async setClientEnabled(clientUuid, enabled, meta = {}) {
    if (!this.endpoint) return { ok: true, skipped: true };
    if (!isValidHttpUrl(this.endpoint, { allowEmpty: false })) {
      throw new Error('Webhook adapterEndpoint must be a valid http:// or https:// URL');
    }
    const headers = { 'Content-Type': 'application/json' };
    if (this.node.adapterSecret) {
      headers.Authorization = `Bearer ${this.node.adapterSecret}`;
    }
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event: enabled ? 'client.enable' : 'client.disable',
        nodeId: this.node.id,
        clientUuid,
        enabled: Boolean(enabled),
        ...meta,
      }),
      signal: AbortSignal.timeout(8000),
    });
    return { ok: res.ok, status: res.status };
  }

  async syncDeviceLimit() {
    return { ok: true, mode: 'control-plane-only' };
  }
}

class ManualNodeAdapter {
  async syncTraffic() {
    return { ok: true, skipped: true, reason: 'Manual accounting mode' };
  }

  async setClientEnabled() {
    return { ok: true, skipped: true, reason: 'Manual accounting mode' };
  }

  async syncDeviceLimit() {
    return { ok: true, mode: 'control-plane-only' };
  }
}

export { ThreeXuiNodeAdapter, ThreeXuiNodeAdapter as ThreeXUIProvider };

export function createNodeAdapter(nodeWithSecret) {
  const type = String(nodeWithSecret?.adapterType || 'manual').toLowerCase();
  if (type === '3x-ui') return new ThreeXuiNodeAdapter(nodeWithSecret);
  if (type === 'xray-stats') return new XrayStatsNodeAdapter(nodeWithSecret);
  if (type === 'webhook') return new WebhookNodeAdapter(nodeWithSecret);
  return new ManualNodeAdapter();
}
