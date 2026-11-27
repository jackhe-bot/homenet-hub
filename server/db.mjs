import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_SETTINGS = {
  baseUrl: '',
  siteName: 'HomeNet Hub',
  profileUpdateInterval: 12,
  autoCircuitBreak: true,
  blockedSubBehavior: 'reject', // 'reject' (403) | 'notice' (200 placeholder yaml)
  sendUserInfoHeader: true,
  probeIntervalMin: 15,
  openluckyPublicUrl: '',
  headplanePublicUrl: '',
  customDirectDomains: [],
};

export function maskSecret(value) {
  const str = String(value || '').trim();
  if (!str) return '';
  if (str.length <= 8) return '****';
  return `${str.slice(0, 4)}****${str.slice(-4)}`;
}

export function generateId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function nowIso() {
  return new Date().toISOString();
}

function parseJsonArray(raw, fallback = []) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export class HubDatabase {
  constructor(config) {
    this.config = config;
    fs.mkdirSync(config.dataDir, { recursive: true });
    this.db = new DatabaseSync(config.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this._initSchema();
    this._ensureDefaultSettings();
    this._ensureTrafficSamples();
    if (config.demoMode) {
      this._seedDemoDataIfEmpty();
    }
  }

  close() {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT,
        username TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        auth_method TEXT NOT NULL DEFAULT 'password',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS vps_nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT '',
        domain TEXT NOT NULL DEFAULT '',
        public_ip TEXT NOT NULL DEFAULT '',
        tailscale_ip TEXT NOT NULL DEFAULT '',
        ssh_host TEXT NOT NULL DEFAULT '',
        ssh_port INTEGER NOT NULL DEFAULT 22,
        ssh_user TEXT NOT NULL DEFAULT 'root',
        monthly_quota_gb REAL NOT NULL DEFAULT 1000,
        quota_verified INTEGER NOT NULL DEFAULT 1,
        warn_threshold_pct INTEGER NOT NULL DEFAULT 80,
        reset_day INTEGER NOT NULL DEFAULT 1,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        monthly_cost TEXT NOT NULL DEFAULT '',
        renewal_date TEXT NOT NULL DEFAULT '',
        protocol TEXT NOT NULL DEFAULT 'vless',
        port INTEGER NOT NULL DEFAULT 443,
        network TEXT NOT NULL DEFAULT 'tcp',
        tls INTEGER NOT NULL DEFAULT 1,
        udp INTEGER NOT NULL DEFAULT 1,
        flow TEXT NOT NULL DEFAULT '',
        sni TEXT NOT NULL DEFAULT '',
        fingerprint TEXT NOT NULL DEFAULT 'chrome',
        reality_public_key TEXT NOT NULL DEFAULT '',
        reality_short_id TEXT NOT NULL DEFAULT '',
        ws_path TEXT NOT NULL DEFAULT '',
        ws_host TEXT NOT NULL DEFAULT '',
        credential_mode TEXT NOT NULL DEFAULT 'node_static',
        static_credential TEXT NOT NULL DEFAULT '',
        adapter_type TEXT NOT NULL DEFAULT 'manual',
        adapter_endpoint TEXT NOT NULL DEFAULT '',
        adapter_inbound_id INTEGER NOT NULL DEFAULT 1,
        adapter_username TEXT NOT NULL DEFAULT '',
        adapter_secret TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        auto_circuit_break INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'unknown',
        latency_ms INTEGER NOT NULL DEFAULT 0,
        last_probed_at TEXT NOT NULL DEFAULT '',
        last_reset_month TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL UNIQUE,
        uuid TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        quota_bytes INTEGER NOT NULL DEFAULT 536870912000,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        expire_at TEXT,
        node_ids_json TEXT NOT NULL DEFAULT '[]',
        rule_template TEXT NOT NULL DEFAULT 'standard',
        pull_count INTEGER NOT NULL DEFAULT 0,
        last_pull_at TEXT,
        revoked_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sub_token ON subscriptions(token);

      CREATE TABLE IF NOT EXISTS traffic_samples (
        bucket_type TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bucket_type, bucket_label)
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        actor TEXT NOT NULL,
        module TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'ok'
      );

      CREATE INDEX IF NOT EXISTS idx_audit_module ON audit_logs(module);
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );
    `);
  }

  _ensureDefaultSettings() {
    const defaults = {
      ...DEFAULT_SETTINGS,
      baseUrl: this.config.baseUrl || '',
      probeIntervalMin: this.config.probeIntervalMin,
      openluckyPublicUrl: this.config.openlucky.publicUrl || '',
      headplanePublicUrl: this.config.headscale.headplanePublicUrl || '',
    };
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)'
    );
    for (const [k, v] of Object.entries(defaults)) {
      insert.run(k, JSON.stringify(v));
    }
  }

  _ensureTrafficSamples() {
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM traffic_samples')
      .get();
    if (countRow.cnt > 0) return;

    const ts = nowIso();
    const insert = this.db.prepare(`
      INSERT INTO traffic_samples (bucket_type, bucket_label, sort_order, upload_bytes, download_bytes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (let h = 0; h < 24; h++) {
      const label = `${String(h).padStart(2, '0')}:00`;
      const up = this.config.demoMode
        ? Math.round((80 + Math.sin(h / 3) * 45 + (h % 5) * 15) * 1024 * 1024)
        : 0;
      const down = this.config.demoMode
        ? Math.round((420 + Math.cos(h / 4) * 180 + (h % 6) * 65) * 1024 * 1024)
        : 0;
      insert.run('h24', label, h, Math.max(0, up), Math.max(0, down), ts);
    }

    for (let d = 1; d <= 7; d++) {
      const label = `Day ${d}`;
      const up = this.config.demoMode
        ? Math.round((1.8 + (d % 3) * 0.7) * 1024 ** 3)
        : 0;
      const down = this.config.demoMode
        ? Math.round((9.5 + (d % 4) * 2.4) * 1024 ** 3)
        : 0;
      insert.run('d7', label, d, Math.max(0, up), Math.max(0, down), ts);
    }
  }

  _seedDemoDataIfEmpty() {
    const nodeCnt = this.db.prepare('SELECT COUNT(*) AS cnt FROM vps_nodes').get().cnt;
    if (nodeCnt > 0) return;

    const demoNodes = [
      {
        id: 'node_us_demo',
        name: 'US-Demo',
        region: 'US',
        provider: 'Demo Cloud',
        domain: 'us.example.com',
        publicIp: '198.51.100.10',
        tailscaleIp: '100.64.0.10',
        sshHost: '198.51.100.10',
        sshPort: 22,
        sshUser: 'root',
        monthlyQuotaGb: 1000,
        quotaVerified: true,
        warnThresholdPct: 80,
        resetDay: 1,
        uploadBytes: Math.round(18.4 * 1024 ** 3),
        downloadBytes: Math.round(112.6 * 1024 ** 3),
        monthlyCost: '$5/mo',
        renewalDate: '2027-01-01',
        protocol: 'vless',
        port: 443,
        network: 'tcp',
        tls: true,
        udp: true,
        flow: 'xtls-rprx-vision',
        sni: 'www.example.com',
        fingerprint: 'chrome',
        realityPublicKey: 'DemoPublicKeyPlaceholder0000000000000000001',
        realityShortId: 'a1b2c3d4',
        credentialMode: 'node_static',
        staticCredential: '00000000-0000-4000-8000-000000000001',
        adapterType: 'manual',
        enabled: true,
        autoCircuitBreak: true,
        status: 'online',
        latencyMs: 142,
        lastProbedAt: nowIso(),
        notes: 'Demo US node (RFC 5737 TEST-NET-2)',
      },
      {
        id: 'node_hk_demo',
        name: 'HK-Demo',
        region: 'HK',
        provider: 'Demo Cloud',
        domain: 'hk.example.com',
        publicIp: '203.0.113.10',
        tailscaleIp: '100.64.0.11',
        sshHost: '203.0.113.10',
        sshPort: 22,
        sshUser: 'root',
        monthlyQuotaGb: 500,
        quotaVerified: true,
        warnThresholdPct: 80,
        resetDay: 1,
        uploadBytes: Math.round(24.2 * 1024 ** 3),
        downloadBytes: Math.round(168.5 * 1024 ** 3),
        monthlyCost: '$6/mo',
        renewalDate: '2027-01-01',
        protocol: 'vless',
        port: 443,
        network: 'tcp',
        tls: true,
        udp: true,
        flow: 'xtls-rprx-vision',
        sni: 'cdn.example.com',
        fingerprint: 'chrome',
        realityPublicKey: 'DemoPublicKeyPlaceholder0000000000000000002',
        realityShortId: 'b2c3d4e5',
        credentialMode: 'per_subscription',
        staticCredential: '',
        adapterType: 'manual',
        enabled: true,
        autoCircuitBreak: true,
        status: 'online',
        latencyMs: 38,
        lastProbedAt: nowIso(),
        notes: 'Demo HK low-latency node (RFC 5737 TEST-NET-3)',
      },
      {
        id: 'node_jp_demo',
        name: 'JP-Demo',
        region: 'JP',
        provider: 'Demo Cloud',
        domain: 'jp.example.com',
        publicIp: '192.0.2.10',
        tailscaleIp: '100.64.0.12',
        sshHost: '192.0.2.10',
        sshPort: 22,
        sshUser: 'root',
        monthlyQuotaGb: 800,
        quotaVerified: true,
        warnThresholdPct: 85,
        resetDay: 15,
        uploadBytes: Math.round(9.1 * 1024 ** 3),
        downloadBytes: Math.round(54.3 * 1024 ** 3),
        monthlyCost: '$5/mo',
        renewalDate: '2027-01-15',
        protocol: 'hysteria2',
        port: 8443,
        network: 'udp',
        tls: true,
        udp: true,
        flow: '',
        sni: 'jp.example.com',
        fingerprint: 'chrome',
        credentialMode: 'per_subscription',
        staticCredential: '',
        adapterType: 'manual',
        enabled: true,
        autoCircuitBreak: true,
        status: 'online',
        latencyMs: 66,
        lastProbedAt: nowIso(),
        notes: 'Demo JP Hysteria2 node (RFC 5737 TEST-NET-1)',
      },
    ];

    for (const n of demoNodes) {
      this.createNode(n);
    }

    const subCnt = this.db.prepare('SELECT COUNT(*) AS cnt FROM subscriptions').get().cnt;
    if (subCnt === 0) {
      const nextYear = new Date(Date.now() + 365 * 86400 * 1000).toISOString();
      this.createSubscription({
        id: 'sub_main_demo',
        name: '主力设备订阅',
        email: 'main@example.com',
        quotaBytes: 500 * 1024 ** 3,
        uploadBytes: Math.round(12.5 * 1024 ** 3),
        downloadBytes: Math.round(84.2 * 1024 ** 3),
        expireAt: nextYear,
        nodeIds: ['node_us_demo', 'node_hk_demo', 'node_jp_demo'],
        ruleTemplate: 'standard',
        notes: 'Demo primary subscription',
      });
      this.createSubscription({
        id: 'sub_mobile_demo',
        name: '移动轻量订阅',
        email: 'mobile@example.com',
        quotaBytes: 200 * 1024 ** 3,
        uploadBytes: Math.round(3.1 * 1024 ** 3),
        downloadBytes: Math.round(28.9 * 1024 ** 3),
        expireAt: nextYear,
        nodeIds: ['node_hk_demo', 'node_jp_demo'],
        ruleTemplate: 'minimal',
        notes: 'Demo mobile subscription',
      });
    }

    this.addAudit({
      actor: 'system',
      module: 'system',
      action: 'demo_seed',
      target: 'database',
      detail: 'Seeded sanitized demo nodes, subscriptions, and traffic curves',
      status: 'ok',
    });
  }

  // ==================== Users & Sessions ====================

  countUsers() {
    return this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  }

  getUserByUsername(username) {
    return this.db
      .prepare('SELECT * FROM users WHERE lower(username) = lower(?)')
      .get(String(username || '').trim()) || null;
  }

  getUserById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
  }

  createUser({ username, passwordHash, role = 'admin' }) {
    const id = generateId('usr');
    const ts = nowIso();
    const cleanUsername = String(username || '').trim();
    this.db
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, cleanUsername, passwordHash, role, ts, ts);
    return { id, username: cleanUsername, role, createdAt: ts, updatedAt: ts };
  }

  updateUserPassword(userId, passwordHash) {
    const ts = nowIso();
    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, ts, userId);
  }

  createSession({ userId, username, role = 'admin', authMethod = 'password', ttlHours = 168 }) {
    const token = generateToken(32);
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (token, user_id, username, role, auth_method, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(token, userId || null, username, role, authMethod, expiresAt, createdAt);
    return { token, userId, username, role, authMethod, expiresAt, createdAt };
  }

  getSession(token) {
    if (!token) return null;
    const row = this.db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.deleteSession(token);
      return null;
    }
    return {
      token: row.token,
      userId: row.user_id,
      username: row.username,
      role: row.role,
      authMethod: row.auth_method,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
  }

  deleteSession(token) {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  deleteOtherUserSessions(userId, keepToken) {
    if (!userId) return;
    if (keepToken) {
      this.db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?')
        .run(userId, keepToken);
    } else {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
  }

  pruneExpiredSessions() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  }

  // ==================== VPS Nodes ====================

  _rowToNode(row, includeSecrets = false) {
    if (!row) return null;
    const base = {
      id: row.id,
      name: row.name,
      region: row.region,
      provider: row.provider,
      domain: row.domain,
      publicIp: row.public_ip,
      tailscaleIp: row.tailscale_ip,
      sshHost: row.ssh_host,
      sshPort: Number(row.ssh_port || 22),
      sshUser: row.ssh_user || 'root',
      monthlyQuotaGb: Number(row.monthly_quota_gb || 0),
      quotaVerified: Boolean(row.quota_verified),
      warnThresholdPct: Number(row.warn_threshold_pct || 80),
      resetDay: Number(row.reset_day || 1),
      uploadBytes: Number(row.upload_bytes || 0),
      downloadBytes: Number(row.download_bytes || 0),
      monthlyCost: row.monthly_cost || '',
      renewalDate: row.renewal_date || '',
      protocol: row.protocol || 'vless',
      port: Number(row.port || 443),
      network: row.network || 'tcp',
      tls: Boolean(row.tls),
      udp: Boolean(row.udp),
      flow: row.flow || '',
      sni: row.sni || '',
      fingerprint: row.fingerprint || 'chrome',
      realityPublicKey: row.reality_public_key || '',
      realityShortId: row.reality_short_id || '',
      wsPath: row.ws_path || '',
      wsHost: row.ws_host || '',
      credentialMode: row.credential_mode || 'node_static',
      hasStaticCredential: Boolean(row.static_credential),
      staticCredentialMasked: maskSecret(row.static_credential),
      adapterType: row.adapter_type || 'manual',
      adapterEndpoint: row.adapter_endpoint || '',
      adapterInboundId: Number(row.adapter_inbound_id || 1),
      hasAdapterSecret: Boolean(row.adapter_secret),
      enabled: Boolean(row.enabled),
      autoCircuitBreak: Boolean(row.auto_circuit_break),
      status: row.status || 'unknown',
      latencyMs: Number(row.latency_ms || 0),
      lastProbedAt: row.last_probed_at || '',
      notes: row.notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };

    if (includeSecrets) {
      base.staticCredential = row.static_credential || '';
      base.adapterUsername = row.adapter_username || '';
      base.adapterSecret = row.adapter_secret || '';
      base.lastResetMonth = row.last_reset_month || '';
    }
    return base;
  }

  listNodes() {
    const rows = this.db
      .prepare('SELECT * FROM vps_nodes ORDER BY created_at ASC, name ASC')
      .all();
    return rows.map((r) => this._rowToNode(r, false));
  }

  listNodesWithSecrets() {
    const rows = this.db
      .prepare('SELECT * FROM vps_nodes ORDER BY created_at ASC, name ASC')
      .all();
    return rows.map((r) => this._rowToNode(r, true));
  }

  getNode(id) {
    const row = this.db.prepare('SELECT * FROM vps_nodes WHERE id = ?').get(id);
    return this._rowToNode(row, false);
  }

  getNodeWithSecret(id) {
    const row = this.db.prepare('SELECT * FROM vps_nodes WHERE id = ?').get(id);
    return this._rowToNode(row, true);
  }

  createNode(input) {
    const id = input.id || generateId('node');
    const ts = nowIso();
    const name = String(input.name || '').trim();
    if (!name) {
      const err = new Error('Node name is required');
      err.statusCode = 400;
      throw err;
    }

    this.db
      .prepare(`
        INSERT INTO vps_nodes (
          id, name, region, provider, domain, public_ip, tailscale_ip,
          ssh_host, ssh_port, ssh_user,
          monthly_quota_gb, quota_verified, warn_threshold_pct, reset_day,
          upload_bytes, download_bytes, monthly_cost, renewal_date,
          protocol, port, network, tls, udp, flow, sni, fingerprint,
          reality_public_key, reality_short_id, ws_path, ws_host,
          credential_mode, static_credential,
          adapter_type, adapter_endpoint, adapter_inbound_id, adapter_username, adapter_secret,
          enabled, auto_circuit_break, status, latency_ms, last_probed_at, last_reset_month,
          notes, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?
        )
      `)
      .run(
        id,
        name,
        String(input.region || '').trim(),
        String(input.provider || '').trim(),
        String(input.domain || '').trim(),
        String(input.publicIp || '').trim(),
        String(input.tailscaleIp || '').trim(),
        String(input.sshHost || '').trim(),
        Number(input.sshPort ?? 22),
        String(input.sshUser || 'root').trim(),
        Number(input.monthlyQuotaGb ?? 1000),
        input.quotaVerified === false ? 0 : 1,
        Math.min(100, Math.max(1, Number(input.warnThresholdPct ?? 80))),
        Math.min(28, Math.max(1, Number(input.resetDay ?? 1))),
        Math.max(0, Math.round(Number(input.uploadBytes ?? 0))),
        Math.max(0, Math.round(Number(input.downloadBytes ?? 0))),
        String(input.monthlyCost || '').trim(),
        String(input.renewalDate || '').trim(),
        String(input.protocol || 'vless').trim().toLowerCase(),
        Number(input.port ?? 443),
        String(input.network || 'tcp').trim().toLowerCase(),
        input.tls === false ? 0 : 1,
        input.udp === false ? 0 : 1,
        String(input.flow || '').trim(),
        String(input.sni || '').trim(),
        String(input.fingerprint || 'chrome').trim(),
        String(input.realityPublicKey || '').trim(),
        String(input.realityShortId || '').trim(),
        String(input.wsPath || '').trim(),
        String(input.wsHost || '').trim(),
        input.credentialMode === 'per_subscription' ? 'per_subscription' : 'node_static',
        String(input.staticCredential || '').trim(),
        String(input.adapterType || 'manual').trim().toLowerCase(),
        String(input.adapterEndpoint || '').trim(),
        Number(input.adapterInboundId ?? 1),
        String(input.adapterUsername || '').trim(),
        String(input.adapterSecret || ''),
        input.enabled === false ? 0 : 1,
        input.autoCircuitBreak === false ? 0 : 1,
        String(input.status || 'unknown').trim(),
        Math.max(0, Math.round(Number(input.latencyMs ?? 0))),
        String(input.lastProbedAt || ''),
        String(input.lastResetMonth || ''),
        String(input.notes || ''),
        ts,
        ts
      );

    return this.getNode(id);
  }

  updateNode(id, patch = {}) {
    const existing = this.getNodeWithSecret(id);
    if (!existing) return null;

    const map = {
      name: ['name', (v) => String(v).trim()],
      region: ['region', (v) => String(v).trim()],
      provider: ['provider', (v) => String(v).trim()],
      domain: ['domain', (v) => String(v).trim()],
      publicIp: ['public_ip', (v) => String(v).trim()],
      tailscaleIp: ['tailscale_ip', (v) => String(v).trim()],
      sshHost: ['ssh_host', (v) => String(v).trim()],
      sshPort: ['ssh_port', (v) => Number(v || 22)],
      sshUser: ['ssh_user', (v) => String(v).trim()],
      monthlyQuotaGb: ['monthly_quota_gb', (v) => Math.max(0, Number(v || 0))],
      quotaVerified: ['quota_verified', (v) => (v ? 1 : 0)],
      warnThresholdPct: ['warn_threshold_pct', (v) => Math.min(100, Math.max(1, Number(v || 80)))],
      resetDay: ['reset_day', (v) => Math.min(28, Math.max(1, Number(v || 1)))],
      uploadBytes: ['upload_bytes', (v) => Math.max(0, Math.round(Number(v || 0)))],
      downloadBytes: ['download_bytes', (v) => Math.max(0, Math.round(Number(v || 0)))],
      monthlyCost: ['monthly_cost', (v) => String(v).trim()],
      renewalDate: ['renewal_date', (v) => String(v).trim()],
      protocol: ['protocol', (v) => String(v).trim().toLowerCase()],
      port: ['port', (v) => Number(v || 443)],
      network: ['network', (v) => String(v).trim().toLowerCase()],
      tls: ['tls', (v) => (v ? 1 : 0)],
      udp: ['udp', (v) => (v ? 1 : 0)],
      flow: ['flow', (v) => String(v).trim()],
      sni: ['sni', (v) => String(v).trim()],
      fingerprint: ['fingerprint', (v) => String(v).trim()],
      realityPublicKey: ['reality_public_key', (v) => String(v).trim()],
      realityShortId: ['reality_short_id', (v) => String(v).trim()],
      wsPath: ['ws_path', (v) => String(v).trim()],
      wsHost: ['ws_host', (v) => String(v).trim()],
      credentialMode: [
        'credential_mode',
        (v) => (v === 'per_subscription' ? 'per_subscription' : 'node_static'),
      ],
      staticCredential: ['static_credential', (v) => String(v || '').trim()],
      adapterType: ['adapter_type', (v) => String(v).trim().toLowerCase()],
      adapterEndpoint: ['adapter_endpoint', (v) => String(v).trim()],
      adapterInboundId: ['adapter_inbound_id', (v) => Number(v || 1)],
      adapterUsername: ['adapter_username', (v) => String(v || '').trim()],
      adapterSecret: ['adapter_secret', (v) => String(v || '')],
      enabled: ['enabled', (v) => (v ? 1 : 0)],
      autoCircuitBreak: ['auto_circuit_break', (v) => (v ? 1 : 0)],
      status: ['status', (v) => String(v).trim()],
      latencyMs: ['latency_ms', (v) => Math.max(0, Math.round(Number(v || 0)))],
      lastProbedAt: ['last_probed_at', (v) => String(v || '')],
      lastResetMonth: ['last_reset_month', (v) => String(v || '')],
      notes: ['notes', (v) => String(v ?? '')],
    };

    const sets = [];
    const params = [];
    for (const [key, [col, transform]] of Object.entries(map)) {
      if (patch[key] !== undefined) {
        // Keep existing secrets if empty string was accidentally passed unless clear flag is set
        if (key === 'staticCredential' && patch[key] === '' && !patch.clearStaticCredential) {
          continue;
        }
        if (key === 'adapterSecret' && patch[key] === '' && !patch.clearAdapterSecret) {
          continue;
        }
        sets.push(`${col} = ?`);
        params.push(transform(patch[key]));
      }
    }

    if (patch.clearStaticCredential) {
      sets.push('static_credential = ?');
      params.push('');
    }
    if (patch.clearAdapterSecret) {
      sets.push('adapter_secret = ?');
      params.push('');
    }

    if (sets.length === 0) return this.getNode(id);

    sets.push('updated_at = ?');
    params.push(nowIso());
    params.push(id);

    this.db.prepare(`UPDATE vps_nodes SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getNode(id);
  }

  deleteNode(id) {
    const existing = this.getNode(id);
    if (!existing) return false;

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM vps_nodes WHERE id = ?').run(id);
      const subs = this.db.prepare('SELECT id, node_ids_json FROM subscriptions').all();
      const updateSub = this.db.prepare(
        'UPDATE subscriptions SET node_ids_json = ?, updated_at = ? WHERE id = ?'
      );
      const ts = nowIso();
      for (const sub of subs) {
        const list = parseJsonArray(sub.node_ids_json);
        if (list.includes(id)) {
          const next = list.filter((nid) => nid !== id);
          updateSub.run(JSON.stringify(next), ts, sub.id);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return true;
  }

  // ==================== Subscriptions ====================

  _rowToSubscription(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email || '',
      token: row.token,
      uuid: row.uuid,
      status: row.status || 'active',
      quotaBytes: Number(row.quota_bytes || 0),
      uploadBytes: Number(row.upload_bytes || 0),
      downloadBytes: Number(row.download_bytes || 0),
      expireAt: row.expire_at || null,
      nodeIds: parseJsonArray(row.node_ids_json),
      ruleTemplate: row.rule_template || 'standard',
      pullCount: Number(row.pull_count || 0),
      lastPullAt: row.last_pull_at || null,
      revokedAt: row.revoked_at || null,
      notes: row.notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSubscriptions() {
    const rows = this.db
      .prepare('SELECT * FROM subscriptions ORDER BY created_at ASC, name ASC')
      .all();
    return rows.map((r) => this._rowToSubscription(r));
  }

  getSubscription(id) {
    const row = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
    return this._rowToSubscription(row);
  }

  getSubscriptionByToken(token) {
    if (!token) return null;
    const row = this.db.prepare('SELECT * FROM subscriptions WHERE token = ?').get(token);
    return this._rowToSubscription(row);
  }

  getSubscriptionByEmail(email) {
    if (!email) return null;
    const row = this.db
      .prepare('SELECT * FROM subscriptions WHERE lower(email) = lower(?)')
      .get(String(email).trim());
    return this._rowToSubscription(row);
  }

  createSubscription(input) {
    const id = input.id || generateId('sub');
    const ts = nowIso();
    const name = String(input.name || '').trim();
    if (!name) {
      const err = new Error('Subscription name is required');
      err.statusCode = 400;
      throw err;
    }
    const token = String(input.token || generateToken(24));
    const uuid = String(input.uuid || crypto.randomUUID());
    const quotaBytes =
      input.quotaBytes !== undefined
        ? Math.max(0, Math.round(Number(input.quotaBytes)))
        : input.quotaGb !== undefined
          ? Math.max(0, Math.round(Number(input.quotaGb) * 1024 ** 3))
          : 500 * 1024 ** 3;
    const nodeIds = Array.isArray(input.nodeIds) ? input.nodeIds.map(String) : [];

    this.db
      .prepare(`
        INSERT INTO subscriptions (
          id, name, email, token, uuid, status,
          quota_bytes, upload_bytes, download_bytes,
          expire_at, node_ids_json, rule_template,
          pull_count, last_pull_at, revoked_at, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        name,
        String(input.email || '').trim(),
        token,
        uuid,
        String(input.status || 'active'),
        quotaBytes,
        Math.max(0, Math.round(Number(input.uploadBytes ?? 0))),
        Math.max(0, Math.round(Number(input.downloadBytes ?? 0))),
        input.expireAt || null,
        JSON.stringify(nodeIds),
        input.ruleTemplate === 'minimal' ? 'minimal' : 'standard',
        Math.max(0, Math.round(Number(input.pullCount ?? 0))),
        input.lastPullAt || null,
        input.revokedAt || null,
        String(input.notes || ''),
        ts,
        ts
      );

    return this.getSubscription(id);
  }

  updateSubscription(id, patch = {}) {
    const existing = this.getSubscription(id);
    if (!existing) return null;

    const sets = [];
    const params = [];

    if (patch.name !== undefined) {
      sets.push('name = ?');
      params.push(String(patch.name).trim());
    }
    if (patch.email !== undefined) {
      sets.push('email = ?');
      params.push(String(patch.email).trim());
    }
    if (patch.token !== undefined) {
      sets.push('token = ?');
      params.push(String(patch.token).trim());
    }
    if (patch.uuid !== undefined) {
      sets.push('uuid = ?');
      params.push(String(patch.uuid).trim());
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(String(patch.status).trim());
    }
    if (patch.quotaBytes !== undefined) {
      sets.push('quota_bytes = ?');
      params.push(Math.max(0, Math.round(Number(patch.quotaBytes))));
    } else if (patch.quotaGb !== undefined) {
      sets.push('quota_bytes = ?');
      params.push(Math.max(0, Math.round(Number(patch.quotaGb) * 1024 ** 3)));
    }
    if (patch.uploadBytes !== undefined) {
      sets.push('upload_bytes = ?');
      params.push(Math.max(0, Math.round(Number(patch.uploadBytes))));
    }
    if (patch.downloadBytes !== undefined) {
      sets.push('download_bytes = ?');
      params.push(Math.max(0, Math.round(Number(patch.downloadBytes))));
    }
    if (patch.expireAt !== undefined) {
      sets.push('expire_at = ?');
      params.push(patch.expireAt || null);
    }
    if (patch.nodeIds !== undefined) {
      sets.push('node_ids_json = ?');
      params.push(JSON.stringify(Array.isArray(patch.nodeIds) ? patch.nodeIds.map(String) : []));
    }
    if (patch.ruleTemplate !== undefined) {
      sets.push('rule_template = ?');
      params.push(patch.ruleTemplate === 'minimal' ? 'minimal' : 'standard');
    }
    if (patch.pullCount !== undefined) {
      sets.push('pull_count = ?');
      params.push(Math.max(0, Math.round(Number(patch.pullCount))));
    }
    if (patch.lastPullAt !== undefined) {
      sets.push('last_pull_at = ?');
      params.push(patch.lastPullAt || null);
    }
    if (patch.revokedAt !== undefined) {
      sets.push('revoked_at = ?');
      params.push(patch.revokedAt || null);
    }
    if (patch.notes !== undefined) {
      sets.push('notes = ?');
      params.push(String(patch.notes ?? ''));
    }

    if (sets.length === 0) return existing;

    sets.push('updated_at = ?');
    params.push(nowIso());
    params.push(id);

    this.db.prepare(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getSubscription(id);
  }

  deleteSubscription(id) {
    const res = this.db.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
    return res.changes > 0;
  }

  recordSubscriptionPull(id) {
    const ts = nowIso();
    this.db
      .prepare(
        'UPDATE subscriptions SET pull_count = pull_count + 1, last_pull_at = ?, updated_at = ? WHERE id = ?'
      )
      .run(ts, ts, id);
    return this.getSubscription(id);
  }

  // ==================== Traffic Samples ====================

  recordTrafficDelta(uploadBytes = 0, downloadBytes = 0) {
    const up = Math.max(0, Math.round(Number(uploadBytes || 0)));
    const down = Math.max(0, Math.round(Number(downloadBytes || 0)));
    if (up === 0 && down === 0) return;

    const now = new Date();
    const hourLabel = `${String(now.getHours()).padStart(2, '0')}:00`;
    const ts = now.toISOString();

    this.db
      .prepare(`
        UPDATE traffic_samples
        SET upload_bytes = upload_bytes + ?, download_bytes = download_bytes + ?, updated_at = ?
        WHERE bucket_type = 'h24' AND bucket_label = ?
      `)
      .run(up, down, ts, hourLabel);

    this.db
      .prepare(`
        UPDATE traffic_samples
        SET upload_bytes = upload_bytes + ?, download_bytes = download_bytes + ?, updated_at = ?
        WHERE bucket_type = 'd7' AND bucket_label = 'Day 7'
      `)
      .run(up, down, ts);
  }

  getTrafficSeries() {
    const rows = this.db
      .prepare(
        'SELECT bucket_type, bucket_label, upload_bytes, download_bytes FROM traffic_samples ORDER BY sort_order ASC'
      )
      .all();

    const h24 = [];
    const d7 = [];
    for (const r of rows) {
      const uploadBytes = Number(r.upload_bytes || 0);
      const downloadBytes = Number(r.download_bytes || 0);
      const item = {
        label: r.bucket_label,
        uploadBytes,
        downloadBytes,
        totalBytes: uploadBytes + downloadBytes,
      };
      if (r.bucket_type === 'h24') h24.push(item);
      else if (r.bucket_type === 'd7') d7.push(item);
    }
    return { h24, d7 };
  }

  // ==================== Audit Logs ====================

  addAudit({ actor = 'system', module = 'system', action = '', target = '', detail = '', status = 'ok' }) {
    const ts = nowIso();
    this.db
      .prepare(`
        INSERT INTO audit_logs (created_at, actor, module, action, target, detail, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        ts,
        String(actor || 'system'),
        String(module || 'system'),
        String(action || ''),
        String(target || ''),
        String(detail || ''),
        status === 'error' ? 'error' : 'ok'
      );
  }

  listAudits({ limit = 50, module = '' } = {}) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit || 50)));
    let rows;
    if (module) {
      rows = this.db
        .prepare(
          'SELECT * FROM audit_logs WHERE module = ? ORDER BY id DESC LIMIT ?'
        )
        .all(String(module), safeLimit);
    } else {
      rows = this.db
        .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
        .all(safeLimit);
    }
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      actor: r.actor,
      module: r.module,
      action: r.action,
      target: r.target,
      detail: r.detail,
      status: r.status,
    }));
  }

  // ==================== Settings ====================

  getSettings() {
    const rows = this.db.prepare('SELECT key, value_json FROM settings').all();
    const out = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value_json);
      } catch {
        out[r.key] = r.value_json;
      }
    }
    return out;
  }

  updateSettings(patch = {}) {
    const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value_json) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
    `);
    for (const [key, val] of Object.entries(patch)) {
      if (!allowed.has(key)) continue;
      upsert.run(key, JSON.stringify(val));
    }
    return this.getSettings();
  }
}
