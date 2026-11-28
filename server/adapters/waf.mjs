import fs from 'node:fs';

const DEFAULT_ENGINE_NAME = 'ModSecurity + OWASP CRS';

const INITIAL_DEMO_ROUTES = [
  { listener: 'default', domain: 'ai.example.com', realUpstream: 'http://10.0.0.31:3000' },
  { listener: 'default', domain: 'media.example.com', realUpstream: 'http://10.0.0.22:8096' },
  { listener: 'default', domain: 'edge.example.com', realUpstream: 'http://10.0.0.12:8443' },
];

const WAF_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

// Disallow ASCII control chars, whitespace, Nginx directive delimiters/quotes/braces/variables/comments
const FORBIDDEN_UPSTREAM_CHARS_RE = /[\x00-\x1f\x7f\s;"'`\\{}$#]/;

function normalizeListener(listener) {
  const val = String(listener || 'default').trim().toLowerCase();
  return val === 'home' ? 'home' : 'default';
}

function normalizeUrlBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function normalizeWafMode(rawMode) {
  const val = String(rawMode || '').trim().toLowerCase();
  if (!val) return 'unknown';
  if (['blocking', 'block', 'on', 'enforce', 'enforcing'].includes(val)) return 'blocking';
  if (['detection', 'detectiononly', 'detect', 'monitor', 'audit'].includes(val)) return 'detection';
  return 'unknown';
}

export function isValidWafDomain(domain) {
  if (typeof domain !== 'string') return false;
  const trimmed = domain.trim();
  if (!trimmed || trimmed !== domain || trimmed.length > 253) return false;
  return WAF_DOMAIN_RE.test(trimmed);
}

function normalizeLoopbackHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]' || h === '0.0.0.0') {
    return '127.0.0.1';
  }
  return h;
}

function extractUrlOrigin(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    const host = normalizeLoopbackHost(u.hostname);
    return `${u.protocol}//${host}:${port}`.toLowerCase();
  } catch {
    return '';
  }
}

export function isValidUpstreamUrl(target, forbiddenUpstreams = []) {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed || trimmed !== target || trimmed.length > 512) return false;
  if (FORBIDDEN_UPSTREAM_CHARS_RE.test(trimmed)) return false;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (!parsed.hostname) return false;
  // Block embedded credentials (user:pass@host) to prevent credential leakage / URL confusion
  if (parsed.username || parsed.password) return false;

  const targetBase = normalizeUrlBase(trimmed).toLowerCase();
  const targetOrigin = extractUrlOrigin(trimmed);

  for (const blocked of forbiddenUpstreams) {
    const blockedBase = normalizeUrlBase(blocked).toLowerCase();
    const blockedOrigin = extractUrlOrigin(blocked);
    if (blockedBase && (targetBase === blockedBase || targetBase.startsWith(`${blockedBase}/`))) {
      return false;
    }
    if (blockedOrigin && targetOrigin === blockedOrigin) {
      return false;
    }
  }

  return true;
}

function sortRoutes(routes) {
  return [...routes].sort((a, b) => {
    if (a.listener !== b.listener) return a.listener.localeCompare(b.listener);
    return a.domain.localeCompare(b.domain);
  });
}

function parseRoutesMap(rawObj) {
  if (!rawObj || typeof rawObj !== 'object') return [];
  const seen = new Map();

  const ingestSection = (sectionObj, listener) => {
    if (!sectionObj || typeof sectionObj !== 'object' || Array.isArray(sectionObj)) return;
    for (const [rawDomain, rawUpstream] of Object.entries(sectionObj)) {
      const domain = String(rawDomain || '').trim().toLowerCase();
      const realUpstream = normalizeUrlBase(rawUpstream);
      if (!domain || !realUpstream) continue;
      seen.set(`${listener}:${domain}`, { listener, domain, realUpstream });
    }
  };

  ingestSection(rawObj.cn, 'default');
  ingestSection(rawObj.default, 'default');
  ingestSection(rawObj.home, 'home');

  return sortRoutes(Array.from(seen.values()));
}

