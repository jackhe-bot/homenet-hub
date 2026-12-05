import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isValidHttpUrl } from './http-utils.mjs';
import { BUILTIN_RULE_TEMPLATES, PRIVATE_DIRECT_CIDRS, normalizeRuleTemplate, normalizeRuleGroup, composeTemplateGroups } from './rule-templates.mjs';

const SAFE_DIRECT_DOMAIN_RE = /^[a-z0-9*._-]{1,253}$/i;
const GATEWAY_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const GATEWAY_AUTH_MODES = new Set(['gateway', 'oidc', 'direct']);

export const PERSONAL_LEDGER_KINDS = ['lend', 'collect', 'borrow', 'repay', 'gift_out', 'gift_in'];
export const PERSONAL_LEDGER_CHANNELS = ['云闪付', '微信', '支付宝', '银行卡', '现金', '转账', '红包', '其他'];
export const PERSONAL_ATTACHMENT_MODULES = ['notes', 'ledger'];

const PERSONAL_LEDGER_KIND_SET = new Set(PERSONAL_LEDGER_KINDS);
const PERSONAL_LEDGER_CHANNEL_SET = new Set(PERSONAL_LEDGER_CHANNELS);
const PERSONAL_ATTACHMENT_MODULE_SET = new Set(PERSONAL_ATTACHMENT_MODULES);
const PERSONAL_MAX_CENTS = 100_000_000_000; // 10亿人民币（分）

function makeHttpError(statusCode, message, extra = undefined) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (extra && typeof extra === 'object') {
    err.extra = extra;
  }
  return err;
}

function normalizePersonalOccurredAt(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return nowIso();
  }
  const str = String(raw).trim();
  if (/[\x00-\x1f\x7f]/.test(str) || str.length > 64) {
    throw makeHttpError(400, 'occurredAt 时间格式无效');
  }
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(str)) {
    const parsed = Date.parse(str.includes('T') || str.includes(' ') ? str.replace(' ', 'T') : `${str}T00:00:00Z`);
    if (Number.isFinite(parsed)) {
      return str;
    }
  }
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) {
    throw makeHttpError(400, 'occurredAt 时间格式无效');
  }
  return new Date(parsed).toISOString();
}