export class WafAdapter {
  constructor(config) {
    this.config = config;
    const wafCfg = config.waf || {};
    this.healthUrl = String(wafCfg.healthUrl || '').trim();
    this.publicUrl = normalizeUrlBase(wafCfg.publicUrl || '');
    this.routesFile = String(wafCfg.routesFile || '').trim();
    this.defaultUpstream = normalizeUrlBase(wafCfg.defaultUpstream || 'http://127.0.0.1:25810');
    this.homeUpstream = normalizeUrlBase(wafCfg.homeUpstream || 'http://127.0.0.1:25811');
    this.syncUrl = String(wafCfg.syncUrl || '').trim();
    this.syncToken = String(wafCfg.syncToken || '').trim();
    this.isLiveConfigured = Boolean(this.healthUrl || this.routesFile || this.syncUrl);
    this.isDemo = !this.isLiveConfigured && Boolean(config.demoMode);
    this._demoRoutes = INITIAL_DEMO_ROUTES.map((r) => ({ ...r }));
    this._cachedRoutes = this.isDemo ? this._demoRoutes.map((r) => ({ ...r })) : [];
  }

  isValidWafDomain(domain) {
    return isValidWafDomain(domain);
  }

  isValidUpstreamUrl(target) {
    return isValidUpstreamUrl(target, [this.defaultUpstream, this.homeUpstream]);
  }

  isWafUpstreamTarget(target) {
    const normTarget = normalizeUrlBase(target).toLowerCase();
    if (!normTarget) return false;
    const targetOrigin = extractUrlOrigin(normTarget);
    for (const wafEntry of [this.defaultUpstream, this.homeUpstream]) {
      const normEntry = normalizeUrlBase(wafEntry).toLowerCase();
      const entryOrigin = extractUrlOrigin(normEntry);
      if (normEntry && (normTarget === normEntry || normTarget.startsWith(`${normEntry}/`))) {
        return true;
      }
      if (entryOrigin && targetOrigin === entryOrigin) {
        return true;
      }
    }
    return false;
  }

  _readRoutesFile() {
    if (!this.routesFile) {
      return { routes: this._cachedRoutes, error: '' };
    }
    try {
      const raw = fs.readFileSync(this.routesFile, 'utf8');
      const parsed = JSON.parse(raw);
      const routes = parseRoutesMap(parsed);
      this._cachedRoutes = routes;
      return { routes, error: '' };
    } catch (err) {
      return {
        routes: this._cachedRoutes,
        error: `Failed to read WAF routes file: ${err.message}`,
      };
    }
  }

  async getStatus() {
    if (this.isDemo) {
      const routes = sortRoutes(this._demoRoutes.map((r) => ({ ...r })));
      this._cachedRoutes = routes;
      return {
        mode: 'demo',
        status: 'demo',
        engine: DEFAULT_ENGINE_NAME,
        wafMode: 'blocking',
        publicUrl: this.publicUrl || 'http://127.0.0.1:25700',
        defaultUpstream: this.defaultUpstream,
        homeUpstream: this.homeUpstream,
        syncEnabled: true,
        protectedCount: routes.length,
        routes,
        message: '',
      };
    }

    if (!this.isLiveConfigured) {
      this._cachedRoutes = [];
      return {
        mode: 'unconfigured',
        status: 'unconfigured',
        engine: DEFAULT_ENGINE_NAME,
        wafMode: 'unknown',
        publicUrl: this.publicUrl,
        defaultUpstream: this.defaultUpstream,
        homeUpstream: this.homeUpstream,
        syncEnabled: false,
        protectedCount: 0,
        routes: [],
        message: 'WAF is not configured',
      };
    }

    const { routes, error: routesError } = this._readRoutesFile();
    const errors = [];
    if (routesError) errors.push(routesError);

    let healthOk = !this.healthUrl;
    let engine = DEFAULT_ENGINE_NAME;
    let wafMode = 'unknown';
    let protectedCount = routes.length;

    if (this.healthUrl) {
      try {
        const res = await fetch(this.healthUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const payload = await res.json().catch(() => ({}));
        const rawStatus = String(payload?.status || 'ok').trim().toLowerCase();
        if (['error', 'unhealthy', 'down', 'fail', 'failed'].includes(rawStatus)) {
          healthOk = false;
          errors.push(`WAF reported status: ${rawStatus}`);
        } else {
          healthOk = true;
        }
        if (payload?.engine) {
          engine = String(payload.engine);
        }
        wafMode = normalizeWafMode(payload?.mode ?? payload?.wafMode ?? payload?.waf_mode);
        const reportedCount = Number(
          payload?.protected_routes ?? payload?.protectedRoutes ?? payload?.protectedCount
        );
        if (Number.isFinite(reportedCount) && reportedCount >= 0) {
          protectedCount = Math.round(reportedCount);
        }
      } catch (err) {
        healthOk = false;
        errors.push(`WAF health check failed: ${err.message}`);
      }
    }

    const connected = healthOk && !routesError;
    return {
      mode: 'live',
      status: connected ? 'connected' : 'error',
      engine,
      wafMode,
      publicUrl: this.publicUrl,
      defaultUpstream: this.defaultUpstream,
      homeUpstream: this.homeUpstream,
      syncEnabled: Boolean(this.syncUrl),
      protectedCount,
      routes,
      message: errors.join('; '),
    };
  }

  getWafUpstreamForListener(listener) {
    return normalizeListener(listener) === 'home' ? this.homeUpstream : this.defaultUpstream;
  }

  resolveRealUpstream(listener, domain, currentTarget, routesOverride = null) {
    const normListener = normalizeListener(listener);
    const normDomain = String(domain || '').trim().toLowerCase();
    const normTarget = normalizeUrlBase(currentTarget).toLowerCase();
    const wafUpstream = this.getWafUpstreamForListener(normListener);
    const normWafEntry = wafUpstream.toLowerCase();

    let routes = Array.isArray(routesOverride) ? routesOverride : null;
    if (!routes) {
      if (this.isDemo) {
        routes = this._demoRoutes;
      } else if (this.routesFile) {
        routes = this._readRoutesFile().routes;
      } else {
        routes = this._cachedRoutes;
      }
    }

    const matched = routes.find(
      (r) =>
        normalizeListener(r.listener) === normListener &&
        String(r.domain || '').trim().toLowerCase() === normDomain
    );

    const pointsToWaf =
      Boolean(normTarget && normWafEntry) &&
      (normTarget === normWafEntry || normTarget.startsWith(`${normWafEntry}/`));

    if (matched && pointsToWaf) {
      return {
        viaWaf: true,
        registered: true,
        realUpstream: matched.realUpstream,
        wafUpstream,
      };
    }

    if (matched) {
      return {
        viaWaf: false,
        registered: true,
        realUpstream: matched.realUpstream,
        wafUpstream,
      };
    }

    return {
      viaWaf: false,
      registered: false,
      realUpstream: '',
      wafUpstream,
    };
  }

  async syncRoute({ listener, domain, upstream = '', enabled }) {
    const normListener = normalizeListener(listener);
    const normDomain = String(domain || '').trim().toLowerCase();

    if (!isValidWafDomain(normDomain)) {
      const err = new Error(`Invalid WAF domain: ${String(domain || '')}`);
      err.statusCode = 400;
      throw err;
    }

    const isEnable = Boolean(enabled);
    const cleanUpstream = normalizeUrlBase(upstream);
    if (isEnable && !this.isValidUpstreamUrl(cleanUpstream)) {
      const err = new Error(
        `Invalid WAF upstream URL (must be http/https without injection chars or WAF loopback): ${String(upstream || '')}`
      );
      err.statusCode = 400;
      throw err;
    }

    if (this.isDemo) {
      const idx = this._demoRoutes.findIndex(
        (r) => normalizeListener(r.listener) === normListener && r.domain === normDomain
      );
      if (isEnable) {
        if (idx >= 0) {
          this._demoRoutes[idx] = {
            listener: normListener,
            domain: normDomain,
            realUpstream: cleanUpstream,
          };
        } else {
          this._demoRoutes.push({
            listener: normListener,
            domain: normDomain,
            realUpstream: cleanUpstream,
          });
          this._demoRoutes = sortRoutes(this._demoRoutes);
        }
      } else if (idx >= 0) {
        this._demoRoutes.splice(idx, 1);
      }
      this._cachedRoutes = this._demoRoutes.map((r) => ({ ...r }));
      return {
        ok: true,
        mode: 'demo',
        action: isEnable ? 'upsert' : 'remove',
        listener: normListener,
        domain: normDomain,
        realUpstream: isEnable ? cleanUpstream : '',
        protectedCount: this._demoRoutes.length,
      };
    }

    if (this.syncUrl) {
      const syncListener = normListener === 'home' ? 'home' : 'cn';
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (this.syncToken) {
        headers.Authorization = `Bearer ${this.syncToken}`;
      }

      let res;
      try {
        res = await fetch(this.syncUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: isEnable ? 'upsert' : 'remove',
            listener: syncListener,
            domain: normDomain,
            upstream: isEnable ? cleanUpstream : undefined,
          }),
          signal: AbortSignal.timeout(8000),
        });
      } catch (err) {
        const wrapped = new Error(`WAF sync hook request failed: ${err.message}`);
        wrapped.statusCode = 502;
        throw wrapped;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const wrapped = new Error(
          `WAF sync hook rejected request (HTTP ${res.status}): ${text.slice(0, 160)}`
        );
        wrapped.statusCode = res.status >= 400 && res.status < 500 ? res.status : 502;
        throw wrapped;
      }