function normalizePersonalLedgerDate(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return nowIso().slice(0, 10);
  }
  const str = String(raw).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})(?:$|T| )/);
  if (!match) {
    throw makeHttpError(400, '日期格式必须为 YYYY-MM-DD');
  }
  const datePart = match[1];
  const parsed = Date.parse(`${datePart}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== datePart) {
    throw makeHttpError(400, '无效的日期值');
  }
  return datePart;
}

function normalizePersonalImages(raw, maxCount) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw makeHttpError(400, 'images 必须为数组');
  }
  const out = [];
  for (const item of raw) {
    let val = '';
    if (typeof item === 'string') {
      val = item.trim();
    } else if (item && typeof item === 'object') {
      val = String(item.url ?? item.id ?? '').trim();
    } else {
      throw makeHttpError(400, 'images 元素必须为字符串或附件对象');
    }
    if (!val) continue;
    if (/[\x00-\x1f\x7f]/.test(val) || val.length > 512) {
      throw makeHttpError(400, '图片引用格式无效');
    }
    out.push(val);
  }
  if (out.length > maxCount) {
    throw makeHttpError(400, `最多只能附带 ${maxCount} 张图片`);
  }
  return out;
}

function normalizeCentsAmount(raw) {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0 || raw > PERSONAL_MAX_CENTS) {
    throw makeHttpError(400, '金额必须为正整数（单位：分）');
  }
  return raw;
}

function normalizeLedgerChannel(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return '其他';
  }
  const ch = String(raw).trim();
  if (!PERSONAL_LEDGER_CHANNEL_SET.has(ch)) {
    throw makeHttpError(400, `无效的交易渠道，允许值: ${PERSONAL_LEDGER_CHANNELS.join('、')}`);
  }
  return ch;
}

function normalizeGatewayDomain(raw) {
  const domain = String(raw ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!domain || domain.length > 253) return '';
  if (/^\d+(?:\.\d+)+$/.test(domain)) return '';
  if (!GATEWAY_DOMAIN_RE.test(domain)) return '';
  return domain;
}

function normalizeGatewayUpstreamUrl(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  if (/[\x00-\x1f\x7f\s]/.test(str)) return null;
  try {
    const u = new URL(str);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    if (u.username || u.password) return null;
    return str.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const DEFAULT_SETTINGS = {
  baseUrl: '',
  siteName: 'HomeNet Hub',
  profileUpdateInterval: 12,
  autoCircuitBreak: true,
  blockedSubBehavior: 'reject', // 'reject' (403) | 'notice' (200 placeholder yaml)
  sendUserInfoHeader: true,
  probeIntervalMin: 15,
  deviceWindowHours: 24,
  openluckyPublicUrl: '',
  headplanePublicUrl: '',
  customDirectDomains: [],
  defaultRuleTemplate: 'standard',
  certAutoRenewEnabled: true,
  certRenewBeforeDays: 15,
  logRetentionDays: 7,
};

function normalizeMaxDevices(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1000, Math.round(n));
}

export function maskSecret(value) {
  const str = String(value || '').trim();
  if (!str) return '';
  if (str.length <= 8) return '****';
  return `${str.slice(0, 4)}****${str.slice(-4)}`;
}

export function maskPveApiToken(value) {
  const str = String(value || '').trim();
  if (!str) return '';
  const eq = str.indexOf('=');
  if (eq > 0) {
    return `${str.slice(0, eq)}=****`;
  }
  return maskSecret(str);
}

function normalizeProtectedVmids(input) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,;\s]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const s = String(item ?? '').trim();
    if (!/^\d+$/.test(s)) continue;
    const n = Number.parseInt(s, 10);
    if (Number.isInteger(n) && n >= 100 && n <= 999999999 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function formatProtectedVmids(input) {
  return normalizeProtectedVmids(input).join(',');
}

function normalizeVmIpHints(input) {
  const out = {};
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input)) {
      const idStr = String(k ?? '').trim();
      const ipStr = String(v ?? '').trim();
      if (!/^\d+$/.test(idStr) || !ipStr || /[\x00-\x1f\x7f\s]/.test(ipStr)) continue;
      const vmid = Number.parseInt(idStr, 10);
      if (vmid >= 100 && vmid <= 999999999) {
        out[String(vmid)] = ipStr.slice(0, 64);
      }
    }
    return out;
  }
  if (typeof input === 'string') {
    for (const part of input.split(',')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const idStr = trimmed.slice(0, eq).trim();
      const ipStr = trimmed.slice(eq + 1).trim();
      if (!/^\d+$/.test(idStr) || !ipStr || /[\x00-\x1f\x7f\s]/.test(ipStr)) continue;
      const vmid = Number.parseInt(idStr, 10);
      if (vmid >= 100 && vmid <= 999999999) {
        out[String(vmid)] = ipStr.slice(0, 64);
      }
    }
  }
  return out;
}

function formatVmIpHints(input) {
  return Object.entries(normalizeVmIpHints(input))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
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
        max_devices INTEGER NOT NULL DEFAULT 0,
        pull_count INTEGER NOT NULL DEFAULT 0,
        last_pull_at TEXT,
        revoked_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sub_token ON subscriptions(token);

      CREATE TABLE IF NOT EXISTS subscription_devices (
        id TEXT PRIMARY KEY,
        subscription_id TEXT NOT NULL,
        device_fingerprint TEXT NOT NULL,
        device_name TEXT NOT NULL DEFAULT '',
        client_app TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        pull_count INTEGER NOT NULL DEFAULT 1,
        revoked INTEGER NOT NULL DEFAULT 0,
        UNIQUE(subscription_id, device_fingerprint),
        FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sub_devices_sub ON subscription_devices(subscription_id, last_seen_at DESC);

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

      CREATE TABLE IF NOT EXISTS security_events (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        category TEXT NOT NULL,
        source TEXT NOT NULL,
        severity TEXT NOT NULL,
        host TEXT NOT NULL DEFAULT '',
        listener TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL DEFAULT '',
        path TEXT NOT NULL DEFAULT '',
        status_code INTEGER NOT NULL DEFAULT 0,
        client_ip TEXT NOT NULL DEFAULT '',
        duration_ms REAL NOT NULL DEFAULT 0,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        retention_tier TEXT NOT NULL DEFAULT 'standard',
        pinned INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_sec_events_time ON security_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sec_events_cat ON security_events(category, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sec_events_ret ON security_events(retention_tier, pinned, created_at);

      CREATE TABLE IF NOT EXISTS rule_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'direct',
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rule_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        base_template TEXT NOT NULL DEFAULT 'standard',
        direct_domains_json TEXT NOT NULL DEFAULT '[]',
        direct_cidrs_json TEXT NOT NULL DEFAULT '[]',
        group_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pve_hosts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        api_token TEXT NOT NULL DEFAULT '',
        tls_insecure INTEGER NOT NULL DEFAULT 0,
        public_url TEXT NOT NULL DEFAULT '',
        protected_vmids TEXT NOT NULL DEFAULT '',
        vm_ip_hints TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gateway_routes (
        domain TEXT PRIMARY KEY COLLATE NOCASE,
        service_name TEXT NOT NULL DEFAULT '',
        upstream_url TEXT NOT NULL DEFAULT '',
        auth_mode TEXT NOT NULL DEFAULT 'direct',
        tls_insecure INTEGER NOT NULL DEFAULT 0,
        use_lan_autologin INTEGER NOT NULL DEFAULT 0,
        icon TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS personal_notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        occurred_at TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        images_json TEXT NOT NULL DEFAULT '[]',
        archived_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_personal_notes_occurred ON personal_notes(occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_personal_notes_status ON personal_notes(deleted_at, archived_at, occurred_at DESC);

      CREATE TABLE IF NOT EXISTS personal_ledger_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_kind TEXT NOT NULL DEFAULT 'lend',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS personal_ledger_groups (
        id TEXT PRIMARY KEY,
        person TEXT NOT NULL,
        name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        member_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_personal_ledger_groups_person ON personal_ledger_groups(person);

      CREATE TABLE IF NOT EXISTS personal_ledger_group_payments (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        person TEXT NOT NULL,
        amount INTEGER NOT NULL,
        date TEXT NOT NULL DEFAULT '',
        channel TEXT NOT NULL DEFAULT '其他',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        revoked_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_personal_ledger_gp_group ON personal_ledger_group_payments(group_id);

      CREATE TABLE IF NOT EXISTS personal_ledger_entries (
        id TEXT PRIMARY KEY,
        person TEXT NOT NULL,
        kind TEXT NOT NULL,
        amount INTEGER NOT NULL,
        date TEXT NOT NULL DEFAULT '',
        channel TEXT NOT NULL DEFAULT '其他',
        note TEXT NOT NULL DEFAULT '',
        images_json TEXT NOT NULL DEFAULT '[]',
        parent_id TEXT NOT NULL DEFAULT '',
        category_id TEXT NOT NULL DEFAULT '',
        group_id TEXT NOT NULL DEFAULT '',
        group_payment_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_personal_ledger_entries_person ON personal_ledger_entries(person);
      CREATE INDEX IF NOT EXISTS idx_personal_ledger_entries_date ON personal_ledger_entries(date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_personal_ledger_entries_group ON personal_ledger_entries(group_id);
      CREATE INDEX IF NOT EXISTS idx_personal_ledger_entries_gp ON personal_ledger_entries(group_payment_id);
      CREATE INDEX IF NOT EXISTS idx_personal_ledger_entries_parent ON personal_ledger_entries(parent_id);

      CREATE TABLE IF NOT EXISTS personal_attachments (
        id TEXT PRIMARY KEY,
        module TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_relpath TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_personal_attachments_module ON personal_attachments(module);

      CREATE TABLE IF NOT EXISTS personal_security (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.db.exec("CREATE TABLE IF NOT EXISTS security_event_clear_marks (dedupe_hash TEXT PRIMARY KEY, cleared_at TEXT NOT NULL)");
    const eventCols = this.db.prepare('PRAGMA table_info(security_events)').all();
    for (const name of ['cleared_at', 'cleared_by', 'clear_reason']) {
      if (!eventCols.some(c => c.name === name)) this.db.exec(`ALTER TABLE security_events ADD COLUMN ${name} TEXT NOT NULL DEFAULT '';`);
    }

    // Smooth online migration for existing databases missing max_devices
    const subCols = this.db.prepare('PRAGMA table_info(subscriptions)').all();
    if (!subCols.some((c) => c.name === 'max_devices')) {
      this.db.exec('ALTER TABLE subscriptions ADD COLUMN max_devices INTEGER NOT NULL DEFAULT 0;');
    }
    if (!this.db.prepare('PRAGMA table_info(rule_templates)').all().some((column) => column.name === 'group_ids_json')) {
      this.db.exec("ALTER TABLE rule_templates ADD COLUMN group_ids_json TEXT NOT NULL DEFAULT '[]';");
    }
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
        maxDevices: 3,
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
        maxDevices: 2,
        notes: 'Demo mobile subscription',
      });

      // Seed sanitized demo tracked devices (RFC 5737 TEST-NET IPs only)
      this.recordOrCheckSubscriptionDevice('sub_main_demo', {
        fingerprint: 'demo-clash-verge-mac',
        deviceName: 'MacBook Pro · Clash Verge',
        clientApp: 'Clash Verge',
        ip: '198.51.100.42',
        userAgent: 'clash-verge/v2.0.0',
      });
      this.recordOrCheckSubscriptionDevice('sub_main_demo', {
        fingerprint: 'demo-shadowrocket-ios',
        deviceName: 'iPhone · Shadowrocket',
        clientApp: 'Shadowrocket',
        ip: '203.0.113.28',
        userAgent: 'Shadowrocket/2260',
      });
      this.recordOrCheckSubscriptionDevice('sub_mobile_demo', {
        fingerprint: 'demo-flclash-android',
        deviceName: 'Android · FlClash',
        clientApp: 'FlClash',
        ip: '192.0.2.55',
        userAgent: 'FlClash/v0.8.0',
      });
    }

    this._seedDemoSecurityEventsIfEmpty();

    this.addAudit({
      actor: 'system',
      module: 'system',
      action: 'demo_seed',
      target: 'database',
      detail: 'Seeded sanitized demo nodes, subscriptions, security events, and traffic curves',
      status: 'ok',
    });
  }

  _seedDemoSecurityEventsIfEmpty() {
    const cnt = this.db.prepare('SELECT COUNT(*) AS cnt FROM security_events').get().cnt;
    if (cnt > 0) return;

    const now = Date.now();
    const agoMin = (m) => new Date(now - m * 60 * 1000).toISOString();
    const agoHour = (h) => new Date(now - h * 3600 * 1000).toISOString();
    const agoDay = (d) => new Date(now - d * 86400 * 1000).toISOString();

    const demoEvents = [
      {
        id: 'evt_demo_waf_sqli',
        dedupeKey: 'demo:waf:sqli:ai.example.com',
        createdAt: agoMin(25),
        category: 'attack',
        source: 'waf',
        severity: 'danger',
        host: 'ai.example.com',
        listener: 'default',
        method: 'GET',
        path: '/api/v1/chat?id=1%20UNION%20SELECT%201,2',
        statusCode: 403,
        clientIp: '198.51.100.88',
        durationMs: 4.2,
        title: 'WAF 拦截 SQL 注入尝试 (CRS 942100)',
        detail: 'ModSecurity OWASP CRS 命中 SQL Injection 规则 942100，已在边缘网关阻断并返回 HTTP 403。',
        retentionTier: 'permanent',
      },
      {
        id: 'evt_demo_waf_env',
        dedupeKey: 'demo:waf:probe:edge.example.com',
        createdAt: agoHour(2),
        category: 'attack',
        source: 'waf',
        severity: 'danger',
        host: 'edge.example.com',
        listener: 'default',
        method: 'GET',
        path: '/.env.production',
        statusCode: 403,
        clientIp: '203.0.113.45',
        durationMs: 2.1,
        title: 'WAF 拦截敏感路径探测 (.env)',
        detail: 'ModSecurity OWASP CRS 命中敏感文件访问规则 930130，自动阻断恶意扫描。',
        retentionTier: 'permanent',
      },
      {
        id: 'evt_demo_waf_archive_10d',
        dedupeKey: 'demo:waf:traversal:media.example.com:10d',
        createdAt: agoDay(10),
        category: 'attack',
        source: 'waf',
        severity: 'danger',
        host: 'media.example.com',
        listener: 'default',
        method: 'POST',
        path: '/cgi-bin/..%2f..%2fetc/passwd',
        statusCode: 403,
        clientIp: '192.0.2.91',
        durationMs: 3.6,
        title: 'WAF 拦截路径遍历攻击 (10天前永久归档)',
        detail: 'ModSecurity OWASP CRS 命中路径穿越规则 930100。该记录已超过 7 天滚动周期，按攻击留存策略永久保留。',
        retentionTier: 'permanent',
      },
      {
        id: 'evt_demo_auth_bruteforce',
        dedupeKey: 'demo:auth:bruteforce:hub.example.com',
        createdAt: agoHour(3),
        category: 'attack',
        source: 'auth',
        severity: 'danger',
        host: 'hub.example.com',
        listener: 'default',
        method: 'POST',
        path: '/api/auth/login',
        statusCode: 429,
        clientIp: '198.51.100.201',
        durationMs: 1.8,
        title: '登录暴破触发 IP 限速拦截 (429)',
        detail: '来源 IP 在 15 分钟内连续密码错误达到限速阈值，已触发防爆破拦截并永久归档。',
        retentionTier: 'permanent',
      },
      {
        id: 'evt_demo_proxy_502',
        dedupeKey: 'demo:proxy:502:nas.example.com',
        createdAt: agoMin(42),
        category: 'proxy_error',
        source: 'openlucky',
        severity: 'danger',
        host: 'nas.example.com',
        listener: 'default',
        method: 'GET',
        path: '/webapi/entry.cgi',
        statusCode: 502,
        clientIp: '203.0.113.18',
        durationMs: 128.5,
        title: '反代上游连接拒绝 (HTTP 502)',
        detail: 'OpenLucky 转发至内网后端 10.0.0.20:5000 失败 (connection refused)，请检查目标服务存活状态。',
        retentionTier: 'standard',
      },
      {
        id: 'evt_demo_proxy_504',
        dedupeKey: 'demo:proxy:504:ai.example.com',
        createdAt: agoHour(5),
        category: 'proxy_error',
        source: 'openlucky',
        severity: 'warn',
        host: 'ai.example.com',
        listener: 'default',
        method: 'POST',
        path: '/api/v1/completions',
        statusCode: 504,
        clientIp: '198.51.100.64',
        durationMs: 60012,
        title: '反代上游响应超时 (HTTP 504)',
        detail: '后端服务在 60s response_timeout 窗口内未返回响应头，网关已终止本次连接。',
        retentionTier: 'standard',
      },
      {
        id: 'evt_demo_sub_limit',
        dedupeKey: 'demo:sub:device_limit:sub_main_demo',
        createdAt: agoHour(6),
        category: 'sub_limit',
        source: 'sub',
        severity: 'warn',
        host: '主力设备订阅',
        listener: 'default',
        method: 'GET',
        path: '/sub/[redacted]',
        statusCode: 403,
        clientIp: '192.0.2.77',
        durationMs: 3.4,
        title: '订阅设备并发数超限拦截 (403)',
        detail: '订阅「主力设备订阅」活跃设备已达上限 (3/3)，新设备 FlClash 拉取请求已被风控阻断。',
        retentionTier: 'standard',
      },
      {
        id: 'evt_demo_vps_offline',
        dedupeKey: 'demo:vps:offline:node_jp_demo',
        createdAt: agoHour(9),
        category: 'vps_offline',
        source: 'vps',
        severity: 'danger',
        host: 'jp.example.com',
        listener: 'udp',
        method: 'PROBE',
        path: 'hysteria2://jp.example.com:8443',
        statusCode: 0,
        clientIp: '192.0.2.10',
        durationMs: 3500,
        title: 'VPS 节点探针掉线告警: JP-Demo',
        detail: '节点 JP-Demo (jp.example.com:8443) TCP 连通性探针超时 (3500ms)，状态已标记为 offline。',
        retentionTier: 'standard',
      },
    ];

    for (const evt of demoEvents) {
      this.recordSecurityEvent(evt);
    }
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
    const adapterEndpoint = String(input.adapterEndpoint || '').trim();
    if (adapterEndpoint && !isValidHttpUrl(adapterEndpoint, { allowEmpty: false })) {
      const err = new Error('adapterEndpoint must be a valid http:// or https:// URL');
      err.statusCode = 400;
      throw err;
    }
    const portNum = Number(input.port ?? 443);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      const err = new Error('Node port must be an integer between 1 and 65535');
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

    if (patch.adapterEndpoint !== undefined) {
      const ep = String(patch.adapterEndpoint || '').trim();
      if (ep && !isValidHttpUrl(ep, { allowEmpty: false })) {
        const err = new Error('adapterEndpoint must be a valid http:// or https:// URL');
        err.statusCode = 400;
        throw err;
      }
    }
    if (patch.port !== undefined) {
      const p = Number(patch.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        const err = new Error('Node port must be an integer between 1 and 65535');
        err.statusCode = 400;
        throw err;
      }
    }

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

  _getDeviceWindowHours() {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = 'deviceWindowHours'").get();
    if (!row) return DEFAULT_SETTINGS.deviceWindowHours;
    try {
      const n = Number(JSON.parse(row.value_json));
      if (!Number.isFinite(n) || n < 0) return DEFAULT_SETTINGS.deviceWindowHours;
      return Math.min(720, Math.round(n));
    } catch {
      return DEFAULT_SETTINGS.deviceWindowHours;
    }
  }

  _isDeviceActive(row, windowHours, nowMs = Date.now()) {
    if (!row || Number(row.revoked || 0) !== 0) return false;
    if (windowHours <= 0) return true;
    const seenMs = Date.parse(row.last_seen_at || '');
    if (!Number.isFinite(seenMs)) return false;
    return seenMs >= nowMs - windowHours * 3600 * 1000;
  }

  countActiveSubscriptionDevices(subscriptionId, windowHours = this._getDeviceWindowHours(), nowMs = Date.now()) {
    if (windowHours <= 0) {
      return Number(
        this.db
          .prepare('SELECT COUNT(*) AS cnt FROM subscription_devices WHERE subscription_id = ? AND revoked = 0')
          .get(subscriptionId)?.cnt || 0
      );
    }
    const cutoffIso = new Date(nowMs - windowHours * 3600 * 1000).toISOString();
    return Number(
      this.db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM subscription_devices WHERE subscription_id = ? AND revoked = 0 AND last_seen_at >= ?'
        )
        .get(subscriptionId, cutoffIso)?.cnt || 0
    );
  }

  _getActiveDeviceCountsMap() {
    const windowHours = this._getDeviceWindowHours();
    let rows;
    if (windowHours <= 0) {
      rows = this.db
        .prepare(
          'SELECT subscription_id, COUNT(*) AS cnt FROM subscription_devices WHERE revoked = 0 GROUP BY subscription_id'
        )
        .all();
    } else {
      const cutoffIso = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
      rows = this.db
        .prepare(
          'SELECT subscription_id, COUNT(*) AS cnt FROM subscription_devices WHERE revoked = 0 AND last_seen_at >= ? GROUP BY subscription_id'
        )
        .all(cutoffIso);
    }
    const map = new Map();
    for (const r of rows) {
      map.set(r.subscription_id, Number(r.cnt || 0));
    }
    return map;
  }

  _rowToSubscription(row, activeDeviceCount = null) {
    if (!row) return null;
    const activeCount =
      activeDeviceCount !== null
        ? Number(activeDeviceCount)
        : this.countActiveSubscriptionDevices(row.id);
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
      maxDevices: Number(row.max_devices || 0),
      activeDeviceCount: activeCount,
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
    const countsMap = this._getActiveDeviceCountsMap();
    return rows.map((r) => this._rowToSubscription(r, countsMap.get(r.id) || 0));
  }

  getSubscription(id) {
    const row = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
    return this._rowToSubscription(row);
  }

  getSubscriptionById(id) {
    return this.getSubscription(id);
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

  listRuleTemplates() {
    const siteDomains = this.getSettings().customDirectDomains || [];
    const counts = new Map(this.db.prepare('SELECT rule_template, COUNT(*) n FROM subscriptions GROUP BY rule_template').all().map((row) => [row.rule_template, Number(row.n)]));
    const builtins = BUILTIN_RULE_TEMPLATES.map((item) => ({ ...item, directDomains: siteDomains, directCidrs: [], privateCidrs: PRIVATE_DIRECT_CIDRS, inUseCount: counts.get(item.id) || 0 }));
    const groups = this.listRuleGroups();
    const custom = this.db.prepare('SELECT * FROM rule_templates ORDER BY created_at, id').all().map((row) => composeTemplateGroups({
      id: row.id, name: row.name, description: row.description, baseTemplate: row.base_template,
      directDomains: parseJsonArray(row.direct_domains_json), directCidrs: parseJsonArray(row.direct_cidrs_json),
      groupIds: parseJsonArray(row.group_ids_json),
      builtin: false, privateCidrs: PRIVATE_DIRECT_CIDRS, inUseCount: counts.get(row.id) || 0,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }, groups));
    return [...builtins, ...custom];
  }

  getRuleTemplate(id) {
    return this.listRuleTemplates().find((item) => item.id === String(id)) || null;
  }

  requireRuleTemplate(id) {
    const template = this.getRuleTemplate(id);
    if (!template) throw Object.assign(new Error('所选规则模板不存在，请刷新后重新选择'), { statusCode: 400 });
    return template.id;
  }

  createRuleTemplate(input) {
    const value = normalizeRuleTemplate(input);
    composeTemplateGroups(value, this.listRuleGroups());
    if (this.listRuleTemplates().some((item) => item.name.toLowerCase() === value.name.toLowerCase())) {
      throw Object.assign(new Error('模板名称已存在，请换一个名称'), { statusCode: 409 });
    }
    const id = generateId('tpl'), ts = nowIso();
    this.db.prepare('INSERT INTO rule_templates (id,name,description,base_template,direct_domains_json,direct_cidrs_json,group_ids_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, value.name, value.description, value.baseTemplate, JSON.stringify(value.directDomains), JSON.stringify(value.directCidrs), JSON.stringify(value.groupIds), ts, ts);
    return this.getRuleTemplate(id);
  }

  updateRuleTemplate(id, patch) {
    const before = this.getRuleTemplate(id);
    if (!before) return null;
    if (before.builtin) throw Object.assign(new Error('内置模板不能修改，请复制为新模板'), { statusCode: 409 });
    const stored = this.db.prepare('SELECT * FROM rule_templates WHERE id=?').get(id);
    const value = normalizeRuleTemplate({ ...before, directDomains: parseJsonArray(stored.direct_domains_json), directCidrs: parseJsonArray(stored.direct_cidrs_json), ...patch });
    composeTemplateGroups(value, this.listRuleGroups());
    if (this.listRuleTemplates().some((item) => item.id !== id && item.name.toLowerCase() === value.name.toLowerCase())) {
      throw Object.assign(new Error('模板名称已存在，请换一个名称'), { statusCode: 409 });
    }
    this.db.prepare('UPDATE rule_templates SET name=?,description=?,base_template=?,direct_domains_json=?,direct_cidrs_json=?,group_ids_json=?,updated_at=? WHERE id=?')
      .run(value.name, value.description, value.baseTemplate, JSON.stringify(value.directDomains), JSON.stringify(value.directCidrs), JSON.stringify(value.groupIds), nowIso(), id);
    return this.getRuleTemplate(id);
  }

  deleteRuleTemplate(id) {
    const existing = this.getRuleTemplate(id);
    if (!existing) return false;
    if (existing.builtin || existing.inUseCount > 0 || this.getSettings().defaultRuleTemplate === id) {
      throw Object.assign(new Error('内置、默认或正在使用的模板不能删除，请先切换引用它的订阅和默认模板'), { statusCode: 409 });
    }
    this.db.prepare('DELETE FROM rule_templates WHERE id=?').run(id);
    return true;
  }

  listRuleGroups() {
    const templates = this.db.prepare('SELECT id,group_ids_json FROM rule_templates').all();
    return this.db.prepare('SELECT * FROM rule_groups ORDER BY created_at, id').all().map((row) => ({
      ...JSON.parse(row.content_json), id: row.id, name: row.name, description: row.description, kind: row.kind,
      templateCount: templates.filter((template) => parseJsonArray(template.group_ids_json).includes(row.id)).length,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  }

  getRuleGroup(id) { return this.listRuleGroups().find((item) => item.id === id) || null; }

  _groupValue(input, validatedSources) {
    const value = normalizeRuleGroup(input);
    if (value.kind === 'remote') {
      if (!Array.isArray(validatedSources) || validatedSources.length !== value.remoteSources.length || !validatedSources.every((source) => source.ruleCount > 0 && Number.isFinite(Date.parse(source.checkedAt)))) {
        throw Object.assign(new Error('请先校验全部 GitHub 规则源'), { statusCode: 400 });
      }
      value.remoteSources = validatedSources;
    }
    return value;
  }

  createRuleGroup(input, validatedSources) {
    const value = this._groupValue(input, validatedSources);
    if (this.listRuleGroups().some((item) => item.name.toLowerCase() === value.name.toLowerCase())) throw Object.assign(new Error('规则分组名称已存在'), { statusCode: 409 });
    const id = generateId('grp'), ts = nowIso();
    this.db.prepare('INSERT INTO rule_groups (id,name,description,kind,content_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, value.name, value.description, value.kind, JSON.stringify(value), ts, ts);
    return this.getRuleGroup(id);
  }

  updateRuleGroup(id, patch, validatedSources) {
    const before = this.getRuleGroup(id); if (!before) return null;
    const value = this._groupValue({ ...before, ...patch }, validatedSources);
    if (this.listRuleGroups().some((item) => item.id !== id && item.name.toLowerCase() === value.name.toLowerCase())) throw Object.assign(new Error('规则分组名称已存在'), { statusCode: 409 });
    const groups = this.listRuleGroups().map((item) => item.id === id ? { ...value, id } : item);
    for (const template of this.db.prepare('SELECT * FROM rule_templates').all()) {
      composeTemplateGroups({ groupIds: parseJsonArray(template.group_ids_json) }, groups);
    }
    this.db.prepare('UPDATE rule_groups SET name=?,description=?,kind=?,content_json=?,updated_at=? WHERE id=?').run(value.name, value.description, value.kind, JSON.stringify(value), nowIso(), id);
    return this.getRuleGroup(id);
  }

  deleteRuleGroup(id) {
    const existing = this.getRuleGroup(id); if (!existing) return false;
    if (existing.templateCount) throw Object.assign(new Error('该分组已被模板使用，请先在模板中移除它'), { statusCode: 409 });
    this.db.prepare('DELETE FROM rule_groups WHERE id=?').run(id); return true;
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
    const maxDevices = normalizeMaxDevices(input.maxDevices ?? 0);
    const ruleTemplate = this.requireRuleTemplate(input.ruleTemplate ?? this.getSettings().defaultRuleTemplate ?? 'standard');

    this.db
      .prepare(`
        INSERT INTO subscriptions (
          id, name, email, token, uuid, status,
          quota_bytes, upload_bytes, download_bytes,
          expire_at, node_ids_json, rule_template, max_devices,
          pull_count, last_pull_at, revoked_at, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        ruleTemplate,
        maxDevices,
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
    if (patch.ruleTemplate !== undefined) this.requireRuleTemplate(patch.ruleTemplate);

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
      params.push(String(patch.ruleTemplate));
    }
    if (patch.maxDevices !== undefined) {
      sets.push('max_devices = ?');
      params.push(normalizeMaxDevices(patch.maxDevices));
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

  // ==================== Subscription Devices ====================

  _rowToSubscriptionDevice(row, windowHours, nowMs = Date.now()) {
    if (!row) return null;
    return {
      id: row.id,
      subscriptionId: row.subscription_id,
      deviceFingerprint: row.device_fingerprint,
      deviceName: row.device_name || '',
      clientApp: row.client_app || '',
      ip: row.ip || '',
      userAgent: row.user_agent || '',
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      pullCount: Number(row.pull_count || 0),
      revoked: Boolean(row.revoked),
      active: this._isDeviceActive(row, windowHours, nowMs),
    };
  }

  listSubscriptionDevices(subscriptionId) {
    const windowHours = this._getDeviceWindowHours();
    const nowMs = Date.now();
    const rows = this.db
      .prepare(
        'SELECT * FROM subscription_devices WHERE subscription_id = ? ORDER BY last_seen_at DESC, first_seen_at DESC'
      )
      .all(subscriptionId);
    return rows.map((r) => this._rowToSubscriptionDevice(r, windowHours, nowMs));
  }

  recordOrCheckSubscriptionDevice(
    subscriptionId,
    { fingerprint = '', deviceName = '', clientApp = '', ip = '', userAgent = '' } = {}
  ) {
    const cleanFp = String(fingerprint || '').trim().slice(0, 128) || 'unknown';
    const cleanName = String(deviceName || '').trim().slice(0, 120);
    const cleanApp = String(clientApp || '').trim().slice(0, 64);
    const cleanIp = String(ip || '').trim().slice(0, 64);
    const cleanUa = String(userAgent || '').trim().slice(0, 256);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const subRow = this.db
        .prepare('SELECT id, max_devices FROM subscriptions WHERE id = ?')
        .get(subscriptionId);
      if (!subRow) {
        this.db.exec('ROLLBACK');
        return { allowed: false, activeCount: 0, maxDevices: 0, notFound: true };
      }

      const maxDevices = Number(subRow.max_devices || 0);
      const windowHours = this._getDeviceWindowHours();
      const nowMs = Date.now();
      const ts = new Date(nowMs).toISOString();

      const existing = this.db
        .prepare(
          'SELECT * FROM subscription_devices WHERE subscription_id = ? AND device_fingerprint = ?'
        )
        .get(subscriptionId, cleanFp);

      const activeCount = this.countActiveSubscriptionDevices(subscriptionId, windowHours, nowMs);
      const existingIsActive = Boolean(existing && this._isDeviceActive(existing, windowHours, nowMs));

      if (existing && existingIsActive) {
        const nextName = cleanName || existing.device_name || '';
        const nextApp = cleanApp || existing.client_app || '';
        const nextIp = cleanIp || existing.ip || '';
        const nextUa = cleanUa || existing.user_agent || '';
        this.db
          .prepare(`
            UPDATE subscription_devices
            SET last_seen_at = ?, ip = ?, user_agent = ?, client_app = ?, device_name = ?,
                pull_count = pull_count + 1, revoked = 0
            WHERE id = ?
          `)
          .run(ts, nextIp, nextUa, nextApp, nextName, existing.id);

        const updatedRow = this.db
          .prepare('SELECT * FROM subscription_devices WHERE id = ?')
          .get(existing.id);
        this.db.exec('COMMIT');
        return {
          allowed: true,
          activeCount,
          maxDevices,
          device: this._rowToSubscriptionDevice(updatedRow, windowHours, nowMs),
        };
      }

      // New device, previously revoked device, or expired outside active window -> needs a slot
      if (maxDevices > 0 && activeCount >= maxDevices) {
        this.db.exec('COMMIT');
        return {
          allowed: false,
          activeCount,
          maxDevices,
        };
      }

      let deviceId;
      if (existing) {
        deviceId = existing.id;
        const nextName = cleanName || existing.device_name || '';
        const nextApp = cleanApp || existing.client_app || '';
        const nextIp = cleanIp || existing.ip || '';
        const nextUa = cleanUa || existing.user_agent || '';
        this.db
          .prepare(`
            UPDATE subscription_devices
            SET last_seen_at = ?, ip = ?, user_agent = ?, client_app = ?, device_name = ?,
                pull_count = pull_count + 1, revoked = 0
            WHERE id = ?
          `)
          .run(ts, nextIp, nextUa, nextApp, nextName, deviceId);
      } else {
        deviceId = generateId('dev');
        this.db
          .prepare(`
            INSERT INTO subscription_devices (
              id, subscription_id, device_fingerprint, device_name, client_app,
              ip, user_agent, first_seen_at, last_seen_at, pull_count, revoked
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
          `)
          .run(deviceId, subscriptionId, cleanFp, cleanName, cleanApp, cleanIp, cleanUa, ts, ts);
      }

      const nextActiveCount = this.countActiveSubscriptionDevices(subscriptionId, windowHours, nowMs);
      const savedRow = this.db
        .prepare('SELECT * FROM subscription_devices WHERE id = ?')
        .get(deviceId);
      this.db.exec('COMMIT');
      return {
        allowed: true,
        activeCount: nextActiveCount,
        maxDevices,
        device: this._rowToSubscriptionDevice(savedRow, windowHours, nowMs),
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  removeSubscriptionDevice(subscriptionId, deviceId) {
    const res = this.db
      .prepare('DELETE FROM subscription_devices WHERE subscription_id = ? AND id = ?')
      .run(subscriptionId, deviceId);
    return res.changes > 0;
  }

  clearSubscriptionDevices(subscriptionId) {
    const res = this.db
      .prepare('DELETE FROM subscription_devices WHERE subscription_id = ?')
      .run(subscriptionId);
    return Number(res.changes || 0);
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

  auditPage({page=1, limit=20, module='', search='', hours=0}={}) {
    limit=Math.max(1,Math.min(200,Math.floor(Number(limit)||20)));
    const clauses=[], args=[];
    if(module){clauses.push('module = ?');args.push(module);}
    if(search){clauses.push("lower(actor || ' ' || module || ' ' || action || ' ' || target || ' ' || detail) LIKE ?");args.push('%'+String(search).toLowerCase()+'%');}
    if(Number(hours)>0){clauses.push('created_at >= ?');args.push(new Date(Date.now()-Number(hours)*3600000).toISOString());}
    const where=clauses.length?'WHERE '+clauses.join(' AND '):'';
    const total=Number(this.db.prepare(`SELECT COUNT(*) n FROM audit_logs ${where}`).get(...args).n);
    page=Math.max(1,Math.min(Math.max(1,Math.ceil(total/limit)),Math.floor(Number(page)||1)));
    const rows=this.db.prepare(`SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args,limit,(page-1)*limit);
    return {page,limit,total,items:rows.map(r=>({id:r.id,createdAt:r.created_at,actor:r.actor,module:r.module,action:r.action,target:r.target,detail:r.detail,status:r.status}))};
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

  // ==================== Security Events & Retention Engine ====================

  _getLogRetentionDays() {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = 'logRetentionDays'").get();
    if (!row) return DEFAULT_SETTINGS.logRetentionDays;
    try {
      const n = Number(JSON.parse(row.value_json));
      if (!Number.isFinite(n) || n < 1) return DEFAULT_SETTINGS.logRetentionDays;
      return Math.min(30, Math.max(1, Math.round(n)));
    } catch {
      return DEFAULT_SETTINGS.logRetentionDays;
    }
  }

  _rowToSecurityEvent(row) {
    if (!row) return null;
    return {
      id: row.id,
      dedupeKey: row.dedupe_key || '',
      createdAt: row.created_at,
      category: row.category,
      source: row.source,
      severity: row.severity,
      host: row.host || '',
      listener: row.listener || '',
      method: row.method || '',
      path: row.path || '',
      statusCode: Number(row.status_code || 0),
      clientIp: row.client_ip || '',
      durationMs: Number(row.duration_ms || 0),
      title: row.title || '',
      detail: row.detail || '',
      retentionTier: row.retention_tier === 'permanent' ? 'permanent' : 'standard',
      pinned: Boolean(row.pinned),
    };
  }

  recordSecurityEvent(evt = {}) {
    const allowedCategories = new Set([
      'attack',
      'proxy_error',
      'auth_fail',
      'vps_offline',
      'sub_limit',
      'cert',
      'system',
    ]);
    const allowedSources = new Set([
      'waf',
      'openlucky',
      'auth',
      'vps',
      'sub',
      'mesh',
      'scheduler',
    ]);
    const allowedSeverities = new Set(['danger', 'warn', 'info']);

    const rawCategory = String(evt.category || 'system').trim().toLowerCase();
    const category = allowedCategories.has(rawCategory) ? rawCategory : 'system';
    const rawSource = String(evt.source || 'scheduler').trim().toLowerCase();
    const source = allowedSources.has(rawSource) ? rawSource : 'scheduler';
    const rawSeverity = String(evt.severity || 'warn').trim().toLowerCase();
    const severity = allowedSeverities.has(rawSeverity) ? rawSeverity : 'warn';

    // Iron rule: attack events, WAF events, or explicitly permanent events are ALWAYS permanent
    const requestedTier = String(evt.retentionTier ?? evt.retention_tier ?? '').trim().toLowerCase();
    const retentionTier =
      category === 'attack' || source === 'waf' || requestedTier === 'permanent'
        ? 'permanent'
        : 'standard';

    const id = String(evt.id || generateId('evt')).trim();
    const rawDedupe = String(evt.dedupeKey ?? evt.dedupe_key ?? '').trim();
    const dedupeKey = rawDedupe
      ? rawDedupe.slice(0, 220)
      : `${id}:${crypto.randomBytes(4).toString('hex')}`;

    const dedupeHash = crypto.createHash('sha256').update(dedupeKey).digest('hex');
    if (this.db.prepare('SELECT 1 FROM security_event_clear_marks WHERE dedupe_hash = ?').get(dedupeHash)) {
      if (retentionTier !== 'permanent' && !evt.pinned) return {id, dedupeKey, inserted:false, cleared:true};
      // A later security escalation must never be hidden by an earlier ordinary cleanup.
      this.db.prepare("UPDATE security_events SET cleared_at = '', cleared_by = '', clear_reason = '', retention_tier = ?, category = ?, source = ?, pinned = ? WHERE dedupe_key = ?").run(retentionTier, category, source, evt.pinned ? 1 : 0, dedupeKey);
      this.db.prepare('DELETE FROM security_event_clear_marks WHERE dedupe_hash = ?').run(dedupeHash);
    }

    const rawCreatedAt = evt.createdAt ?? evt.created_at;
    let createdAt = nowIso();
    if (rawCreatedAt) {
      const parsedMs =
        typeof rawCreatedAt === 'number' ? rawCreatedAt : Date.parse(String(rawCreatedAt));
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        createdAt = new Date(parsedMs).toISOString();
      }
    }

    const host = String(evt.host || '').trim().slice(0, 255);
    const listener = String(evt.listener || '').trim().slice(0, 32);
    const method = String(evt.method || '').trim().toUpperCase().slice(0, 16);
    const reqPath = String(evt.path || '').trim().slice(0, 512);
    const statusCode = Math.max(0, Math.round(Number(evt.statusCode ?? evt.status_code ?? 0) || 0));
    const clientIp = String(evt.clientIp ?? evt.client_ip ?? '').trim().slice(0, 64);
    const durationMs = Math.max(0, Number(evt.durationMs ?? evt.duration_ms ?? 0) || 0);
    const title = String(evt.title || 'Security Event').trim().slice(0, 240);
    const detail = String(evt.detail || '').trim().slice(0, 2000);
    const pinned = evt.pinned ? 1 : 0;

    const res = this.db
      .prepare(`
        INSERT OR IGNORE INTO security_events (
          id, dedupe_key, created_at, category, source, severity,
          host, listener, method, path, status_code, client_ip,
          duration_ms, title, detail, retention_tier, pinned
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        dedupeKey,
        createdAt,
        category,
        source,
        severity,
        host,
        listener,
        method,
        reqPath,
        statusCode,
        clientIp,
        durationMs,
        title,
        detail,
        retentionTier,
        pinned
      );

    const row = this.db
      .prepare('SELECT * FROM security_events WHERE dedupe_key = ?')
      .get(dedupeKey);
    const event = this._rowToSecurityEvent(row);
    return {
      ...(event || {
        id,
        dedupeKey,
        createdAt,
        category,
        source,
        severity,
        host,
        listener,
        method,
        path: reqPath,
        statusCode,
        clientIp,
        durationMs,
        title,
        detail,
        retentionTier,
        pinned: Boolean(pinned),
      }),
      inserted: Number(res.changes || 0) > 0,
    };
  }

  setSecurityEventPinned(id, pinned) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;
    const val = pinned ? 1 : 0;
    const res = this.db
      .prepare('UPDATE security_events SET pinned = ? WHERE id = ?')
      .run(val, cleanId);
    if (!res.changes) return null;
    const row = this.db.prepare('SELECT * FROM security_events WHERE id = ?').get(cleanId);
    return this._rowToSecurityEvent(row);
  }

  getSecuritySummary24h(nowMs = Date.now()) {
    const cutoff24h = new Date(nowMs - 24 * 3600 * 1000).toISOString();
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN category = 'attack' THEN 1 ELSE 0 END) AS attack_hits,
          SUM(CASE WHEN category = 'proxy_error' THEN 1 ELSE 0 END) AS proxy_errors,
          SUM(CASE WHEN category IN ('auth_fail', 'vps_offline', 'sub_limit', 'cert', 'system') THEN 1 ELSE 0 END) AS infra_auth_errors
        FROM security_events
        WHERE created_at >= ? AND cleared_at = ''
      `)
      .get(cutoff24h);

    const permRow = this.db
      .prepare(`
        SELECT
          SUM(CASE WHEN retention_tier = 'permanent' THEN 1 ELSE 0 END) AS permanent_attacks,
          SUM(CASE WHEN retention_tier = 'permanent' OR pinned = 1 THEN 1 ELSE 0 END) AS permanent_total
        FROM security_events
      `)
      .get();

    return {
      anomalyHits24h: Number(row?.total || 0),
      attackHits24h: Number(row?.attack_hits || 0),
      proxyErrors24h: Number(row?.proxy_errors || 0),
      infraAuthErrors24h: Number(row?.infra_auth_errors || 0),
      permanentAttackTotal: Number(permRow?.permanent_attacks || 0),
      permanentTotal: Number(permRow?.permanent_total || 0),
    };
  }

  listSecurityEvents({
    hours = 24,
    category = 'all',
    source = 'all',
    severity = 'all',
    retentionTier = 'all',
    search = '',
    host = '',
    statusCode = '',
    limit = 200,
    page = 1,
  } = {}) {
    const safeLimit = Math.min(500, Math.max(1, Math.round(Number(limit) || 200)));
    const parsedHours =
      hours === 'all' || hours === '' || hours === null || hours === undefined
        ? hours === 'all'
          ? 0
          : 24
        : Number(hours);
    const effectiveHours = Number.isFinite(parsedHours) && parsedHours > 0 ? parsedHours : 0;
    const cutoffIso =
      effectiveHours > 0 ? new Date(Date.now() - effectiveHours * 3600 * 1000).toISOString() : '';

    // Window-scoped summary (so KPI cards & insight strip always reflect the selected time window)
    const winWhere = ["cleared_at = ''"];
    const winParams = [];
    if (cutoffIso) {
      winWhere.push('created_at >= ?');
      winParams.push(cutoffIso);
    }
    const winWhereSql = winWhere.length ? `WHERE ${winWhere.join(' AND ')}` : '';

    const countsRow = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN category = 'attack' THEN 1 ELSE 0 END) AS attack_count,
          SUM(CASE WHEN category = 'proxy_error' THEN 1 ELSE 0 END) AS proxy_error_count,
          SUM(CASE WHEN category IN ('auth_fail', 'cert', 'system') THEN 1 ELSE 0 END) AS auth_fail_count,
          SUM(CASE WHEN category IN ('vps_offline', 'sub_limit') THEN 1 ELSE 0 END) AS infra_limit_count
        FROM security_events
        ${winWhereSql}
      `)
      .get(...winParams);

    const permCountsRow = this.db
      .prepare(`
        SELECT
          SUM(CASE WHEN retention_tier = 'permanent' OR pinned = 1 THEN 1 ELSE 0 END) AS permanent_count,
          SUM(CASE WHEN retention_tier = 'permanent' THEN 1 ELSE 0 END) AS permanent_attack_total
        FROM security_events
      `)
      .get();

    const topHostsRows = this.db
      .prepare(`
        SELECT
          host,
          COUNT(*) AS cnt,
          SUM(CASE WHEN category = 'attack' THEN 1 ELSE 0 END) AS attack_cnt
        FROM security_events
        ${winWhereSql ? `${winWhereSql} AND host != ''` : "WHERE host != ''"}
        GROUP BY host
        ORDER BY cnt DESC, host ASC
        LIMIT 5
      `)
      .all(...winParams);

    const statusRows = this.db
      .prepare(`
        SELECT
          status_code,
          COUNT(*) AS cnt
        FROM security_events
        ${winWhereSql ? `${winWhereSql} AND status_code > 0` : 'WHERE status_code > 0'}
        GROUP BY status_code
        ORDER BY cnt DESC, status_code ASC
        LIMIT 10
      `)
      .all(...winParams);

    // Filtered items query
    const where = [...winWhere];
    const params = [...winParams];

    const catStr = String(category || 'all').trim().toLowerCase();
    if (catStr && catStr !== 'all') {
      if (catStr === 'infra_limit') {
        where.push("category IN ('vps_offline', 'sub_limit')");
      } else if (catStr === 'auth_system') {
        where.push("category IN ('auth_fail', 'cert', 'system')");
      } else if (catStr.includes(',')) {
        const cats = catStr
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        if (cats.length > 0) {
          where.push(`category IN (${cats.map(() => '?').join(', ')})`);
          params.push(...cats);
        }
      } else {
        where.push('category = ?');
        params.push(catStr);
      }
    }

    const srcStr = String(source || 'all').trim().toLowerCase();
    if (srcStr && srcStr !== 'all') {
      where.push('source = ?');
      params.push(srcStr);
    }

    const sevStr = String(severity || 'all').trim().toLowerCase();
    if (sevStr && sevStr !== 'all') {
      where.push('severity = ?');
      params.push(sevStr);
    }

    const retStr = String(retentionTier || 'all').trim().toLowerCase();
    if (retStr === 'permanent') {
      where.push("(retention_tier = 'permanent' OR pinned = 1)");
    } else if (retStr === 'standard') {
      where.push("(retention_tier = 'standard' AND pinned = 0)");
    }

    if(host){where.push('lower(host) = ?');params.push(String(host).toLowerCase());}
    const parsedStatusCode = statusCode !== '' && statusCode !== null && statusCode !== undefined ? Number(statusCode) : NaN;
    if (Number.isInteger(parsedStatusCode) && parsedStatusCode > 0) {
      where.push('status_code = ?');
      params.push(parsedStatusCode);
    }
    const q = String(search || '').trim();
    if (q) {
      const like = `%${q.toLowerCase()}%`;
      where.push(`(
        lower(title) LIKE ? OR
        lower(detail) LIKE ? OR
        lower(host) LIKE ? OR
        lower(path) LIKE ? OR
        lower(client_ip) LIKE ? OR
        lower(source) LIKE ? OR
        lower(category) LIKE ? OR
        CAST(status_code AS TEXT) LIKE ?
      )`);
      params.push(like, like, like, like, like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const filteredCountRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM security_events ${whereSql}`)
      .get(...params);

    const total = Number(filteredCountRow?.cnt || 0);
    page = Math.max(1, Math.min(Math.max(1, Math.ceil(total / safeLimit)), Math.floor(Number(page) || 1)));
    const rows = this.db
      .prepare(
        `SELECT * FROM security_events ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, safeLimit, (page - 1) * safeLimit);

    return {
      page, limit: safeLimit, total,
      hours: effectiveHours,
      retentionDays: this._getLogRetentionDays(),
      summary: {
        total: Number(countsRow?.total || 0),
        filteredTotal: Number(filteredCountRow?.cnt || 0),
        attackCount: Number(countsRow?.attack_count || 0),
        proxyErrorCount: Number(countsRow?.proxy_error_count || 0),
        authFailCount: Number(countsRow?.auth_fail_count || 0),
        infraLimitCount: Number(countsRow?.infra_limit_count || 0),
        permanentCount: Number(permCountsRow?.permanent_count || 0),
        permanentAttackTotal: Number(permCountsRow?.permanent_attack_total || 0),
        topHosts: topHostsRows.map((r) => ({
          host: r.host,
          count: Number(r.cnt || 0),
          attackCount: Number(r.attack_cnt || 0),
        })),
        statusCodes: statusRows.map((r) => ({
          statusCode: Number(r.status_code || 0),
          count: Number(r.cnt || 0),
        })),
      },
      items: rows.map((r) => this._rowToSecurityEvent(r)),
    };
  }

  previewSecurityEventClear(filters = {}) {
    const ids = [];
    let skipped = 0, total = 0;
    for (let page = 1; page <= 20; page++) {
      const result = this.listSecurityEvents({...filters, page, limit:500});
      total = result.total;
      for (const event of result.items) {
        if (event.retentionTier === 'permanent' || event.pinned || event.category === 'attack' || event.source === 'waf') skipped++;
        else ids.push(event.id);
      }
      if (page * 500 >= total) break;
    }
    return {ids, count:ids.length, skipped, total, truncated:total > 10000};
  }

  clearSecurityEvents(ids, {actor = '', reason = '手动清理'} = {}) {
    if (!Array.isArray(ids) || ids.length > 10000 || ids.some(id => typeof id !== 'string' || !id || id.length > 200)) throw new Error('Invalid event selection');
    const unique = [...new Set(ids)];
    const update = this.db.prepare("UPDATE security_events SET cleared_at = ?, cleared_by = ?, clear_reason = ? WHERE id = ? AND cleared_at = '' AND retention_tier = 'standard' AND pinned = 0 AND category != 'attack' AND source != 'waf'");
    let cleared = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const stamp = nowIso();
      const mark = this.db.prepare('INSERT OR IGNORE INTO security_event_clear_marks (dedupe_hash, cleared_at) VALUES (?, ?)');
      const lookup = this.db.prepare('SELECT dedupe_key FROM security_events WHERE id = ?');
      for (const id of unique) {
        const changed = Number(update.run(stamp, String(actor).slice(0,100), String(reason).slice(0,500), id).changes);
        if (changed) {
          const row = lookup.get(id);
          mark.run(crypto.createHash('sha256').update(row.dedupe_key).digest('hex'), stamp);
          cleared += changed;
        }
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return {cleared, skipped:unique.length - cleared};
  }

  pruneExpiredLogs(nowMs = Date.now()) {
    const retentionDays = this._getLogRetentionDays();
    const cutoffIso = new Date(nowMs - retentionDays * 86400 * 1000).toISOString();

    // Iron rule: NEVER delete retention_tier = 'permanent' OR pinned = 1
    const eventDel = this.db
      .prepare(
        "DELETE FROM security_events WHERE retention_tier = 'standard' AND pinned = 0 AND created_at < ?"
      )
      .run(cutoffIso);

    const auditDel = this.db
      .prepare('DELETE FROM audit_logs WHERE created_at < ?')
      .run(cutoffIso);

    const permRow = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM security_events WHERE retention_tier = 'permanent' OR pinned = 1"
      )
      .get();

    return {
      prunedEvents: Number(eventDel.changes || 0),
      prunedAudits: Number(auditDel.changes || 0),
      retentionDays,
      permanentKept: Number(permRow?.cnt || 0),
    };
  }

  // ==================== PVE Hosts ====================

  _rowToPveHost(row, { includeSecret = false, source = 'db' } = {}) {
    if (!row) return null;
    const base = {
      id: row.id,
      name: row.name,
      url: row.url,
      hasToken: Boolean(row.api_token),
      tokenMasked: maskPveApiToken(row.api_token),
      tlsInsecure: Boolean(row.tls_insecure),
      publicUrl: row.public_url || '',
      protectedVmids: normalizeProtectedVmids(row.protected_vmids),
      vmIpHints: normalizeVmIpHints(row.vm_ip_hints),
      enabled: Boolean(row.enabled),
      source,
      createdAt: row.created_at || '',
      updatedAt: row.updated_at || '',
    };
    if (includeSecret) {
      base.apiToken = row.api_token || '';
    }
    return base;
  }

  _getEnvDefaultPveHost(includeSecret = false) {
    const pveCfg = this.config?.pve;
    if (!pveCfg || !pveCfg.url) return null;
    return this._rowToPveHost(
      {
        id: 'env_default',
        name: 'PVE (ENV)',
        url: pveCfg.url,
        api_token: pveCfg.apiToken || '',
        tls_insecure: pveCfg.tlsInsecure ? 1 : 0,
        public_url: pveCfg.publicUrl || '',
        protected_vmids: formatProtectedVmids(pveCfg.protectedVmids || []),
        vm_ip_hints: formatVmIpHints(pveCfg.vmIpHints || {}),
        enabled: 1,
        created_at: '',
        updated_at: '',
      },
      { includeSecret, source: 'env' }
    );
  }

  listPveHosts() {
    const rows = this.db
      .prepare('SELECT * FROM pve_hosts ORDER BY created_at ASC, name ASC')
      .all();
    if (rows.length > 0) {
      return rows.map((r) => this._rowToPveHost(r, { includeSecret: false, source: 'db' }));
    }
    const envHost = this._getEnvDefaultPveHost(false);
    return envHost ? [envHost] : [];
  }

  listPveHostsWithSecrets() {
    const rows = this.db
      .prepare('SELECT * FROM pve_hosts ORDER BY created_at ASC, name ASC')
      .all();
    if (rows.length > 0) {
      return rows.map((r) => this._rowToPveHost(r, { includeSecret: true, source: 'db' }));
    }
    const envHost = this._getEnvDefaultPveHost(true);
    return envHost ? [envHost] : [];
  }

  getPveHost(id) {
    const row = this.db.prepare('SELECT * FROM pve_hosts WHERE id = ?').get(String(id || ''));
    if (row) return this._rowToPveHost(row, { includeSecret: false, source: 'db' });
    if (id === 'env_default') return this._getEnvDefaultPveHost(false);
    return null;
  }

  getPveHostWithSecret(id) {
    const row = this.db.prepare('SELECT * FROM pve_hosts WHERE id = ?').get(String(id || ''));
    if (row) return this._rowToPveHost(row, { includeSecret: true, source: 'db' });
    if (id === 'env_default') return this._getEnvDefaultPveHost(true);
    return null;
  }

  createPveHost(input = {}) {
    const id = input.id ? String(input.id).trim() : generateId('pve');
    const ts = nowIso();
    const name = String(input.name || '')
      .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
      .trim()
      .slice(0, 64);
    if (!name) {
      const err = new Error('PVE host name is required');
      err.statusCode = 400;
      throw err;
    }

    const url = String(input.url || '').trim().replace(/\/+$/, '');
    if (!isValidHttpUrl(url, { allowEmpty: false })) {
      const err = new Error('PVE url must be a valid http:// or https:// URL');
      err.statusCode = 400;
      throw err;
    }

    const publicUrl = String(input.publicUrl || '').trim().replace(/\/+$/, '');
    if (publicUrl && !isValidHttpUrl(publicUrl, { allowEmpty: false })) {
      const err = new Error('PVE publicUrl must be a valid http:// or https:// URL');
      err.statusCode = 400;
      throw err;
    }

    const apiToken = String(input.apiToken || '').trim();
    const tlsInsecure = input.tlsInsecure === true ? 1 : 0;
    const protectedVmids = formatProtectedVmids(input.protectedVmids);
    const vmIpHints = formatVmIpHints(input.vmIpHints);
    const enabled = input.enabled === false ? 0 : 1;

    this.db
      .prepare(`
        INSERT INTO pve_hosts (
          id, name, url, api_token, tls_insecure, public_url,
          protected_vmids, vm_ip_hints, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        name,
        url,
        apiToken,
        tlsInsecure,
        publicUrl,
        protectedVmids,
        vmIpHints,
        enabled,
        ts,
        ts
      );

    return this.getPveHost(id);
  }

  updatePveHost(id, patch = {}) {
    const targetId = String(id || '').trim();
    let existingRow = this.db.prepare('SELECT * FROM pve_hosts WHERE id = ?').get(targetId);

    // If patching virtual env_default, materialize it into SQLite first while keeping existing secret
    if (!existingRow && targetId === 'env_default' && this.config?.pve?.url) {
      const envHost = this._getEnvDefaultPveHost(true);
      const ts = nowIso();
      this.db
        .prepare(`
          INSERT INTO pve_hosts (
            id, name, url, api_token, tls_insecure, public_url,
            protected_vmids, vm_ip_hints, enabled, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'env_default',
          envHost.name,
          envHost.url,
          envHost.apiToken,
          envHost.tlsInsecure ? 1 : 0,
          envHost.publicUrl,
          formatProtectedVmids(envHost.protectedVmids),
          formatVmIpHints(envHost.vmIpHints),
          1,
          ts,
          ts
        );
      existingRow = this.db.prepare('SELECT * FROM pve_hosts WHERE id = ?').get('env_default');
    }

    if (!existingRow) return null;

    const sets = [];
    const params = [];

    if (patch.name !== undefined) {
      const cleanName = String(patch.name || '')
        .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
        .trim()
        .slice(0, 64);
      if (!cleanName) {
        const err = new Error('PVE host name cannot be empty');
        err.statusCode = 400;
        throw err;
      }
      sets.push('name = ?');
      params.push(cleanName);
    }

    if (patch.url !== undefined) {
      const cleanUrl = String(patch.url || '').trim().replace(/\/+$/, '');
      if (!isValidHttpUrl(cleanUrl, { allowEmpty: false })) {
        const err = new Error('PVE url must be a valid http:// or https:// URL');
        err.statusCode = 400;
        throw err;
      }
      sets.push('url = ?');
      params.push(cleanUrl);
    }

    if (patch.publicUrl !== undefined) {
      const cleanPub = String(patch.publicUrl || '').trim().replace(/\/+$/, '');
      if (cleanPub && !isValidHttpUrl(cleanPub, { allowEmpty: false })) {
        const err = new Error('PVE publicUrl must be a valid http:// or https:// URL');
        err.statusCode = 400;
        throw err;
      }
      sets.push('public_url = ?');
      params.push(cleanPub);
    }

    // Empty apiToken preserves existing secret unless clearApiToken is explicitly true
    if (patch.apiToken !== undefined) {
      const trimmedToken = String(patch.apiToken ?? '').trim();
      if (trimmedToken !== '') {
        sets.push('api_token = ?');
        params.push(trimmedToken);
      } else if (patch.clearApiToken === true) {
        sets.push('api_token = ?');
        params.push('');
      }
    } else if (patch.clearApiToken === true) {
      sets.push('api_token = ?');
      params.push('');
    }

    if (patch.tlsInsecure !== undefined) {
      sets.push('tls_insecure = ?');
      params.push(patch.tlsInsecure ? 1 : 0);
    }

    if (patch.protectedVmids !== undefined) {
      sets.push('protected_vmids = ?');
      params.push(formatProtectedVmids(patch.protectedVmids));
    }

    if (patch.vmIpHints !== undefined) {
      sets.push('vm_ip_hints = ?');
      params.push(formatVmIpHints(patch.vmIpHints));
    }

    if (patch.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(patch.enabled ? 1 : 0);
    }

    if (sets.length === 0) return this.getPveHost(targetId);

    sets.push('updated_at = ?');
    params.push(nowIso());
    params.push(targetId);

    this.db.prepare(`UPDATE pve_hosts SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getPveHost(targetId);
  }

  deletePveHost(id) {
    const targetId = String(id || '').trim();
    const row = this.db.prepare('SELECT id FROM pve_hosts WHERE id = ?').get(targetId);
    if (!row) {
      if (targetId === 'env_default' && this.config?.pve?.url) {
        const err = new Error('Environment-configured PVE host cannot be deleted via UI');
        err.statusCode = 400;
        throw err;
      }
      return false;
    }
    this.db.prepare('DELETE FROM pve_hosts WHERE id = ?').run(targetId);
    return true;
  }

  // ==================== Gateway Routes ====================

  _mapGatewayRouteRow(row) {
    if (!row) return null;
    return {
      domain: String(row.domain || '').toLowerCase(),
      serviceName: row.service_name || '',
      upstreamUrl: row.upstream_url || '',
      authMode: row.auth_mode || 'direct',
      tlsInsecure: Boolean(row.tls_insecure),
      useLanAutologin: Boolean(row.use_lan_autologin),
      icon: row.icon || '',
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listGatewayRoutes() {
    const rows = this.db
      .prepare('SELECT * FROM gateway_routes ORDER BY LOWER(domain) ASC')
      .all();
    return rows.map((row) => this._mapGatewayRouteRow(row));
  }

  getGatewayRoute(domain) {
    const norm = String(domain ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!norm) return null;
    const row = this.db
      .prepare('SELECT * FROM gateway_routes WHERE LOWER(domain) = LOWER(?) LIMIT 1')
      .get(norm);
    return this._mapGatewayRouteRow(row);
  }

  upsertGatewayRoute(input = {}) {
    const domain = normalizeGatewayDomain(input.domain);
    if (!domain) {
      const err = new Error('Invalid gateway route domain');
      err.statusCode = 400;
      throw err;
    }

    const authMode = String(input.authMode ?? 'direct').trim().toLowerCase();
    if (!GATEWAY_AUTH_MODES.has(authMode)) {
      const err = new Error('authMode must be one of: gateway, oidc, direct');
      err.statusCode = 400;
      throw err;
    }

    const upstreamUrl = normalizeGatewayUpstreamUrl(input.upstreamUrl);
    if (upstreamUrl === null) {
      const err = new Error('upstreamUrl must be a valid http:// or https:// URL without credentials');
      err.statusCode = 400;
      throw err;
    }
    if (authMode === 'gateway' && !upstreamUrl) {
      const err = new Error('upstreamUrl is required when authMode is gateway');
      err.statusCode = 400;
      throw err;
    }

    const serviceName = String(input.serviceName ?? '')
      .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
      .trim()
      .slice(0, 120);
    const icon = String(input.icon ?? '')
      .replace(/[\r\n\x00-\x1f\x7f]+/g, '')
      .trim()
      .slice(0, 512);
    const tlsInsecure = input.tlsInsecure ? 1 : 0;
    const useLanAutologin = input.useLanAutologin ? 1 : 0;
    const enabled = input.enabled === undefined ? 1 : input.enabled ? 1 : 0;
    const ts = nowIso();

    this.db
      .prepare(`
        INSERT INTO gateway_routes (
          domain, service_name, upstream_url, auth_mode,
          tls_insecure, use_lan_autologin, icon, enabled,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          service_name = excluded.service_name,
          upstream_url = excluded.upstream_url,
          auth_mode = excluded.auth_mode,
          tls_insecure = excluded.tls_insecure,
          use_lan_autologin = excluded.use_lan_autologin,
          icon = excluded.icon,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at
      `)
      .run(
        domain,
        serviceName,
        upstreamUrl,
        authMode,
        tlsInsecure,
        useLanAutologin,
        icon,
        enabled,
        ts,
        ts
      );

    return this.getGatewayRoute(domain);
  }

  deleteGatewayRoute(domain) {
    const norm = String(domain ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!norm) return false;
    const result = this.db
      .prepare('DELETE FROM gateway_routes WHERE LOWER(domain) = LOWER(?)')
      .run(norm);
    return Number(result.changes || 0) > 0;
  }

  rewriteGatewayIconRefs(oldIcon, newIcon = '') {
    const candidates = (Array.isArray(oldIcon) ? oldIcon : [oldIcon])
      .map((item) => String(item ?? '').trim())
      .filter(Boolean);
    if (candidates.length === 0) return 0;

    const cleanNew = String(newIcon ?? '')
      .replace(/[\r\n\x00-\x1f\x7f]+/g, '')
      .trim()
      .slice(0, 512);
    const ts = nowIso();
    const uniqueCandidates = Array.from(new Set(candidates));
    const placeholders = uniqueCandidates.map(() => '?').join(', ');
    const result = this.db
      .prepare(
        `UPDATE gateway_routes SET icon = ?, updated_at = ? WHERE icon IN (${placeholders})`
      )
      .run(cleanNew, ts, ...uniqueCandidates);
    return Number(result.changes || 0);
  }

  // ==================== Settings ====================

  getMeshRoutingRules(nodeId) {
    this.db.exec('CREATE TABLE IF NOT EXISTS mesh_routing_rules (node_id TEXT PRIMARY KEY, rules_json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0)');
    const row = this.db.prepare('SELECT rules_json, version FROM mesh_routing_rules WHERE node_id=?').get(String(nodeId));
    return row ? { rules: JSON.parse(row.rules_json), version: row.version } : { rules: [], version: 0 };
  }

  saveMeshRoutingRules(nodeId, rules) {
    this.getMeshRoutingRules(nodeId);
    this.db.prepare(`INSERT INTO mesh_routing_rules(node_id,rules_json,version) VALUES(?,?,1)
      ON CONFLICT(node_id) DO UPDATE SET rules_json=excluded.rules_json,version=mesh_routing_rules.version+1`).run(String(nodeId), JSON.stringify(rules));
  }

  listMeshRoutingRules() {
    this.getMeshRoutingRules('');
    return this.db.prepare('SELECT node_id, rules_json FROM mesh_routing_rules').all().map((row) => ({ nodeId: row.node_id, rules: JSON.parse(row.rules_json) }));
  }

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
    if (patch.defaultRuleTemplate !== undefined) this.requireRuleTemplate(patch.defaultRuleTemplate);
    const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value_json) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
    `);
    for (const [key, val] of Object.entries(patch)) {
      if (!allowed.has(key)) continue;
      let cleanVal = val;
      if (key === 'deviceWindowHours') {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0 || n > 720) {
          const err = new Error('deviceWindowHours must be between 0 and 720');
          err.statusCode = 400;
          throw err;
        }
        cleanVal = Math.round(n);
      } else if (key === 'certAutoRenewEnabled') {
        if (typeof val !== 'boolean') {
          const err = new Error('certAutoRenewEnabled must be a boolean');
          err.statusCode = 400;
          throw err;
        }
        cleanVal = val;
      } else if (key === 'certRenewBeforeDays') {
        const n = typeof val === 'boolean' || val === null || val === '' ? Number.NaN : Number(val);
        if (!Number.isFinite(n) || n < 3 || n > 60) {
          const err = new Error('certRenewBeforeDays must be between 3 and 60');
          err.statusCode = 400;
          throw err;
        }
        cleanVal = Math.round(n);
      } else if (key === 'logRetentionDays') {
        const n = typeof val === 'boolean' || val === null || val === '' ? Number.NaN : Number(val);
        if (!Number.isFinite(n) || n < 1 || n > 30) {
          const err = new Error('logRetentionDays must be between 1 and 30');
          err.statusCode = 400;
          throw err;
        }
        cleanVal = Math.round(n);
      } else if (key === 'baseUrl' || key === 'openluckyPublicUrl' || key === 'headplanePublicUrl') {
        const str = String(val ?? '').trim().replace(/\/+$/, '');
        if (!isValidHttpUrl(str, { allowEmpty: true })) {
          const err = new Error(`${key} must be an empty string or a valid http:// or https:// URL`);
          err.statusCode = 400;
          throw err;
        }
        cleanVal = str;
      } else if (key === 'siteName') {
        cleanVal = String(val ?? '')
          .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
          .trim()
          .slice(0, 80) || DEFAULT_SETTINGS.siteName;
      } else if (key === 'customDirectDomains') {
        if (!Array.isArray(val)) {
          const err = new Error('customDirectDomains must be an array of domain strings');
          err.statusCode = 400;
          throw err;
        }
        const sanitized = [];
        for (const rawItem of val) {
          const d = String(rawItem ?? '').trim().toLowerCase();
          if (!d) continue;
          if (!SAFE_DIRECT_DOMAIN_RE.test(d)) {
            const err = new Error(`Invalid domain in customDirectDomains: ${d.slice(0, 64)}`);
            err.statusCode = 400;
            throw err;
          }
          sanitized.push(d);
        }
        cleanVal = sanitized;
      }
      upsert.run(key, JSON.stringify(cleanVal));
    }
    return this.getSettings();
  }

  // ==================== Personal Space: Security ====================

  getPersonalSecurity(key) {
    const k = String(key || '').trim();
    if (!k) return null;
    const row = this.db
      .prepare('SELECT value, updated_at FROM personal_security WHERE key = ? LIMIT 1')
      .get(k);
    return row ? row.value : null;
  }

  setPersonalSecurity(key, value) {
    const k = String(key || '').trim();
    if (!k) throw makeHttpError(400, 'Security key is required');
    const ts = nowIso();
    this.db
      .prepare(`
        INSERT INTO personal_security (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `)
      .run(k, String(value ?? ''), ts);
    return true;
  }

  deletePersonalSecurity(key) {
    const k = String(key || '').trim();
    if (!k) return false;
    const res = this.db.prepare('DELETE FROM personal_security WHERE key = ?').run(k);
    return Number(res.changes || 0) > 0;
  }

  // ==================== Personal Space: Attachments ====================

  _mapPersonalAttachmentRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      module: row.module,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes || 0),
      sha256: row.sha256,
      storageRelpath: row.storage_relpath,
      url: `/api/personal/attachments/${encodeURIComponent(row.id)}`,
      createdAt: row.created_at,
    };
  }

  createPersonalAttachment({ id, module, filename, mimeType, sizeBytes, sha256, storageRelpath }) {
    const mod = String(module || '').trim();
    if (!PERSONAL_ATTACHMENT_MODULE_SET.has(mod)) {
      throw makeHttpError(400, 'module 必须为 notes 或 ledger');
    }
    const attId = String(id || generateId('patt')).trim();
    const ts = nowIso();
    this.db
      .prepare(`
        INSERT INTO personal_attachments (
          id, module, filename, mime_type, size_bytes, sha256, storage_relpath, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        attId,
        mod,
        String(filename || 'image').slice(0, 255),
        String(mimeType || 'application/octet-stream'),
        Math.max(0, Number(sizeBytes || 0)),
        String(sha256 || ''),
        String(storageRelpath || ''),
        ts
      );
    return this.getPersonalAttachment(attId);
  }

  getPersonalAttachment(id) {
    const attId = String(id || '').trim();
    if (!attId) return null;
    const row = this.db
      .prepare('SELECT * FROM personal_attachments WHERE id = ? LIMIT 1')
      .get(attId);
    return this._mapPersonalAttachmentRow(row);
  }

  // ==================== Personal Space: Notes ====================

  _mapPersonalNoteRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title || '',
      body: row.body || '',
      occurredAt: row.occurred_at,
      location: row.location || '',
      images: parseJsonArray(row.images_json, []),
      archivedAt: row.archived_at || '',
      archived: Boolean(row.archived_at),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  getPersonalNote(id) {
    const noteId = String(id || '').trim();
    if (!noteId) return null;
    const row = this.db
      .prepare("SELECT * FROM personal_notes WHERE id = ? AND deleted_at = '' LIMIT 1")
      .get(noteId);
    return this._mapPersonalNoteRow(row);
  }

  listPersonalNotes({ q = '', status = 'active', month = '', date = '', limit = 100, offset = 0 } = {}) {
    const normStatus = String(status || 'active').trim().toLowerCase();
    if (!['active', 'archived', 'all'].includes(normStatus)) {
      throw makeHttpError(400, 'status 必须为 active、archived 或 all');
    }
    const normMonth = String(month || '').trim();
    if (normMonth && !/^\d{4}-\d{2}$/.test(normMonth)) {
      throw makeHttpError(400, 'month 格式必须为 YYYY-MM');
    }
    const normDate = String(date || '').trim();
    if (normDate && !/^\d{4}-\d{2}-\d{2}$/.test(normDate)) {
      throw makeHttpError(400, 'date 格式必须为 YYYY-MM-DD');
    }
    const parsedLimit = Number.parseInt(String(limit ?? '100'), 10);
    const safeLimit = Number.isFinite(parsedLimit) ? Math.min(500, Math.max(1, parsedLimit)) : 100;
    const parsedOffset = Number.parseInt(String(offset ?? '0'), 10);
    const safeOffset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;
    const keyword = String(q || '').trim().toLowerCase();

    const archivedCount = Number(
      this.db
        .prepare("SELECT COUNT(*) AS cnt FROM personal_notes WHERE deleted_at = '' AND archived_at != ''")
        .get()?.cnt || 0
    );

    const calWhere = ["deleted_at = ''"];
    const calParams = [];
    if (normStatus === 'active') {
      calWhere.push("archived_at = ''");
    } else if (normStatus === 'archived') {
      calWhere.push("archived_at != ''");
    }
    if (normMonth) {
      calWhere.push('substr(occurred_at, 1, 7) = ?');
      calParams.push(normMonth);
    }
    if (keyword) {
      calWhere.push('(LOWER(title) LIKE ? OR LOWER(body) LIKE ? OR LOWER(location) LIKE ?)');
      const like = `%${keyword}%`;
      calParams.push(like, like, like);
    }

    const calWhereSql = calWhere.join(' AND ');
    const calRows = this.db
      .prepare(`
        SELECT substr(occurred_at, 1, 10) AS day, COUNT(*) AS cnt
        FROM personal_notes
        WHERE ${calWhereSql}
        GROUP BY substr(occurred_at, 1, 10)
      `)
      .all(...calParams);
    const calendarCounts = {};
    for (const r of calRows) {
      if (r.day && /^\d{4}-\d{2}-\d{2}$/.test(r.day)) {
        calendarCounts[r.day] = Number(r.cnt || 0);
      }
    }

    const where = [...calWhere];
    const params = [...calParams];
    if (normDate) {
      where.push('substr(occurred_at, 1, 10) = ?');
      params.push(normDate);
    }
    const whereSql = where.join(' AND ');
    const total = Number(
      this.db.prepare(`SELECT COUNT(*) AS cnt FROM personal_notes WHERE ${whereSql}`).get(...params)?.cnt || 0
    );

    const rows = this.db
      .prepare(`
        SELECT * FROM personal_notes
        WHERE ${whereSql}
        ORDER BY occurred_at DESC, created_at DESC, id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, safeLimit, safeOffset);

    return {
      notes: rows.map((r) => this._mapPersonalNoteRow(r)),
      total,
      archivedCount,
      calendarCounts,
    };
  }

  listAllPersonalNotesForExport() {
    const rows = this.db
      .prepare(`
        SELECT * FROM personal_notes
        WHERE deleted_at = ''
        ORDER BY occurred_at DESC, created_at DESC, id DESC
      `)
      .all();
    return rows.map((r) => this._mapPersonalNoteRow(r));
  }

  createPersonalNote(input = {}) {
    const title = String(input.title ?? '').trim();
    const body = String(input.body ?? '');
    const location = String(input.location ?? '').trim();
    const occurredAt = normalizePersonalOccurredAt(input.occurredAt);
    const images = normalizePersonalImages(input.images, 9);

    if (title.length > 80) {
      throw makeHttpError(400, '标题长度不能超过 80 个字符');
    }
    if (body.length > 20000) {
      throw makeHttpError(400, '正文长度不能超过 20000 个字符');
    }
    if (location.length > 160) {
      throw makeHttpError(400, '地点长度不能超过 160 个字符');
    }
    if (body.trim().length === 0 && images.length === 0) {
      throw makeHttpError(400, '正文或图片至少填写一项');
    }

    const id = generateId('note');
    const ts = nowIso();
    this.db
      .prepare(`
        INSERT INTO personal_notes (
          id, title, body, occurred_at, location, images_json,
          archived_at, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, '')
      `)
      .run(id, title, body, occurredAt, location, JSON.stringify(images), ts, ts);

    return this.getPersonalNote(id);
  }

  updatePersonalNote(id, patch = {}) {
    const existing = this.getPersonalNote(id);
    if (!existing) return null;
    if (existing.archived) {
      throw makeHttpError(409, '已归档的随手记不允许直接编辑，请先恢复');
    }

    const title = patch.title !== undefined ? String(patch.title ?? '').trim() : existing.title;
    const body = patch.body !== undefined ? String(patch.body ?? '') : existing.body;
    const location = patch.location !== undefined ? String(patch.location ?? '').trim() : existing.location;
    const occurredAt = patch.occurredAt !== undefined ? normalizePersonalOccurredAt(patch.occurredAt) : existing.occurredAt;
    const images = patch.images !== undefined ? normalizePersonalImages(patch.images, 9) : existing.images;

    if (title.length > 80) {
      throw makeHttpError(400, '标题长度不能超过 80 个字符');
    }
    if (body.length > 20000) {
      throw makeHttpError(400, '正文长度不能超过 20000 个字符');
    }
    if (location.length > 160) {
      throw makeHttpError(400, '地点长度不能超过 160 个字符');
    }
    if (body.trim().length === 0 && images.length === 0) {
      throw makeHttpError(400, '正文或图片至少填写一项');
    }

    const ts = nowIso();
    this.db
      .prepare(`
        UPDATE personal_notes
        SET title = ?, body = ?, occurred_at = ?, location = ?, images_json = ?, updated_at = ?
        WHERE id = ? AND deleted_at = ''
      `)
      .run(title, body, occurredAt, location, JSON.stringify(images), ts, existing.id);

    return this.getPersonalNote(existing.id);
  }

  archivePersonalNote(id) {
    const existing = this.getPersonalNote(id);
    if (!existing) return null;
    if (existing.archived) return existing;
    const ts = nowIso();
    this.db
      .prepare("UPDATE personal_notes SET archived_at = ?, updated_at = ? WHERE id = ? AND deleted_at = ''")
      .run(ts, ts, existing.id);
    return this.getPersonalNote(existing.id);
  }

  restorePersonalNote(id) {
    const existing = this.getPersonalNote(id);
    if (!existing) return null;
    if (!existing.archived) return existing;
    const ts = nowIso();
    this.db
      .prepare("UPDATE personal_notes SET archived_at = '', updated_at = ? WHERE id = ? AND deleted_at = ''")
      .run(ts, existing.id);
    return this.getPersonalNote(existing.id);
  }

  deletePersonalNote(id, { force = false } = {}) {
    const existing = this.getPersonalNote(id);
    if (!existing) return null;
    if (!existing.archived && !force) {
      throw makeHttpError(400, '仅支持删除已归档的随手记，或传入 force=1 强制删除');
    }
    const ts = nowIso();
    this.db
      .prepare("UPDATE personal_notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at = ''")
      .run(ts, ts, existing.id);
    return true;
  }

  // ==================== Personal Space: Ledger Categories ====================

  _mapPersonalLedgerCategoryRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      baseKind: row.base_kind || 'lend',
      createdAt: row.created_at,
    };
  }

  listPersonalLedgerCategories() {
    const rows = this.db
      .prepare('SELECT * FROM personal_ledger_categories ORDER BY created_at ASC, name ASC')
      .all();
    return rows.map((r) => this._mapPersonalLedgerCategoryRow(r));
  }

  getPersonalLedgerCategory(id) {
    const catId = String(id || '').trim();
    if (!catId) return null;
    const row = this.db
      .prepare('SELECT * FROM personal_ledger_categories WHERE id = ? LIMIT 1')
      .get(catId);
    return this._mapPersonalLedgerCategoryRow(row);
  }

  createPersonalLedgerCategory({ name, baseKind = 'lend' } = {}) {
    const cleanName = String(name ?? '').trim();
    if (!cleanName || cleanName.length > 40) {
      throw makeHttpError(400, '自定义类型名称须为 1–40 个字符');
    }
    const cleanBaseKind = String(baseKind || 'lend').trim();
    if (!PERSONAL_LEDGER_KIND_SET.has(cleanBaseKind)) {
      throw makeHttpError(400, `baseKind 必须为: ${PERSONAL_LEDGER_KINDS.join(', ')}`);
    }
    const dup = this.db
      .prepare('SELECT id FROM personal_ledger_categories WHERE LOWER(name) = LOWER(?) LIMIT 1')
      .get(cleanName);
    if (dup) {
      throw makeHttpError(409, `自定义类型「${cleanName}」已存在`);
    }
    const id = generateId('lcat');
    const ts = nowIso();
    this.db
      .prepare('INSERT INTO personal_ledger_categories (id, name, base_kind, created_at) VALUES (?, ?, ?, ?)')
      .run(id, cleanName, cleanBaseKind, ts);
    return this.getPersonalLedgerCategory(id);
  }

  deletePersonalLedgerCategory(id) {
    const catId = String(id || '').trim();
    if (!catId) return false;
    const existing = this.getPersonalLedgerCategory(catId);
    if (!existing) return false;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare("UPDATE personal_ledger_entries SET category_id = '' WHERE category_id = ?")
        .run(catId);
      this.db.prepare('DELETE FROM personal_ledger_categories WHERE id = ?').run(catId);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  // ==================== Personal Space: Ledger Entries ====================

  _mapPersonalLedgerEntryRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      person: row.person,
      kind: row.kind,
      amount: Number(row.amount || 0),
      date: row.date || '',
      channel: row.channel || '其他',
      note: row.note || '',
      images: parseJsonArray(row.images_json, []),
      parentId: row.parent_id || '',
      categoryId: row.category_id || '',
      groupId: row.group_id || '',
      groupPaymentId: row.group_payment_id || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  getPersonalLedgerEntry(id) {
    const entryId = String(id || '').trim();
    if (!entryId) return null;
    const row = this.db
      .prepare("SELECT * FROM personal_ledger_entries WHERE id = ? AND deleted_at = '' LIMIT 1")
      .get(entryId);
    return this._mapPersonalLedgerEntryRow(row);
  }

  createPersonalLedgerEntry(input = {}) {
    const person = String(input.person ?? '').trim();
    if (!person || person.length > 60) {
      throw makeHttpError(400, '往来对象姓名不能为空且不超过 60 字符');
    }

    const categoryId = String(input.categoryId ?? '').trim();
    let category = null;
    if (categoryId) {
      category = this.getPersonalLedgerCategory(categoryId);
      if (!category) {
        throw makeHttpError(400, '指定的自定义类型不存在');
      }
    }

    const kind = String(input.kind ?? (category ? category.baseKind : '')).trim();
    if (!PERSONAL_LEDGER_KIND_SET.has(kind)) {
      throw makeHttpError(400, `无效的往来类型，允许值: ${PERSONAL_LEDGER_KINDS.join(', ')}`);
    }

    const amount = normalizeCentsAmount(input.amount);
    const date = normalizePersonalLedgerDate(input.date);
    const channel = normalizeLedgerChannel(input.channel);
    const note = String(input.note ?? '').trim();
    if (note.length > 2000) {
      throw makeHttpError(400, '备注长度不能超过 2000 个字符');
    }
    const images = normalizePersonalImages(input.images, 3);

    const parentId = String(input.parentId ?? '').trim();
    if (parentId) {
      const parent = this.getPersonalLedgerEntry(parentId);
      if (!parent) {
        throw makeHttpError(400, '关联的父记录不存在');
      }
    }

    const groupId = String(input.groupId ?? '').trim();
    const id = generateId('led');
    const ts = nowIso();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      let groupRow = null;
      if (groupId) {
        groupRow = this.db
          .prepare("SELECT * FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
          .get(groupId);
        if (!groupRow) {
          throw makeHttpError(400, '关联的借款分组不存在');
        }
        if (kind !== 'lend' && kind !== 'borrow') {
          throw makeHttpError(400, '只有借出(lend)或借入(borrow)本金流水可以加入借款分组');
        }
        if (groupRow.person !== person) {
          throw makeHttpError(400, `该记录联系人(${person})与所选借款分组联系人(${groupRow.person})不一致`);
        }
        const existingMemberIds = parseJsonArray(groupRow.member_ids_json, []);
        const memberKindStmt = this.db.prepare(
          "SELECT kind FROM personal_ledger_entries WHERE id = ? AND deleted_at = '' LIMIT 1"
        );
        for (const mid of existingMemberIds) {
          const mRow = memberKindStmt.get(mid);
          if (mRow && (mRow.kind === 'lend' || mRow.kind === 'borrow') && mRow.kind !== kind) {
            throw makeHttpError(400, '同一借款分组不能混放借出(lend)和借入(borrow)流水');
          }
        }
      }

      this.db
        .prepare(`
          INSERT INTO personal_ledger_entries (
            id, person, kind, amount, date, channel, note, images_json,
            parent_id, category_id, group_id, group_payment_id,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, '')
        `)
        .run(
          id,
          person,
          kind,
          amount,
          date,
          channel,
          note,
          JSON.stringify(images),
          parentId,
          categoryId,
          groupId,
          ts,
          ts
        );

      // Sync group membership if principal entry attached directly to a matching group
      if (groupRow && (kind === 'lend' || kind === 'borrow') && groupRow.person === person) {
        const members = parseJsonArray(groupRow.member_ids_json, []);
        if (!members.includes(id)) {
          members.push(id);
          this.db
            .prepare('UPDATE personal_ledger_groups SET member_ids_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(members), ts, groupRow.id);
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    return this.getPersonalLedgerEntry(id);
  }

  updatePersonalLedgerEntry(id, patch = {}) {
    const existing = this.getPersonalLedgerEntry(id);
    if (!existing) return null;
    if (
      existing.groupPaymentId &&
      (patch.amount !== undefined || patch.person !== undefined || patch.kind !== undefined)
    ) {
      throw makeHttpError(400, '组还款自动分摊生成的子流水请通过撤销组还款来修改');
    }

    const person = patch.person !== undefined ? String(patch.person ?? '').trim() : existing.person;
    if (!person || person.length > 60) {
      throw makeHttpError(400, '往来对象姓名不能为空且不超过 60 字符');
    }

    const categoryId = patch.categoryId !== undefined ? String(patch.categoryId ?? '').trim() : existing.categoryId;
    if (categoryId) {
      const cat = this.getPersonalLedgerCategory(categoryId);
      if (!cat) {
        throw makeHttpError(400, '指定的自定义类型不存在');
      }
    }

    const kind = patch.kind !== undefined ? String(patch.kind ?? '').trim() : existing.kind;
    if (!PERSONAL_LEDGER_KIND_SET.has(kind)) {
      throw makeHttpError(400, `无效的往来类型，允许值: ${PERSONAL_LEDGER_KINDS.join(', ')}`);
    }

    const amount = patch.amount !== undefined ? normalizeCentsAmount(patch.amount) : existing.amount;
    const date = patch.date !== undefined ? normalizePersonalLedgerDate(patch.date) : existing.date;
    const channel = patch.channel !== undefined ? normalizeLedgerChannel(patch.channel) : existing.channel;
    const note = patch.note !== undefined ? String(patch.note ?? '').trim() : existing.note;
    if (note.length > 2000) {
      throw makeHttpError(400, '备注长度不能超过 2000 个字符');
    }
    const images = patch.images !== undefined ? normalizePersonalImages(patch.images, 3) : existing.images;

    const parentId = patch.parentId !== undefined ? String(patch.parentId ?? '').trim() : existing.parentId;
    if (parentId) {
      if (parentId === existing.id) {
        throw makeHttpError(400, '父记录不能指向自身');
      }
      if (!this.getPersonalLedgerEntry(parentId)) {
        throw makeHttpError(400, '关联的父记录不存在');
      }
    }

    let groupId = patch.groupId !== undefined ? String(patch.groupId ?? '').trim() : existing.groupId;
    if (existing.groupPaymentId) {
      if (patch.groupId !== undefined && groupId !== existing.groupId) {
        throw makeHttpError(400, '组还款自动分摊生成的子流水不支持直接变更所属分组');
      }
      groupId = existing.groupId;
    } else if (patch.groupId === undefined && groupId && kind !== 'lend' && kind !== 'borrow') {
      groupId = '';
    }

    const shouldSyncGroup =
      !existing.groupPaymentId &&
      (patch.groupId !== undefined ||
        existing.groupId !== groupId ||
        Boolean(groupId && (person !== existing.person || kind !== existing.kind)));

    const ts = nowIso();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (shouldSyncGroup && groupId) {
        const grp = this.db
          .prepare("SELECT * FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
          .get(groupId);
        if (!grp) {
          throw makeHttpError(400, '关联的借款分组不存在');
        }
        if (kind !== 'lend' && kind !== 'borrow') {
          throw makeHttpError(400, '只有借出(lend)或借入(borrow)本金流水可以加入借款分组');
        }
        if (grp.person !== person) {
          throw makeHttpError(400, `该记录联系人(${person})与所选借款分组联系人(${grp.person})不一致`);
        }
        const memberIds = parseJsonArray(grp.member_ids_json, []);
        const memberKindStmt = this.db.prepare(
          "SELECT kind FROM personal_ledger_entries WHERE id = ? AND deleted_at = '' LIMIT 1"
        );
        for (const mid of memberIds) {
          if (mid === existing.id) continue;
          const mRow = memberKindStmt.get(mid);
          if (mRow && (mRow.kind === 'lend' || mRow.kind === 'borrow') && mRow.kind !== kind) {
            throw makeHttpError(400, '同一借款分组不能混放借出(lend)和借入(borrow)流水');
          }
        }
      }

      this.db
        .prepare(`
          UPDATE personal_ledger_entries
          SET person = ?, kind = ?, amount = ?, date = ?, channel = ?, note = ?,
              images_json = ?, parent_id = ?, category_id = ?, group_id = ?, updated_at = ?
          WHERE id = ? AND deleted_at = ''
        `)
        .run(
          person,
          kind,
          amount,
          date,
          channel,
          note,
          JSON.stringify(images),
          parentId,
          categoryId,
          groupId,
          ts,
          existing.id
        );

      if (shouldSyncGroup) {
        const activeGroups = this.db
          .prepare("SELECT id, member_ids_json FROM personal_ledger_groups WHERE deleted_at = ''")
          .all();
        const updateGrpStmt = this.db.prepare(
          'UPDATE personal_ledger_groups SET member_ids_json = ?, updated_at = ? WHERE id = ?'
        );
        const attachable = Boolean(groupId && (kind === 'lend' || kind === 'borrow'));
        for (const grp of activeGroups) {
          const members = parseJsonArray(grp.member_ids_json, []);
          const hasEntry = members.includes(existing.id);
          if (attachable && grp.id === groupId) {
            if (!hasEntry) {
              const nextMembers = [...members, existing.id];
              updateGrpStmt.run(JSON.stringify(nextMembers), ts, grp.id);
            }
          } else if (hasEntry) {
            const nextMembers = members.filter((mid) => mid !== existing.id);
            updateGrpStmt.run(JSON.stringify(nextMembers), ts, grp.id);
          }
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    return this.getPersonalLedgerEntry(existing.id);
  }

  deletePersonalLedgerEntry(id) {
    const existing = this.getPersonalLedgerEntry(id);
    if (!existing) return false;
    if (existing.groupPaymentId) {
      throw makeHttpError(400, '组还款自动分摊生成的子流水请通过撤销组还款来删除');
    }

    const ts = nowIso();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare("UPDATE personal_ledger_entries SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at = ''")
        .run(ts, ts, existing.id);

      // Remove from any active group's member_ids_json
      const groups = this.db
        .prepare("SELECT id, member_ids_json FROM personal_ledger_groups WHERE deleted_at = ''")
        .all();
      for (const grp of groups) {
        const members = parseJsonArray(grp.member_ids_json, []);
        if (members.includes(existing.id)) {
          const nextMembers = members.filter((m) => m !== existing.id);
          this.db
            .prepare('UPDATE personal_ledger_groups SET member_ids_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(nextMembers), ts, grp.id);
        }
      }

      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  // ==================== Personal Space: Ledger Groups & Payments ====================

  _mapPersonalLedgerGroupRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      person: row.person,
      name: row.name,
      note: row.note || '',
      memberIds: parseJsonArray(row.member_ids_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  _mapPersonalLedgerGroupPaymentRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      groupId: row.group_id,
      person: row.person,
      amount: Number(row.amount || 0),
      date: row.date || '',
      channel: row.channel || '其他',
      note: row.note || '',
      createdAt: row.created_at,
      revokedAt: row.revoked_at || '',
      revoked: Boolean(row.revoked_at),
    };
  }

  _validateGroupMemberIds(person, rawMemberIds) {
    if (rawMemberIds === undefined || rawMemberIds === null) return [];
    if (!Array.isArray(rawMemberIds)) {
      throw makeHttpError(400, 'memberIds 必须为数组');
    }
    const unique = Array.from(
      new Set(rawMemberIds.map((x) => String(x ?? '').trim()).filter(Boolean))
    );
    let direction = '';
    for (const memberId of unique) {
      const entry = this.getPersonalLedgerEntry(memberId);
      if (!entry) {
        throw makeHttpError(400, `分组成员流水不存在: ${memberId}`);
      }
      if (entry.person !== person) {
        throw makeHttpError(400, `分组成员流水「${memberId}」属于 ${entry.person}，与分组联系人 ${person} 不一致`);
      }
      if (entry.kind !== 'lend' && entry.kind !== 'borrow') {
        throw makeHttpError(400, '借款分组成员只能包含借出(lend)或借入(borrow)本金流水');
      }
      if (!direction) {
        direction = entry.kind;
      } else if (direction !== entry.kind) {
        throw makeHttpError(400, '同一借款分组不能混放借出(lend)和借入(borrow)流水');
      }
    }
    return unique;
  }

  _buildEnrichedGroup(groupRow, entryMap, paidByParent, paymentsByGroup) {
    const mapped = this._mapPersonalLedgerGroupRow(groupRow);
    const members = mapped.memberIds
      .map((mid) => entryMap.get(mid))
      .filter(Boolean)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((m) => {
        const paid = paidByParent.get(m.id) || 0;
        return {
          id: m.id,
          person: m.person,
          kind: m.kind,
          amount: m.amount,
          paidAmount: paid,
          remainingAmount: Math.max(0, m.amount - paid),
          date: m.date,
          channel: m.channel,
          note: m.note,
        };
      });

    const totalAmount = members.reduce((sum, m) => sum + m.amount, 0);
    const paidAmount = members.reduce((sum, m) => sum + m.paidAmount, 0);
    const remainingAmount = Math.max(0, totalAmount - paidAmount);
    const direction = members.length > 0 ? members[0].kind : '';
    const payments = paymentsByGroup.get(mapped.id) || [];

    return {
      ...mapped,
      direction,
      members,
      totalAmount,
      paidAmount,
      remainingAmount,
      payments,
    };
  }

  getPersonalLedgerGroupEnriched(groupId) {
    const gid = String(groupId || '').trim();
    if (!gid) return null;
    const row = this.db
      .prepare("SELECT * FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
      .get(gid);
    if (!row) return null;

    const allEntries = this.db
      .prepare("SELECT * FROM personal_ledger_entries WHERE deleted_at = ''")
      .all()
      .map((r) => this._mapPersonalLedgerEntryRow(r));
    const entryMap = new Map(allEntries.map((e) => [e.id, e]));
    const paidByParent = new Map();
    for (const e of allEntries) {
      if (e.parentId) {
        paidByParent.set(e.parentId, (paidByParent.get(e.parentId) || 0) + e.amount);
      }
    }
    const payRows = this.db
      .prepare('SELECT * FROM personal_ledger_group_payments WHERE group_id = ? ORDER BY created_at DESC, id DESC')
      .all(gid)
      .map((r) => this._mapPersonalLedgerGroupPaymentRow(r));
    const paymentsByGroup = new Map([[gid, payRows]]);

    return this._buildEnrichedGroup(row, entryMap, paidByParent, paymentsByGroup);
  }

  createPersonalLedgerGroup({ person, name, note = '', memberIds = [] } = {}) {
    const cleanPerson = String(person ?? '').trim();
    const cleanName = String(name ?? '').trim();
    const cleanNote = String(note ?? '').trim();
    if (!cleanPerson || cleanPerson.length > 60) {
      throw makeHttpError(400, '分组联系人不能为空且不超过 60 字符');
    }
    if (!cleanName || cleanName.length > 80) {
      throw makeHttpError(400, '分组名称不能为空且不超过 80 字符');
    }
    if (cleanNote.length > 1000) {
      throw makeHttpError(400, '分组备注长度不能超过 1000 字符');
    }

    const validMemberIds = this._validateGroupMemberIds(cleanPerson, memberIds);
    const id = generateId('lgrp');
    const ts = nowIso();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(`
          INSERT INTO personal_ledger_groups (
            id, person, name, note, member_ids_json, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, '')
        `)
        .run(id, cleanPerson, cleanName, cleanNote, JSON.stringify(validMemberIds), ts, ts);

      const updateEntry = this.db.prepare(
        "UPDATE personal_ledger_entries SET group_id = ?, updated_at = ? WHERE id = ? AND deleted_at = ''"
      );
      for (const mid of validMemberIds) {
        updateEntry.run(id, ts, mid);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    return this.getPersonalLedgerGroupEnriched(id);
  }

  updatePersonalLedgerGroup(id, patch = {}) {
    const gid = String(id || '').trim();
    const existingRow = this.db
      .prepare("SELECT * FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
      .get(gid);
    if (!existingRow) return null;

    const existing = this._mapPersonalLedgerGroupRow(existingRow);
    const person = patch.person !== undefined ? String(patch.person ?? '').trim() : existing.person;
    const name = patch.name !== undefined ? String(patch.name ?? '').trim() : existing.name;
    const note = patch.note !== undefined ? String(patch.note ?? '').trim() : existing.note;

    if (!person || person.length > 60) {
      throw makeHttpError(400, '分组联系人不能为空且不超过 60 字符');
    }
    if (!name || name.length > 80) {
      throw makeHttpError(400, '分组名称不能为空且不超过 80 字符');
    }
    if (note.length > 1000) {
      throw makeHttpError(400, '分组备注长度不能超过 1000 字符');
    }

    if (person !== existing.person) {
      const activePayCnt = Number(
        this.db
          .prepare("SELECT COUNT(*) AS cnt FROM personal_ledger_group_payments WHERE group_id = ? AND revoked_at = ''")
          .get(gid)?.cnt || 0
      );
      if (activePayCnt > 0) {
        throw makeHttpError(400, '已有生效组还款记录的分组不能修改联系人');
      }
    }

    const memberIds =
      patch.memberIds !== undefined
        ? this._validateGroupMemberIds(person, patch.memberIds)
        : this._validateGroupMemberIds(person, existing.memberIds);

    const ts = nowIso();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(`
          UPDATE personal_ledger_groups
          SET person = ?, name = ?, note = ?, member_ids_json = ?, updated_at = ?
          WHERE id = ? AND deleted_at = ''
        `)
        .run(person, name, note, JSON.stringify(memberIds), ts, gid);

      const nextSet = new Set(memberIds);
      const clearEntry = this.db.prepare(
        "UPDATE personal_ledger_entries SET group_id = '', updated_at = ? WHERE id = ? AND group_id = ? AND group_payment_id = ''"
      );
      for (const oldId of existing.memberIds) {
        if (!nextSet.has(oldId)) {
          clearEntry.run(ts, oldId, gid);
        }
      }
      const assignEntry = this.db.prepare(
        "UPDATE personal_ledger_entries SET group_id = ?, updated_at = ? WHERE id = ? AND deleted_at = ''"
      );
      for (const mid of memberIds) {
        assignEntry.run(gid, ts, mid);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    return this.getPersonalLedgerGroupEnriched(gid);
  }

  deletePersonalLedgerGroup(id) {
    const gid = String(id || '').trim();
    const existingRow = this.db
      .prepare("SELECT id FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
      .get(gid);
    if (!existingRow) return false;

    const ts = nowIso();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare("UPDATE personal_ledger_groups SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at = ''")
        .run(ts, ts, gid);
      this.db
        .prepare("UPDATE personal_ledger_entries SET group_id = '', updated_at = ? WHERE group_id = ? AND group_payment_id = ''")
        .run(ts, gid);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  payPersonalLedgerGroup(groupId, { amount, date, channel = '其他', note = '', allowOverpay = false } = {}) {
    const gid = String(groupId || '').trim();
    const cleanAmount = normalizeCentsAmount(amount);
    const cleanDate = normalizePersonalLedgerDate(date);
    const cleanChannel = normalizeLedgerChannel(channel);
    const cleanNote = String(note ?? '').trim();
    if (cleanNote.length > 2000) {
      throw makeHttpError(400, '备注长度不能超过 2000 字符');
    }

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const groupRow = this.db
        .prepare("SELECT * FROM personal_ledger_groups WHERE id = ? AND deleted_at = '' LIMIT 1")
        .get(gid);
      if (!groupRow) {
        this.db.exec('ROLLBACK');
        return null;
      }
      const group = this._mapPersonalLedgerGroupRow(groupRow);
      const memberRows = [];
      const getEntryStmt = this.db.prepare(
        "SELECT * FROM personal_ledger_entries WHERE id = ? AND deleted_at = '' LIMIT 1"
      );
      for (const mid of group.memberIds) {
        const er = getEntryStmt.get(mid);
        if (er && (er.kind === 'lend' || er.kind === 'borrow')) {
          memberRows.push(this._mapPersonalLedgerEntryRow(er));
        }
      }

      if (memberRows.length === 0) {
        throw makeHttpError(400, '该借款分组下没有有效本金成员流水');
      }

      // Deterministic FIFO allocation by date ASC, createdAt ASC, id ASC
      memberRows.sort(
        (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      );

      const paidStmt = this.db.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS paid FROM personal_ledger_entries WHERE parent_id = ? AND deleted_at = ''"
      );
      const memberStates = memberRows.map((m) => {
        const paid = Number(paidStmt.get(m.id)?.paid || 0);
        const remaining = Math.max(0, m.amount - paid);
        return { member: m, paid, remaining };
      });

      const totalRemaining = memberStates.reduce((sum, s) => sum + s.remaining, 0);
      if (cleanAmount > totalRemaining && !allowOverpay) {
        throw makeHttpError(
          400,
          totalRemaining === 0 ? '该借款分组已全部结清，无需继续还款' : '还款金额超过分组剩余未还余额',
          {
            code: 'OVERPAY',
            remainingAmount: totalRemaining,
            requestedAmount: cleanAmount,
            overpayAmount: cleanAmount - totalRemaining,
          }
        );
      }

      const paymentId = generateId('lgpay');
      const ts = nowIso();
      this.db
        .prepare(`
          INSERT INTO personal_ledger_group_payments (
            id, group_id, person, amount, date, channel, note, created_at, revoked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')
        `)
        .run(paymentId, gid, group.person, cleanAmount, cleanDate, cleanChannel, cleanNote, ts);

      const insertChildStmt = this.db.prepare(`
        INSERT INTO personal_ledger_entries (
          id, person, kind, amount, date, channel, note, images_json,
          parent_id, category_id, group_id, group_payment_id,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, '', ?, ?, ?, ?, '')
      `);

      const childNote = cleanNote || `分组还款：${group.name}`;
      let left = cleanAmount;
      const createdIds = [];

      for (const st of memberStates) {
        if (left <= 0) break;
        if (st.remaining <= 0) continue;
        const alloc = Math.min(st.remaining, left);
        const childId = generateId('led');
        const childKind = st.member.kind === 'borrow' ? 'repay' : 'collect';
        insertChildStmt.run(
          childId,
          group.person,
          childKind,
          alloc,
          cleanDate,
          cleanChannel,
          childNote,
          st.member.id,
          gid,
          paymentId,
          ts,
          ts
        );
        createdIds.push(childId);
        left -= alloc;
      }

      // If allowOverpay === true and overflow remains, attach to the last member
      if (left > 0) {
        const lastMember = memberStates[memberStates.length - 1].member;
        const childId = generateId('led');
        const childKind = lastMember.kind === 'borrow' ? 'repay' : 'collect';
        insertChildStmt.run(
          childId,
          group.person,
          childKind,
          left,
          cleanDate,
          cleanChannel,
          childNote,
          lastMember.id,
          gid,
          paymentId,
          ts,
          ts
        );
        createdIds.push(childId);
      }

      this.db.exec('COMMIT');

      const paymentRow = this.db
        .prepare('SELECT * FROM personal_ledger_group_payments WHERE id = ? LIMIT 1')
        .get(paymentId);
      const createdEntries = createdIds.map((cid) => this.getPersonalLedgerEntry(cid)).filter(Boolean);
      const overpayAmount = Math.max(0, cleanAmount - totalRemaining);

      return {
        payment: this._mapPersonalLedgerGroupPaymentRow(paymentRow),
        entries: createdEntries,
        group: this.getPersonalLedgerGroupEnriched(gid),
        overpaid: overpayAmount > 0,
        overpayAmount,
      };
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  revokePersonalLedgerGroupPayment(paymentId) {
    const pid = String(paymentId || '').trim();
    if (!pid) return null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT * FROM personal_ledger_group_payments WHERE id = ? LIMIT 1')
        .get(pid);
      if (!row) {
        this.db.exec('ROLLBACK');
        return null;
      }
      if (row.revoked_at) {
        throw makeHttpError(409, '该笔组还款已经撤销');
      }

      const ts = nowIso();
      this.db
        .prepare('UPDATE personal_ledger_group_payments SET revoked_at = ? WHERE id = ?')
        .run(ts, pid);
      const res = this.db
        .prepare("UPDATE personal_ledger_entries SET deleted_at = ?, updated_at = ? WHERE group_payment_id = ? AND deleted_at = ''")
        .run(ts, ts, pid);

      this.db.exec('COMMIT');

      const updatedRow = this.db
        .prepare('SELECT * FROM personal_ledger_group_payments WHERE id = ? LIMIT 1')
        .get(pid);
      return {
        payment: this._mapPersonalLedgerGroupPaymentRow(updatedRow),
        revokedEntriesCount: Number(res.changes || 0),
        group: this.getPersonalLedgerGroupEnriched(row.group_id),
      };
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  getPersonalLedgerOverview({ q = '', person = '', kind = '', groupId = '' } = {}) {
    const personFilter = String(person || '').trim();
    const kindFilter = String(kind || '').trim();
    if (kindFilter && !PERSONAL_LEDGER_KIND_SET.has(kindFilter)) {
      throw makeHttpError(400, `无效的筛选类型: ${kindFilter}`);
    }
    const groupIdFilter = String(groupId || '').trim();
    const keyword = String(q || '').trim().toLowerCase();

    const categories = this.listPersonalLedgerCategories();
    const categoryMap = new Map(categories.map((c) => [c.id, c]));

    const rawEntries = this.db
      .prepare(`
        SELECT * FROM personal_ledger_entries
        WHERE deleted_at = ''
        ORDER BY date DESC, created_at DESC, id DESC
      `)
      .all()
      .map((r) => this._mapPersonalLedgerEntryRow(r));

    const paidByParent = new Map();
    for (const e of rawEntries) {
      if (e.parentId) {
        paidByParent.set(e.parentId, (paidByParent.get(e.parentId) || 0) + e.amount);
      }
    }

    const enrichedEntries = rawEntries.map((e) => {
      const cat = e.categoryId ? categoryMap.get(e.categoryId) : null;
      const isPrincipal = e.kind === 'lend' || e.kind === 'borrow';
      const paidAmount = isPrincipal ? (paidByParent.get(e.id) || 0) : 0;
      return {
        ...e,
        categoryName: cat ? cat.name : '',
        ...(isPrincipal
          ? {
              paidAmount,
              remainingAmount: Math.max(0, e.amount - paidAmount),
            }
          : {}),
      };
    });

    const entryMap = new Map(enrichedEntries.map((e) => [e.id, e]));

    // Build global summary & contacts aggregation across all active entries
    let totalLent = 0;
    let totalCollected = 0;
    let totalBorrowed = 0;
    let totalRepaid = 0;
    let totalGiftOut = 0;
    let totalGiftIn = 0;
    const contactMap = new Map();

    for (const e of enrichedEntries) {
      let c = contactMap.get(e.person);
      if (!c) {
        c = {
          person: e.person,
          lent: 0,
          collected: 0,
          receivable: 0,
          borrowed: 0,
          repaid: 0,
          payable: 0,
          giftOut: 0,
          giftIn: 0,
          entryCount: 0,
          lastDate: '',
        };
        contactMap.set(e.person, c);
      }
      c.entryCount += 1;
      const d = e.date || e.createdAt.slice(0, 10);
      if (d > c.lastDate) c.lastDate = d;

      switch (e.kind) {
        case 'lend':
          totalLent += e.amount;
          c.lent += e.amount;
          break;
        case 'collect':
          totalCollected += e.amount;
          c.collected += e.amount;
          break;
        case 'borrow':
          totalBorrowed += e.amount;
          c.borrowed += e.amount;
          break;
        case 'repay':
          totalRepaid += e.amount;
          c.repaid += e.amount;
          break;
        case 'gift_out':
          totalGiftOut += e.amount;
          c.giftOut += e.amount;
          break;
        case 'gift_in':
          totalGiftIn += e.amount;
          c.giftIn += e.amount;
          break;
        default:
          break;
      }
    }

    const contacts = Array.from(contactMap.values())
      .map((c) => ({
        ...c,
        receivable: c.lent - c.collected,
        payable: c.borrowed - c.repaid,
      }))
      .sort(
        (a, b) =>
          Math.abs(b.receivable) + Math.abs(b.payable) - (Math.abs(a.receivable) + Math.abs(a.payable)) ||
          b.lastDate.localeCompare(a.lastDate) ||
          a.person.localeCompare(b.person)
      );

    const summary = {
      totalLent,
      totalCollected,
      netReceivable: totalLent - totalCollected,
      totalBorrowed,
      totalRepaid,
      netPayable: totalBorrowed - totalRepaid,
      totalGiftOut,
      totalGiftIn,
      contactCount: contacts.length,
      entryCount: enrichedEntries.length,
    };

    // Enrich groups & payments
    const groupRows = this.db
      .prepare("SELECT * FROM personal_ledger_groups WHERE deleted_at = '' ORDER BY created_at DESC, id DESC")
      .all();
    const paymentRows = this.db
      .prepare('SELECT * FROM personal_ledger_group_payments ORDER BY created_at DESC, id DESC')
      .all()
      .map((r) => this._mapPersonalLedgerGroupPaymentRow(r));
    const paymentsByGroup = new Map();
    for (const p of paymentRows) {
      const list = paymentsByGroup.get(p.groupId) || [];
      list.push(p);
      paymentsByGroup.set(p.groupId, list);
    }

    const groups = groupRows.map((row) =>
      this._buildEnrichedGroup(row, entryMap, paidByParent, paymentsByGroup)
    );
    const groupById = new Map(groups.map((g) => [g.id, g]));

    // Filter entries
    let filteredEntries = enrichedEntries;
    if (personFilter) {
      filteredEntries = filteredEntries.filter((e) => e.person === personFilter);
    }
    if (kindFilter) {
      filteredEntries = filteredEntries.filter((e) => e.kind === kindFilter);
    }
    if (groupIdFilter) {
      const targetGroup = groupById.get(groupIdFilter);
      const memberSet = new Set(targetGroup ? targetGroup.memberIds : []);
      filteredEntries = filteredEntries.filter(
        (e) => e.groupId === groupIdFilter || memberSet.has(e.id) || memberSet.has(e.parentId)
      );
    }
    if (keyword) {
      filteredEntries = filteredEntries.filter((e) => {
        const haystack = `${e.person}\n${e.note}\n${e.channel}\n${e.date}\n${e.categoryName}`.toLowerCase();
        return haystack.includes(keyword);
      });
    }

    return {
      summary,
      contacts,
      entries: filteredEntries,
      groups,
      categories,
    };
  }
}