      const payload = await res.json().catch(() => ({}));

      // Keep local cache immediately consistent even before routesFile is re-read
      const nextCache = this._cachedRoutes.filter(
        (r) => !(normalizeListener(r.listener) === normListener && r.domain === normDomain)
      );
      if (isEnable) {
        nextCache.push({
          listener: normListener,
          domain: normDomain,
          realUpstream: cleanUpstream,
        });
      }
      this._cachedRoutes = sortRoutes(nextCache);

      const reportedCount = Number(
        payload?.protectedCount ?? payload?.protected_routes ?? this._cachedRoutes.length
      );
      return {
        ok: true,
        mode: 'live-sync',
        action: isEnable ? 'upsert' : 'remove',
        listener: normListener,
        domain: normDomain,
        realUpstream: isEnable ? cleanUpstream : '',
        protectedCount: Number.isFinite(reportedCount) ? reportedCount : this._cachedRoutes.length,
      };
    }

    // No WAF_SYNC_URL configured: allow safe toggle only if already registered in read-only WAF_ROUTES_FILE
    const { routes } = this._readRoutesFile();
    const existing = routes.find(
      (r) => normalizeListener(r.listener) === normListener && r.domain === normDomain
    );
    if (existing) {
      return {
        ok: true,
        mode: 'readonly-existing',
        action: isEnable ? 'upsert' : 'remove',
        listener: normListener,
        domain: normDomain,
        realUpstream: existing.realUpstream,
        protectedCount: routes.length,
      };
    }

    const err = new Error(
      `域名 ${normDomain} (${normListener}) 未在只读 WAF 路由表中登记，请配置 WAF_SYNC_URL 以启用任意规则动态开关 WAF`
    );
    err.statusCode = 400;
    throw err;
  }

  _sanitizePath(rawPath) {
    const str = String(rawPath || '/').trim();
    if (!str) return '/';
    const qIdx = str.indexOf('?');
    if (qIdx === -1) return str.slice(0, 512);
    const base = str.slice(0, qIdx);
    const query = str.slice(qIdx + 1);
    const redactedQuery = query.replace(
      /((?:^|&)(?:token|password|passwd|secret|api_?key|auth|cookie|session|uuid|key)=)([^&]*)/gi,
      '$1[redacted]'
    );
    return `${base}?${redactedQuery}`.slice(0, 512);
  }

  async getRecentLogs(hours = 24) {
    const safeHours = Math.min(720, Math.max(1, Math.round(Number(hours) || 24)));

    if (this.isDemo) {
      const now = Date.now();
      return [
        {
          dedupeKey: 'demo:waf:sqli:ai.example.com',
          createdAt: new Date(now - 25 * 60 * 1000).toISOString(),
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
          dedupeKey: 'demo:waf:probe:edge.example.com',
          createdAt: new Date(now - 2 * 3600 * 1000).toISOString(),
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
      ];
    }

    if (!this.syncUrl) {
      return [];
    }

    let logsUrl;
    try {
      const u = new URL('/logs', this.syncUrl);
      u.searchParams.set('hours', String(safeHours));
      logsUrl = u.toString();
    } catch {
      return [];
    }

    const headers = { Accept: 'application/json' };
    if (this.syncToken) {
      headers.Authorization = `Bearer ${this.syncToken}`;
    }

    try {
      const res = await fetch(logsUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const payload = await res.json().catch(() => null);
      const rawItems = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.items)
          ? payload.items
          : Array.isArray(payload?.logs)
            ? payload.logs
            : Array.isArray(payload?.events)
              ? payload.events
              : [];

      const out = [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        const statusCode = Number(item.statusCode ?? item.status_code ?? item.status ?? 0) || 0;
        const isWafHit =
          statusCode === 403 ||
          statusCode === 400 ||
          statusCode === 429 ||
          Boolean(item.blocked || item.ruleId || item.rule_id);
        if (!isWafHit) continue;

        const host = String(item.host || item.domain || item.server_name || '').trim().toLowerCase();
        const method = String(item.method || item.request_method || 'GET').trim().toUpperCase();
        const reqPath = this._sanitizePath(item.path || item.uri || item.request_uri || '/');
        const clientIp = String(item.clientIp || item.client_ip || item.remote_addr || item.ip || '').trim();
        const createdAtRaw = item.createdAt || item.created_at || item.timestamp || item.time || '';
        const createdMs = typeof createdAtRaw === 'number'
          ? (createdAtRaw < 1e12 ? createdAtRaw * 1000 : createdAtRaw)
          : Date.parse(String(createdAtRaw));
        const createdAt = Number.isFinite(createdMs) && createdMs > 0
          ? new Date(createdMs).toISOString()
          : new Date().toISOString();
        const ruleId = String(item.ruleId || item.rule_id || '').trim();
        const message = String(item.message || item.msg || item.detail || '').trim();
        const listener = normalizeListener(item.listener || 'default');
        const durationMs = Math.max(0, Number(item.durationMs ?? item.duration_ms ?? item.latency_ms ?? 0) || 0);
        const dedupeKey = String(
          item.dedupeKey ||
            item.id ||
            `waf:${createdAt}:${host}:${method}:${reqPath.slice(0, 80)}:${statusCode}:${clientIp}`
        ).slice(0, 220);

        out.push({
          dedupeKey,
          createdAt,
          category: 'attack',
          source: 'waf',
          severity: 'danger',
          host,
          listener,
          method,
          path: reqPath,
          statusCode: statusCode || 403,
          clientIp,
          durationMs,
          title:
            String(item.title || '').trim() ||
            `WAF 拦截异常请求${ruleId ? ` (Rule ${ruleId})` : ''} [${statusCode || 403}]`,
          detail:
            message ||
            `${method} ${host}${reqPath} 被边缘 WAF 拦截 (HTTP ${statusCode || 403})`,
          retentionTier: 'permanent',
        });
      }
      return out;
    } catch {
      return [];
    }
  }
}
