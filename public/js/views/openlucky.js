import { apiGet, apiPost, apiPut, apiDelete } from '../api.js';
import { store } from '../state.js';
import {
  esc,
  fmtBytes,
  fmtDate,
  fmtRelative,
  toast,
  openDrawer,
  closeDrawer,
  openModal,
  closeModal,
  confirmAction,
  copyText,
  badgeHtml,
  emptyStateHtml,
  skeletonCardsHtml,
  ringGaugeSvg,
  bindSegmentedIndicators,
  bindPopoverMenus,
} from '../components.js';
import { animateCountUps, staggerReveal } from '../effects.js';

/* ============================================================================
 * Inline SVG Icons (Crisp 1.8px stroke, Apple Home × Cloudflare × Vercel feel)
 * ============================================================================ */
const ICONS = {
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  extLink:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 14L20 4"/><path d="M20 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4"/></svg>',
  more:
    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  lock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  archive:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z"/><path d="M2 4h20v3H2z"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
  globe:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>',
  sparkles:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16z"/></svg>',
  media:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><polygon points="10 9.5 15.5 12 10 14.5 10 9.5" fill="currentColor" stroke="none"/></svg>',
  folder:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.6l2 2.4H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>',
  activity:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 12 7.5 12 10.5 5 14 19 17 12 21 12"/></svg>',
  cube:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><polyline points="12 12 20 7.5"/><polyline points="12 12 12 21"/><polyline points="12 12 4 7.5"/></svg>',
  link:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.2 4.7"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 1 0 7.07 7.07l1.6-1.6"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  grid:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/></svg>',
  list:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="8" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
  sliders:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.2" fill="var(--bg-surface)"/><circle cx="15" cy="17" r="2.2" fill="var(--bg-surface)"/></svg>',
};

/* ============================================================================
 * Domain, Certificate, Security & Group Semantics Helpers
 * ============================================================================ */
function certTone(daysLeft) {
  const d = Number(daysLeft);
  if (!Number.isFinite(d)) return 'neutral';
  if (d < 15) return 'danger';
  if (d <= 30) return 'warn';
  return 'ok';
}

function certPct(daysLeft) {
  const d = Number(daysLeft);
  if (!Number.isFinite(d)) return 0;
  return Math.max(0, Math.min(100, Math.round((d / 90) * 100)));
}

function renderRing(daysLeft, size = 52) {
  const d = Number(daysLeft);
  const pct = certPct(d);
  const tone = certTone(d);
  const label = Number.isFinite(d) ? `${d}` : '—';
  const sublabel = Number.isFinite(d) ? (size >= 64 ? '天剩余' : '天') : '';
  return ringGaugeSvg(pct, {
    size,
    stroke: size >= 64 ? 6 : 5,
    tone,
    label,
    sublabel,
  });
}

function matchesWildcard(domain, pattern) {
  const d = String(domain || '').trim().toLowerCase();
  const p = String(pattern || '').trim().toLowerCase();
  if (!d || !p) return false;
  if (d === p) return true;
  if (p.startsWith('*.')) {
    const suffix = p.slice(1);
    const prefix = d.slice(0, -suffix.length);
    return d.endsWith(suffix) && prefix.length > 0 && !prefix.includes('.');
  }
  return false;
}

function findRecommendedCertId(domain, certs = []) {
  const d = String(domain || '').trim().toLowerCase();
  if (!d || !Array.isArray(certs)) return '';
  for (const c of certs) {
    const domains = Array.isArray(c.domains) ? c.domains : [];
    if (domains.some((p) => String(p).toLowerCase() === d)) return String(c.id);
  }
  for (const c of certs) {
    const domains = Array.isArray(c.domains) ? c.domains : [];
    if (domains.some((p) => matchesWildcard(d, p))) return String(c.id);
  }
  return '';
}

function normalizeListener(rule) {
  const raw = String(rule?.listener || rule?.listenerName || rule?.listenerId || '').toLowerCase();
  if (raw.includes('home') || raw === 'lan' || raw === 'internal') return 'home';
  return 'default';
}

function cleanServiceTitle(pair) {
  const raw = pair?.defaultRule?.name || pair?.homeRule?.name || pair?.domain || '未命名服务';
  const cleaned = String(raw)
    .replace(/\s*[\(\[（【]?\s*(external|ext|wan|public|default|lan|home|internal|公网|外网|内网)\s*[\)\]）】]?\s*$/i, '')
    .replace(/\s*[-–—·]\s*(external|wan|lan|home|公网|内网)\s*$/i, '')
    .trim();
  if (cleaned) return cleaned;
  const host = String(pair?.domain || '').split('.')[0];
  return host ? host.charAt(0).toUpperCase() + host.slice(1) : '未命名服务';
}

function shortTarget(target) {
  const s = String(target || '').trim();
  if (!s) return '—';
  return s.replace(/^http:\/\//i, '');
}

function shortCertLabel(certName) {
  const s = String(certName || '').trim();
  if (!s) return '';
  return s.replace(/\s*\(wildcard\)\s*/i, '').trim();
}

function getRuleSecurity(rule) {
  if (!rule) return { sanitize: false, waf: false, sso: false, any: false };
  const opts = rule.options && typeof rule.options === 'object' ? rule.options : {};
  const sanitize = Boolean(rule.sanitizeLanAuthHeader);
  const waf = Boolean(opts.waf || opts.waf_enabled || opts.coraza || rule.waf);
  const sso = Boolean(opts.sso || opts.sso_enabled || opts.forward_auth || opts.oidc || rule.sso);
  return { sanitize, waf, sso, any: sanitize || waf || sso };
}

function isPairProtected(pair) {
  return getRuleSecurity(pair?.defaultRule).any || getRuleSecurity(pair?.homeRule).any;
}

function getGroupStyle(groupName) {
  const s = String(groupName || '').toLowerCase();
  if (/(基础|网络|core|network|gateway|proxy|infra|dns|edge)/.test(s)) {
    return {
      key: 'core',
      color: '#06B6D4',
      bg: 'rgba(6, 182, 212, 0.14)',
      border: 'rgba(6, 182, 212, 0.30)',
      icon: ICONS.globe,
    };
  }
  if (/(ai|智能|llm|gpt|model|agent|bot|chat)/.test(s)) {
    return {
      key: 'ai',
      color: '#A855F7',
      bg: 'rgba(168, 85, 247, 0.14)',
      border: 'rgba(168, 85, 247, 0.30)',
      icon: ICONS.sparkles,
    };
  }
  if (/(媒体|影音|media|video|music|photo|jellyfin|emby|plex|tv|stream)/.test(s)) {
    return {
      key: 'media',
      color: '#F43F5E',
      bg: 'rgba(244, 63, 94, 0.14)',
      border: 'rgba(244, 63, 94, 0.30)',
      icon: ICONS.media,
    };
  }
  if (/(文件|网盘|存储|file|nas|drive|storage|vault|cloud|sync|disk)/.test(s)) {
    return {
      key: 'files',
      color: '#3B82F6',
      bg: 'rgba(59, 130, 246, 0.14)',
      border: 'rgba(59, 130, 246, 0.30)',
      icon: ICONS.folder,
    };
  }
  if (/(运维|监控|开发|ops|devops|monitor|metric|grafana|git|ci|panel|admin)/.test(s)) {
    return {
      key: 'ops',
      color: '#10B981',
      bg: 'rgba(16, 185, 129, 0.14)',
      border: 'rgba(16, 185, 129, 0.30)',
      icon: ICONS.activity,
    };
  }
  return {
    key: 'other',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.14)',
    border: 'rgba(148, 163, 184, 0.28)',
    icon: ICONS.cube,
  };
}

function formatBackupToast(actionMsg, backupFile) {
  return backupFile ? `${actionMsg}（快照：${backupFile}）` : actionMsg;
}

function formatBackupReason(reason) {
  const r = String(reason || '').toLowerCase();
  if (r === 'manual') return { label: '手动备份', tone: 'accent' };
  if (r.startsWith('create-web')) return { label: '新增路由前', tone: 'ok' };
  if (r.startsWith('update-web')) return { label: '更新路由前', tone: 'info' };
  if (r.startsWith('delete-web')) return { label: '删除路由前', tone: 'danger' };
  if (r.startsWith('renew-cert')) return { label: '证书续签前', tone: 'warn' };
  return { label: reason || '写前自动备份', tone: 'neutral' };
}

function flashCopyFeedback(btnEl) {
  if (!btnEl) return;
  if (btnEl._copyResetTimer) clearTimeout(btnEl._copyResetTimer);
  if (!btnEl.dataset.origHtml) btnEl.dataset.origHtml = btnEl.innerHTML;
  btnEl.classList.add('text-ok');
  btnEl.innerHTML = ICONS.check;
  btnEl._copyResetTimer = setTimeout(() => {
    btnEl.classList.remove('text-ok');
    if (btnEl.dataset.origHtml) btnEl.innerHTML = btnEl.dataset.origHtml;
    btnEl._copyResetTimer = null;
  }, 1400);
}

function normalizeOptsForDiff(opts = {}) {
  return {
    http2: opts.http2 !== false,
    http3: Boolean(opts.http3),
    upstreamProtocol: String(opts.upstreamProtocol || opts.upstream_version || 'auto'),
    connectTimeoutSec: Number(opts.connectTimeoutSec ?? opts.connect_timeout ?? 15),
    responseTimeoutSec: Number(opts.responseTimeoutSec ?? opts.response_timeout ?? 60),
    waf: Boolean(opts.waf || opts.waf_enabled),
    sso: Boolean(opts.sso || opts.sso_enabled),
  };
}

function isRuleChanged(existing, next) {
  if (!existing) return true;
  if (String(existing.domain || '').toLowerCase() !== String(next.domain || '').toLowerCase()) return true;
  if (String(existing.name || '') !== String(next.name || '')) return true;
  if (String(existing.target || '') !== String(next.target || '')) return true;
  if (String(existing.groupId || '') !== String(next.groupId || '')) return true;
  if (String(existing.certificateId || '') !== String(next.certificateId || '')) return true;
  if (Boolean(existing.enabled) !== Boolean(next.enabled)) return true;
  if (Boolean(existing.httpsRedirect) !== Boolean(next.httpsRedirect)) return true;
  if (Boolean(existing.preserveHost) !== Boolean(next.preserveHost)) return true;
  if (Boolean(existing.sanitizeLanAuthHeader) !== Boolean(next.sanitizeLanAuthHeader)) return true;
  const a = normalizeOptsForDiff(existing.options || {});
  const b = normalizeOptsForDiff(next.options || {});
  return JSON.stringify(a) !== JSON.stringify(b);
}

/* ============================================================================
 * Main View Entry
 * ============================================================================ */
export async function renderView(containerEl, ctx = {}) {
  let destroyed = false;
  let searchDebounceTimer = null;
  let isComposing = false;
  let segCleanup = null;
  const togglingRuleIds = new Set();

  const state = {
    activeTab: ctx?.tab === 'certs' ? 'certs' : ctx?.tab === 'ddns' ? 'ddns' : 'rules',
    viewMode: 'cards', // cards | list
    data: null,
    search: '',
    groupFilter: 'all',
    scenarioFilter: 'all', // all | dual | lan-only | wan-only | protected | disabled
    certFilter: '', // certificateId for reverse lookup from SSL cert wall
    highlightCertId: '',
    renewingCertIds: new Set(),
    backingUp: false,
    loading: true,
    error: null,
    shellMounted: false,
    didInitialAnimate: false,
  };

  containerEl.innerHTML =
    typeof skeletonCardsHtml === 'function'
      ? `<div style="padding:20px 24px;">${skeletonCardsHtml(6)}</div>`
      : `<div style="padding:24px;" class="muted">加载中…</div>`;

  /* --------------------------------------------------------------------------
   * Data Derivations
   * -------------------------------------------------------------------------- */
  function getCertMap() {
    const certs = Array.isArray(state.data?.certificates) ? state.data.certificates : [];
    return new Map(certs.map((c) => [String(c.id), c]));
  }

  function getGroupMap() {
    const groups = Array.isArray(state.data?.groups) ? state.data.groups : [];
    return new Map(groups.map((g) => [String(g.id), g.name]));
  }

  function computePairedDomains() {
    if (Array.isArray(state.data?.pairedDomains) && state.data.pairedDomains.length > 0) {
      return state.data.pairedDomains;
    }
    const rules = Array.isArray(state.data?.webRules) ? state.data.webRules : [];
    const certMap = getCertMap();
    const groupMap = getGroupMap();
    const map = new Map();

    for (const r of rules) {
      const domain = String(r.domain || r.host || r.name || 'unknown').toLowerCase();
      if (!map.has(domain)) {
        const cert = certMap.get(String(r.certificateId || ''));
        map.set(domain, {
          domain,
          groupId: r.groupId ?? '',
          groupName: r.groupName || groupMap.get(String(r.groupId || '')) || '默认分组',
          defaultRule: null,
          homeRule: null,
          allEnabled: true,
          certificateId: r.certificateId || '',
          certName: cert?.name || '',
          certDaysLeft: cert?.daysLeft ?? null,
        });
      }
      const entry = map.get(domain);
      const lst = normalizeListener(r);
      if (lst === 'home') entry.homeRule = r;
      else entry.defaultRule = r;
      if (!r.enabled) entry.allEnabled = false;
      if (!entry.certificateId && r.certificateId) {
        const cert = certMap.get(String(r.certificateId));
        entry.certificateId = r.certificateId;
        entry.certName = cert?.name || '';
        entry.certDaysLeft = cert?.daysLeft ?? null;
      }
    }
    return Array.from(map.values()).sort((a, b) => a.domain.localeCompare(b.domain));
  }

  function computeMetrics(pairs) {
    const d = state.data || {};
    const certs = Array.isArray(d.certificates) ? d.certificates : [];
    const backups = Array.isArray(d.backups) ? d.backups : [];
    const rules = Array.isArray(d.webRules) ? d.webRules : [];

    let dualCount = 0;
    let lanOnlyCount = 0;
    let wanOnlyCount = 0;
    let disabledCount = 0;
    let protectedServicesCount = 0;

    let wanTotal = 0;
    let wanProtected = 0;
    let sanitizeCount = 0;
    let wafCount = 0;
    let ssoCount = 0;

    for (const p of pairs) {
      const hasDef = Boolean(p.defaultRule);
      const hasHome = Boolean(p.homeRule);
      if (hasDef && hasHome) dualCount += 1;
      else if (hasHome) lanOnlyCount += 1;
      else if (hasDef) wanOnlyCount += 1;

      if ((p.defaultRule && !p.defaultRule.enabled) || (p.homeRule && !p.homeRule.enabled)) {
        disabledCount += 1;
      }
      if (isPairProtected(p)) protectedServicesCount += 1;

      if (p.defaultRule) {
        wanTotal += 1;
        const sec = getRuleSecurity(p.defaultRule);
        if (sec.any) wanProtected += 1;
        if (sec.sanitize) sanitizeCount += 1;
        if (sec.waf) wafCount += 1;
        if (sec.sso) ssoCount += 1;
      }
    }

    const daysNums = certs.map((c) => Number(c.daysLeft)).filter((v) => Number.isFinite(v));
    const minDays = daysNums.length ? Math.min(...daysNums) : null;
    const expiringSoon = certs.filter((c) => Number.isFinite(Number(c.daysLeft)) && Number(c.daysLeft) <= 14).length;

    return {
      servicesTotal: pairs.length,
      rulesTotal: rules.length,
      dualCount,
      lanOnlyCount,
      wanOnlyCount,
      disabledCount,
      protectedServicesCount,
      wanTotal,
      wanProtected,
      sanitizeCount,
      wafCount,
      ssoCount,
      certsTotal: certs.length,
      minDays,
      expiringSoon,
      backupsCount: backups.length,
      latestBackup: backups[0] || null,
    };
  }

  function filterPairs(pairs) {
    const q = state.search.trim().toLowerCase();
    return pairs.filter((p) => {
      if (state.groupFilter !== 'all' && String(p.groupId || '') !== String(state.groupFilter)) {
        return false;
      }
      if (state.certFilter && String(p.certificateId || '') !== String(state.certFilter)) {
        return false;
      }
      const hasDef = Boolean(p.defaultRule);
      const hasHome = Boolean(p.homeRule);
      const anyDisabled = (p.defaultRule && !p.defaultRule.enabled) || (p.homeRule && !p.homeRule.enabled);

      if (state.scenarioFilter === 'dual' && !(hasDef && hasHome)) return false;
      if (state.scenarioFilter === 'lan-only' && !(hasHome && !hasDef)) return false;
      if (state.scenarioFilter === 'wan-only' && !(hasDef && !hasHome)) return false;
      if (state.scenarioFilter === 'protected' && !isPairProtected(p)) return false;
      if (state.scenarioFilter === 'disabled' && !anyDisabled) return false;

      if (!q) return true;
      const defSec = getRuleSecurity(p.defaultRule);
      const hay = [
        cleanServiceTitle(p),
        p.domain,
        p.groupName,
        p.certName,
        p.defaultRule?.name,
        p.defaultRule?.target,
        p.homeRule?.name,
        p.homeRule?.target,
        defSec.waf ? 'waf' : '',
        defSec.sso ? 'sso' : '',
        defSec.sanitize ? '清洗头 sanitize' : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function countServicesByCert(pairs) {
    const counts = new Map();
    for (const p of pairs) {
      const cid = String(p.certificateId || '');
      if (!cid) continue;
      counts.set(cid, (counts.get(cid) || 0) + 1);
    }
    return counts;
  }

  /* --------------------------------------------------------------------------
   * Data Fetching
   * -------------------------------------------------------------------------- */
  async function fetchOverview(silent = false) {
    if (!silent) {
      state.loading = true;
      state.error = null;
    }
    try {
      const res = await apiGet('/api/openlucky/overview');
      if (destroyed) return;
      state.data = res || {
        mode: 'demo',
        status: 'demo',
        publicUrl: '',
        groups: [],
        webRules: [],
        pairedDomains: [],
        certificates: [],
        ddns: [],
        backups: [],
        summary: {},
      };
      state.loading = false;
      state.error = null;

      if (!state.shellMounted) {
        renderShell();
      } else {
        updateShellChrome();
        renderStage();
      }

      if (silent && typeof ctx?.refreshOverview === 'function') {
        ctx.refreshOverview().catch(() => {});
      }
    } catch (err) {
      if (destroyed) return;
      state.loading = false;
      state.error = err?.message || '获取 OpenLucky 数据失败';
      state.shellMounted = false;
      renderErrorState();
    }
  }

  function renderErrorState() {
    containerEl.innerHTML = `
      <section style="padding:24px;">
        <div class="bento-card" style="padding:24px;">
          ${emptyStateHtml({
            title: 'OpenLucky 数据加载失败',
            desc: state.error || '无法连接 OpenLucky 接口，请检查网络或凭据配置。',
            actionHtml: '<button type="button" class="btn btn-primary" id="btn-retry-ol">↻ 重试加载</button>',
          })}
        </div>
      </section>
    `;
    containerEl.querySelector('#btn-retry-ol')?.addEventListener('click', () => fetchOverview(false));
  }

  /* --------------------------------------------------------------------------
   * Shell Chrome Builders (Header, 4 Bento KPIs, Segmented Tabs, Dual Filter Bar)
   * -------------------------------------------------------------------------- */
  function buildHeaderHtml(m) {
    const d = state.data || {};
    const appState = store?.get ? store.get() : store;
    const publicUrl = d.publicUrl || appState?.app?.openluckyPublicUrl || '';

    const isErr = d.status === 'error';
    const isDemo = !isErr && (d.mode === 'demo' || d.status === 'demo');
    const dotTone = isErr ? 'danger' : isDemo ? 'warn' : 'ok';
    const modeLabel = isErr ? '连接异常' : isDemo ? 'DEMO' : 'LIVE';

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h1 style="font-size:22px;font-weight:700;letter-spacing:-0.025em;color:var(--text-primary);margin:0;">反代与证书</h1>
            <span class="badge badge-${dotTone}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-family:var(--font-mono);font-size:11px;font-weight:600;">
              <span class="pulse-dot ${dotTone} ping"></span>
              ${modeLabel}
            </span>
          </div>
          <div class="muted" style="font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span><strong class="mono" style="color:var(--text-secondary);">${m.servicesTotal}</strong> 个服务 · <strong class="mono" style="color:var(--text-secondary);">${m.rulesTotal}</strong> 条规则</span>
            ${d.message ? `<span class="text-danger">· ${esc(d.message)}</span>` : ''}
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="btn-add-route">
            ${ICONS.plus}
            <span>新增路由</span>
          </button>
          <button type="button" class="btn btn-tonal" id="btn-header-snapshots">
            ${ICONS.archive}
            <span>快照 (${m.backupsCount})</span>
          </button>
          ${
            publicUrl
              ? `<a class="btn btn-ghost" href="${esc(publicUrl)}" target="_blank" rel="noopener noreferrer">
                  <span>OpenLucky 原生后台 ↗</span>
                </a>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function buildKpiGridHtml(m) {
    const certT = certTone(m.minDays);
    const certTextCls = certT === 'danger' ? 'text-danger' : certT === 'warn' ? 'text-warn' : certT === 'ok' ? 'text-ok' : '';
    const isProtectedActive = state.activeTab === 'rules' && state.scenarioFilter === 'protected';
    const isAllActive =
      state.activeTab === 'rules' &&
      state.groupFilter === 'all' &&
      state.scenarioFilter === 'all' &&
      !state.certFilter;

    return `
      <div class="bento-grid-4">
        <!-- KPI 1: 服务覆盖 -->
        <div class="bento-card bento-kpi interactive reveal-item ${isAllActive ? 'is-active' : ''}" role="button" tabindex="0" data-kpi-action="reset-all" title="点击查看全部反代服务">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="muted" style="font-size:12px;font-weight:500;">服务覆盖</span>
            <span class="badge badge-neutral mono">${m.rulesTotal} 条规则</span>
          </div>
          <div style="display:flex;align-items:baseline;gap:6px;margin-top:4px;">
            <span class="mono" data-countup="${m.servicesTotal}" style="font-size:28px;font-weight:700;letter-spacing:-0.03em;line-height:1.1;">${m.servicesTotal}</span>
            <span class="muted" style="font-size:12px;">个聚合服务</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:auto;font-size:11.5px;flex-wrap:wrap;">
            <span style="display:inline-flex;align-items:center;gap:4px;color:var(--ok-text);"><i style="width:6px;height:6px;border-radius:50%;background:var(--ok);display:inline-block;"></i>双端 <strong class="mono">${m.dualCount}</strong></span>
            <span style="display:inline-flex;align-items:center;gap:4px;color:var(--accent-text);"><i style="width:6px;height:6px;border-radius:50%;background:var(--accent);display:inline-block;"></i>仅内网 <strong class="mono">${m.lanOnlyCount}</strong></span>
            <span style="display:inline-flex;align-items:center;gap:4px;color:var(--indigo-text);"><i style="width:6px;height:6px;border-radius:50%;background:var(--indigo);display:inline-block;"></i>仅公网 <strong class="mono">${m.wanOnlyCount}</strong></span>
          </div>
        </div>

        <!-- KPI 2: SSL 证书健康 -->
        <div class="bento-card bento-kpi interactive reveal-item ${state.activeTab === 'certs' ? 'is-active' : ''}" role="button" tabindex="0" data-kpi-action="goto-certs" title="点击进入 SSL 证书墙">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;height:100%;">
            <div style="display:flex;flex-direction:column;justify-content:space-between;min-width:0;flex:1;height:100%;">
              <span class="muted" style="font-size:12px;font-weight:500;">SSL 证书健康</span>
              <div style="display:flex;align-items:baseline;gap:5px;margin-top:4px;">
                <span class="mono ${certTextCls}" style="font-size:26px;font-weight:700;letter-spacing:-0.03em;line-height:1.1;">
                  ${m.minDays !== null ? `${m.minDays}` : '—'}
                </span>
                <span class="muted" style="font-size:12px;">${m.minDays !== null ? '天最短剩余' : '无证书'}</span>
              </div>
              <div class="muted" style="font-size:11.5px;margin-top:auto;">
                共 <strong class="mono" style="color:var(--text-secondary);">${m.certsTotal}</strong> 张${m.expiringSoon > 0 ? ` · <span class="text-danger">${m.expiringSoon} 张即将到期</span>` : ' · 全部健康'}
              </div>
            </div>
            <div style="flex-shrink:0;display:flex;align-items:center;">
              ${renderRing(m.minDays, 54)}
            </div>
          </div>
        </div>

        <!-- KPI 3: 安全防护覆盖 -->
        <div class="bento-card bento-kpi interactive reveal-item ${isProtectedActive ? 'is-active' : ''}" role="button" tabindex="0" data-kpi-action="filter-protected" title="点击筛选经 WAF / SSO / 清洗头保护的服务">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="muted" style="font-size:12px;font-weight:500;">安全防护覆盖</span>
            ${badgeHtml(m.wanTotal > 0 ? `${Math.round((m.wanProtected / m.wanTotal) * 100)}% 公网` : '无公网入口', m.wanProtected === m.wanTotal && m.wanTotal > 0 ? 'ok' : 'accent')}
          </div>
          <div style="display:flex;align-items:baseline;gap:6px;margin-top:4px;">
            <span class="mono" data-countup="${m.wanProtected}" style="font-size:28px;font-weight:700;letter-spacing:-0.03em;line-height:1.1;">${m.wanProtected}</span>
            <span class="muted mono" style="font-size:13px;">/ ${m.wanTotal} 公网入口</span>
          </div>
          <div class="muted" style="font-size:11.5px;margin-top:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>🛡 清洗头 <strong class="mono" style="color:var(--text-secondary);">${m.sanitizeCount}</strong></span>
            <span>· WAF <strong class="mono" style="color:var(--text-secondary);">${m.wafCount}</strong></span>
            <span>· SSO <strong class="mono" style="color:var(--text-secondary);">${m.ssoCount}</strong></span>
          </div>
        </div>

        <!-- KPI 4: 写前快照守护 -->
        <div class="bento-card bento-kpi interactive reveal-item ${state.activeTab === 'ddns' ? 'is-active' : ''}" role="button" tabindex="0" data-kpi-action="goto-ddns" title="点击查看 DDNS 与备份快照">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="muted" style="font-size:12px;font-weight:500;">写前快照守护</span>
            <button type="button" class="btn btn-tonal btn-sm" id="btn-kpi-backup" ${state.backingUp ? 'disabled' : ''} style="height:24px;padding:0 9px;font-size:11px;">
              ${state.backingUp ? '备份中…' : '立即备份'}
            </button>
          </div>
          <div style="font-size:21px;font-weight:700;letter-spacing:-0.02em;line-height:1.25;margin-top:4px;color:var(--text-primary);">
            ${m.latestBackup?.createdAt ? esc(fmtRelative(m.latestBackup.createdAt)) : '暂无快照'}
          </div>
          <div class="muted truncate" style="font-size:11.5px;margin-top:auto;" title="${esc(m.latestBackup?.filename || '')}">
            ${m.latestBackup ? `已留存 ${m.backupsCount} 份 · ${esc(fmtBytes(m.latestBackup.sizeBytes || 0))}` : '每次写操作前自动留存'}
          </div>
        </div>
      </div>
    `;
  }

  function buildTabsBarHtml(m) {
    const ddnsCount = Array.isArray(state.data?.ddns) ? state.data.ddns.length : 0;
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div class="seg-control" id="ol-main-tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${state.activeTab === 'rules'}" class="${state.activeTab === 'rules' ? 'active' : ''}" data-ol-tab="rules">
            反向代理服务 <span class="mono" id="ol-tab-cnt-rules" style="opacity:0.72;margin-left:3px;">${m.servicesTotal}</span>
          </button>
          <button type="button" role="tab" aria-selected="${state.activeTab === 'certs'}" class="${state.activeTab === 'certs' ? 'active' : ''}" data-ol-tab="certs">
            SSL 证书监控 <span class="mono" id="ol-tab-cnt-certs" style="opacity:0.72;margin-left:3px;">${m.certsTotal}</span>
          </button>
          <button type="button" role="tab" aria-selected="${state.activeTab === 'ddns'}" class="${state.activeTab === 'ddns' ? 'active' : ''}" data-ol-tab="ddns">
            DDNS 与备份快照 <span class="mono" id="ol-tab-cnt-ddns" style="opacity:0.72;margin-left:3px;">${ddnsCount} / ${m.backupsCount}</span>
          </button>
        </div>

        <button type="button" class="btn btn-ghost btn-sm" id="btn-refresh-ol" title="刷新 OpenLucky 实时数据">
          ${ICONS.refresh}
          <span>刷新</span>
        </button>
      </div>
    `;
  }

  function buildGroupChipsHtml(pairs) {
    const groups = Array.isArray(state.data?.groups) ? [...state.data.groups].sort((a, b) => (a.position || 0) - (b.position || 0)) : [];
    const countByGroup = new Map();
    for (const p of pairs) {
      const gid = String(p.groupId || '');
      countByGroup.set(gid, (countByGroup.get(gid) || 0) + 1);
    }

    const chips = [
      `<button type="button" class="chip ${state.groupFilter === 'all' ? 'active' : ''}" data-group-chip="all">
        <span style="width:7px;height:7px;border-radius:50%;background:var(--accent);display:inline-block;"></span>
        <span>全部</span>
        <span class="count mono">${pairs.length}</span>
      </button>`,
      ...groups.map((g) => {
        const st = getGroupStyle(g.name);
        const cnt = countByGroup.get(String(g.id)) || 0;
        const active = String(state.groupFilter) === String(g.id);
        return `
          <button type="button" class="chip ${active ? 'active' : ''}" data-group-chip="${esc(g.id)}">
            <span style="width:7px;height:7px;border-radius:50%;background:${st.color};display:inline-block;"></span>
            <span>${esc(g.name)}</span>
            <span class="count mono">${cnt}</span>
          </button>
        `;
      }),
    ];

    return chips.join('');
  }

  function buildScenarioChipsHtml(m) {
    const items = [
      ['all', '全部', m.servicesTotal],
      ['dual', '双端互通', m.dualCount],
      ['lan-only', '仅内网', m.lanOnlyCount],
      ['wan-only', '仅公网', m.wanOnlyCount],
      ['protected', '经 WAF·SSO', m.protectedServicesCount],
      ['disabled', '已停用', m.disabledCount],
    ];
    return items
      .map(
        ([key, label, cnt]) => `
        <button type="button" class="chip ${state.scenarioFilter === key ? 'active' : ''}" data-scenario-chip="${key}">
          <span>${label}</span>
          ${key !== 'all' ? `<span class="count mono">${cnt}</span>` : ''}
        </button>
      `
      )
      .join('');
  }

  function buildCertFilterChipHtml() {
    if (!state.certFilter) return '';
    const cert = getCertMap().get(String(state.certFilter));
    const label = shortCertLabel(cert?.name) || state.certFilter;
    return `
      <button type="button" class="chip active" id="btn-clear-cert-filter" style="border-color:var(--accent-border);background:var(--accent-dim);color:var(--accent);" title="点击清除证书反查筛选">
        <span>🔒 证书：${esc(label)}</span>
        <span style="margin-left:4px;font-weight:700;">×</span>
      </button>
    `;
  }

  /* --------------------------------------------------------------------------
   * Mount Shell ONCE (Zero IME Disruption!)
   * -------------------------------------------------------------------------- */
  function renderShell() {
    const pairs = computePairedDomains();
    const m = computeMetrics(pairs);

    containerEl.innerHTML = `
      <div class="ol-shell" style="display:flex;flex-direction:column;gap:18px;min-width:0;">
        <header id="ol-header-wrap">${buildHeaderHtml(m)}</header>

        <section id="ol-kpi-wrap">${buildKpiGridHtml(m)}</section>

        <section id="ol-tabs-wrap">${buildTabsBarHtml(m)}</section>

        <!-- Dual-layer Smart Filter Bar: Mounted ONCE, never re-creates #ol-search -->
        <section id="ol-filter-bar" style="display:${state.activeTab === 'rules' ? 'flex' : 'none'};flex-direction:column;gap:10px;">
          <div class="chip-row" id="ol-group-chips" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${buildGroupChipsHtml(pairs)}
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:1;min-width:240px;">
              <div class="search-box" style="position:relative;width:270px;max-width:100%;">
                ${ICONS.search}
                <input id="ol-search" type="search" autocomplete="off" spellcheck="false"
                  placeholder="搜索服务名、域名、上游 IP 或分组…" value="${esc(state.search)}" />
              </div>

              <div class="chip-row" id="ol-scenario-chips" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                ${buildScenarioChipsHtml(m)}
              </div>

              <div id="ol-cert-chip-slot" style="display:inline-flex;align-items:center;">
                ${buildCertFilterChipHtml()}
              </div>
            </div>

            <div class="seg-control" id="ol-view-mode-seg" aria-label="视图切换">
              <button type="button" class="${state.viewMode === 'cards' ? 'active' : ''}" data-ol-view="cards" style="display:inline-flex;align-items:center;gap:5px;">
                <span style="width:13px;height:13px;display:inline-flex;">${ICONS.grid}</span>
                <span>卡片</span>
              </button>
              <button type="button" class="${state.viewMode === 'list' ? 'active' : ''}" data-ol-view="list" style="display:inline-flex;align-items:center;gap:5px;">
                <span style="width:13px;height:13px;display:inline-flex;">${ICONS.list}</span>
                <span>紧凑列表</span>
              </button>
            </div>
          </div>
        </section>

        <!-- Dynamic Stage (Only this container re-renders on search/filter/tab changes) -->
        <main id="ol-stage"></main>
      </div>
    `;

    state.shellMounted = true;
    bindShellEvents();
    renderStage();

    try {
      if (!state.didInitialAnimate) {
        animateCountUps(containerEl);
        staggerReveal(containerEl);
        state.didInitialAnimate = true;
      } else {
        containerEl.querySelectorAll('.reveal-item').forEach((el) => el.classList.add('revealed'));
      }
      if (typeof segCleanup === 'function') segCleanup();
      segCleanup = bindSegmentedIndicators(containerEl);
    } catch {}
  }

  function updateShellChrome() {
    if (!state.shellMounted) {
      renderShell();
      return;
    }
    const pairs = computePairedDomains();
    const m = computeMetrics(pairs);
    const ddnsCount = Array.isArray(state.data?.ddns) ? state.data.ddns.length : 0;

    const headerWrap = containerEl.querySelector('#ol-header-wrap');
    const kpiWrap = containerEl.querySelector('#ol-kpi-wrap');
    const filterBar = containerEl.querySelector('#ol-filter-bar');
    const groupChips = containerEl.querySelector('#ol-group-chips');
    const scenarioChips = containerEl.querySelector('#ol-scenario-chips');
    const certSlot = containerEl.querySelector('#ol-cert-chip-slot');

    if (headerWrap) headerWrap.innerHTML = buildHeaderHtml(m);
    if (kpiWrap) {
      kpiWrap.innerHTML = buildKpiGridHtml(m);
      kpiWrap.querySelectorAll('.reveal-item').forEach((el) => el.classList.add('revealed'));
    }

    // Preserve #ol-main-tabs DOM node so the spring .seg-indicator slides smoothly!
    const cntRules = containerEl.querySelector('#ol-tab-cnt-rules');
    const cntCerts = containerEl.querySelector('#ol-tab-cnt-certs');
    const cntDdns = containerEl.querySelector('#ol-tab-cnt-ddns');
    if (cntRules) cntRules.textContent = String(m.servicesTotal);
    if (cntCerts) cntCerts.textContent = String(m.certsTotal);
    if (cntDdns) cntDdns.textContent = `${ddnsCount} / ${m.backupsCount}`;
    containerEl.querySelectorAll('#ol-main-tabs [data-ol-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-ol-tab') === state.activeTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (filterBar) filterBar.style.display = state.activeTab === 'rules' ? 'flex' : 'none';
    if (groupChips) groupChips.innerHTML = buildGroupChipsHtml(pairs);
    if (scenarioChips) scenarioChips.innerHTML = buildScenarioChipsHtml(m);
    if (certSlot) certSlot.innerHTML = buildCertFilterChipHtml();

    containerEl.querySelectorAll('[data-ol-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-ol-view') === state.viewMode);
    });

    try {
      if (typeof segCleanup === 'function') segCleanup();
      segCleanup = bindSegmentedIndicators(containerEl);
    } catch {}
  }

  function bindShellEvents() {
    // Persistent search input with IME composition guard + 120ms debounce -> ONLY refreshes #ol-stage
    const searchInput = containerEl.querySelector('#ol-search');
    const scheduleStageRefresh = () => {
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        if (destroyed) return;
        renderStage();
      }, 120);
    };

    searchInput?.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    searchInput?.addEventListener('compositionend', (e) => {
      isComposing = false;
      state.search = e.target.value;
      scheduleStageRefresh();
    });
    searchInput?.addEventListener('input', (e) => {
      state.search = e.target.value;
      if (isComposing) return;
      scheduleStageRefresh();
    });

    // Event delegation on shell chrome so updateShellChrome() never loses handlers
    containerEl.addEventListener('click', (e) => {
      const target = e.target;

      // Header actions
      if (target.closest('#btn-add-route')) {
        openRouteDrawer({ mode: 'create' });
        return;
      }
      if (target.closest('#btn-header-snapshots')) {
        switchTab('ddns');
        setTimeout(() => {
          containerEl.querySelector('#ol-snapshots-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 40);
        return;
      }
      if (target.closest('#btn-refresh-ol')) {
        fetchOverview(false);
        return;
      }

      // KPI backup button (stopPropagation so it does not trigger KPI navigation)
      if (target.closest('#btn-kpi-backup')) {
        e.stopPropagation();
        triggerManualBackup();
        return;
      }

      // KPI clickable cards
      const kpiCard = target.closest('[data-kpi-action]');
      if (kpiCard) {
        const action = kpiCard.getAttribute('data-kpi-action');
        if (action === 'reset-all') {
          state.activeTab = 'rules';
          state.groupFilter = 'all';
          state.scenarioFilter = 'all';
          state.certFilter = '';
          updateShellChrome();
          renderStage();
        } else if (action === 'goto-certs') {
          switchTab('certs');
        } else if (action === 'filter-protected') {
          state.activeTab = 'rules';
          state.scenarioFilter = state.scenarioFilter === 'protected' ? 'all' : 'protected';
          updateShellChrome();
          renderStage();
        } else if (action === 'goto-ddns') {
          switchTab('ddns');
        }
        return;
      }

      // Main Tabs
      const tabBtn = target.closest('[data-ol-tab]');
      if (tabBtn) {
        switchTab(tabBtn.getAttribute('data-ol-tab') || 'rules');
        return;
      }

      // Group Chips
      const groupChip = target.closest('[data-group-chip]');
      if (groupChip) {
        state.groupFilter = groupChip.getAttribute('data-group-chip') || 'all';
        updateShellChrome();
        renderStage();
        return;
      }

      // Scenario Chips
      const scenarioChip = target.closest('[data-scenario-chip]');
      if (scenarioChip) {
        state.scenarioFilter = scenarioChip.getAttribute('data-scenario-chip') || 'all';
        updateShellChrome();
        renderStage();
        return;
      }

      // Clear certificate cross-filter chip
      if (target.closest('#btn-clear-cert-filter')) {
        state.certFilter = '';
        updateShellChrome();
        renderStage();
        return;
      }

      // View mode toggle (cards / list)
      const viewBtn = target.closest('[data-ol-view]');
      if (viewBtn) {
        const nextMode = viewBtn.getAttribute('data-ol-view') || 'cards';
        if (state.viewMode !== nextMode) {
          state.viewMode = nextMode;
          updateShellChrome();
          renderStage();
        }
        return;
      }
    });

    // Keyboard activation for clickable KPI cards
    containerEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const kpiCard = e.target.closest?.('[data-kpi-action]');
      if (kpiCard && e.target === kpiCard) {
        e.preventDefault();
        kpiCard.click();
      }
    });
  }

  function switchTab(tab) {
    state.activeTab = ['rules', 'certs', 'ddns'].includes(tab) ? tab : 'rules';
    updateShellChrome();
    renderStage();
  }

  /* --------------------------------------------------------------------------
   * Stage Rendering (Routes Bento Grid / Compact List / SSL Wall / DDNS & Snapshots)
   * -------------------------------------------------------------------------- */
  function renderRouteTrack(pair, side) {
    const rule = side === 'home' ? pair.homeRule : pair.defaultRule;
    const isHome = side === 'home';

    if (!rule) {
      return `
        <div class="route-track route-track-missing" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border-radius:12px;border:1px dashed var(--border-strong);background:transparent;">
          <span class="muted" style="font-size:11.5px;display:inline-flex;align-items:center;gap:6px;">
            <span style="width:6px;height:6px;border-radius:50%;background:var(--text-muted);opacity:0.45;"></span>
            ${isHome ? '内网入口未配置' : '公网入口未配置'}
          </span>
          <button type="button" class="btn btn-ghost btn-sm" style="height:24px;padding:0 8px;font-size:11.5px;color:var(--accent-text);"
            data-quick-complete-domain="${esc(pair.domain)}" data-quick-complete-side="${side}">
            + 补充${isHome ? '内网' : '公网'}入口
          </button>
        </div>
      `;
    }

    const sec = getRuleSecurity(rule);
    const isSplit =
      isHome &&
      pair.defaultRule?.target &&
      pair.homeRule?.target &&
      pair.defaultRule.target !== pair.homeRule.target;

    const tagBg = isHome ? 'var(--accent-dim)' : 'var(--ok-dim)';
    const tagColor = isHome ? 'var(--accent-text)' : 'var(--ok-text)';
    const tagBorder = isHome ? 'var(--accent-border)' : 'var(--ok-border)';

    return `
      <div class="route-track ${rule.enabled ? '' : 'is-off'}" data-track-rule-id="${esc(rule.id)}"
        style="display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:9px 11px;border-radius:12px;border:1px solid var(--border-subtle);background:var(--bg-tonal);transition:opacity 160ms ease,border-color 160ms ease;${rule.enabled ? '' : 'opacity:0.58;'}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;">
            <span style="display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:600;background:${tagBg};color:${tagColor};border:1px solid ${tagBorder};">
              ${isHome ? '内网 home' : '公网 default'}
            </span>
            ${!isHome && sec.sanitize ? '<span class="badge badge-neutral" style="font-size:10px;padding:1px 6px;" title="自动清洗外部伪造内网鉴权头">🛡 清洗头</span>' : ''}
            ${!isHome && sec.sso ? '<span class="badge badge-accent" style="font-size:10px;padding:1px 6px;" title="已启用 SSO 身份认证">🔐 SSO</span>' : ''}
            ${!isHome && sec.waf ? '<span class="badge badge-ok" style="font-size:10px;padding:1px 6px;" title="已启用 WAF 应用防火墙">🛡 WAF</span>' : ''}
            ${isSplit ? '<span class="badge badge-warn" style="font-size:10px;padding:1px 6px;" title="公网与内网转发至不同上游地址">⇄ 内外分流</span>' : ''}
          </div>
          <label class="switch" title="${rule.enabled ? '已启用，点击停用' : '已停用，点击启用'}">
            <input type="checkbox" data-toggle-rule="${esc(rule.id)}" ${rule.enabled ? 'checked' : ''} />
            <span class="switch-thumb"></span>
          </label>
        </div>

        <button type="button" class="mono truncate" data-copy-target="${esc(rule.target || '')}"
          title="点击复制上游地址：${esc(rule.target || '')}"
          style="text-align:left;font-size:11.5px;color:${rule.enabled ? 'var(--text-secondary)' : 'var(--text-muted)'};display:flex;align-items:center;gap:4px;padding:0;">
          <span style="opacity:0.55;">→</span>
          <span class="truncate">${esc(shortTarget(rule.target))}</span>
        </button>
      </div>
    `;
  }

  function renderPopoverMenuHtml(pair) {
    const hasDef = Boolean(pair.defaultRule);
    const hasHome = Boolean(pair.homeRule);
    const rulesCount = (hasDef ? 1 : 0) + (hasHome ? 1 : 0);
    const anyEnabled = Boolean(pair.defaultRule?.enabled || pair.homeRule?.enabled);
    const allEnabled = (!hasDef || pair.defaultRule.enabled) && (!hasHome || pair.homeRule.enabled);

    return `
      <div class="popover-wrap">
        <button type="button" class="btn btn-ghost btn-icon btn-sm popover-trigger" data-popover-trigger
          aria-haspopup="menu" aria-expanded="false" title="更多操作" style="width:28px;height:28px;padding:0;">
          ${ICONS.more}
        </button>
        <div class="popover-menu" data-popover-menu role="menu">
          <button type="button" class="popover-item" data-menu-action="copy-url" data-domain="${esc(pair.domain)}">
            复制完整 HTTPS 地址
          </button>
          ${
            !allEnabled
              ? `<button type="button" class="popover-item" data-menu-action="enable-all" data-domain="${esc(pair.domain)}">
                  一键启用全部入口
                </button>`
              : ''
          }
          ${
            anyEnabled
              ? `<button type="button" class="popover-item" data-menu-action="disable-all" data-domain="${esc(pair.domain)}">
                  一键停用全部入口
                </button>`
              : ''
          }
          <button type="button" class="popover-item" data-menu-action="clone" data-domain="${esc(pair.domain)}">
            克隆为新服务
          </button>
          <div class="popover-sep"></div>
          ${
            hasDef
              ? `<button type="button" class="popover-item danger" data-menu-action="delete-rule" data-rule-id="${esc(pair.defaultRule.id)}">
                  删除公网入口 (default)
                </button>`
              : ''
          }
          ${
            hasHome
              ? `<button type="button" class="popover-item danger" data-menu-action="delete-rule" data-rule-id="${esc(pair.homeRule.id)}">
                  删除内网入口 (home)
                </button>`
              : ''
          }
          ${
            rulesCount > 1
              ? `<button type="button" class="popover-item danger" data-menu-action="delete-service" data-domain="${esc(pair.domain)}">
                  删除整个服务 (${rulesCount} 条规则)
                </button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderCertPillHtml(pair) {
    if (!pair.certificateId && !pair.certName) {
      return `<span class="badge badge-neutral" style="font-size:11px;">未绑定证书</span>`;
    }
    const tone = certTone(pair.certDaysLeft);
    const daysText =
      pair.certDaysLeft !== null && pair.certDaysLeft !== undefined ? `${pair.certDaysLeft}天` : '有效';
    const shortName = shortCertLabel(pair.certName) || '已绑证书';
    return `
      <button type="button" class="badge badge-${tone}" data-jump-cert="${esc(pair.certificateId || '')}"
        title="点击跳转至 SSL 证书监控并高亮该证书"
        style="cursor:pointer;max-width:170px;overflow:hidden;text-overflow:ellipsis;font-size:11px;">
        <span>🔒 ${esc(daysText)} · ${esc(shortName)}</span>
      </button>
    `;
  }

  function renderServiceCardHtml(pair) {
    const title = cleanServiceTitle(pair);
    const gStyle = getGroupStyle(pair.groupName);
    const rulesPresent = [pair.defaultRule, pair.homeRule].filter(Boolean);
    const enabledCount = rulesPresent.filter((r) => r.enabled).length;
    const allOff = rulesPresent.length > 0 && enabledCount === 0;
    const partialOn = enabledCount > 0 && enabledCount < rulesPresent.length;
    const dotTone = allOff ? 'muted' : partialOn ? 'warn' : 'ok';

    return `
      <article class="bento-card reveal-item ${allOff ? 'is-disabled' : ''}" data-service-domain="${esc(pair.domain)}"
        style="display:flex;flex-direction:column;gap:12px;padding:16px;${allOff ? 'opacity:0.74;' : ''}">
        <!-- Card Header -->
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
          <div style="display:flex;align-items:center;gap:11px;min-width:0;flex:1;">
            <div class="icon-tile" style="width:40px;height:40px;border-radius:12px;display:grid;place-items:center;flex-shrink:0;background:${gStyle.bg};color:${gStyle.color};border:1px solid ${gStyle.border};">
              <span style="width:19px;height:19px;display:inline-flex;">${gStyle.icon}</span>
            </div>
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                <span class="pulse-dot ${dotTone}" data-card-dot></span>
                <span class="truncate" style="font-size:14.5px;font-weight:650;color:var(--text-primary);" title="${esc(title)}">${esc(title)}</span>
              </div>
              <button type="button" class="mono truncate" data-copy-url="https://${esc(pair.domain)}"
                title="点击复制 https://${esc(pair.domain)}"
                style="margin-top:2px;font-size:11.5px;color:var(--text-muted);max-width:100%;display:block;text-align:left;padding:0;">
                ${esc(pair.domain)}
              </button>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:3px;flex-shrink:0;">
            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy-btn data-copy-value="https://${esc(pair.domain)}"
              data-copy-label="已复制 https://${esc(pair.domain)}" title="复制 https://${esc(pair.domain)}"
              style="width:28px;height:28px;padding:0;">
              ${ICONS.copy}
            </button>
            <a class="btn btn-ghost btn-icon btn-sm" href="https://${esc(pair.domain)}" target="_blank" rel="noopener noreferrer"
              title="在新标签页访问 https://${esc(pair.domain)}" style="width:28px;height:28px;padding:0;">
              ${ICONS.extLink}
            </a>
          </div>
        </div>

        <!-- Dual Listener Tracks -->
        <div style="display:flex;flex-direction:column;gap:8px;flex:1;">
          ${renderRouteTrack(pair, 'default')}
          ${renderRouteTrack(pair, 'home')}
        </div>

        <!-- Card Footer -->
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:10px;border-top:1px solid var(--border);">
          <div style="min-width:0;overflow:hidden;">
            ${renderCertPillHtml(pair)}
          </div>
          <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
            <button type="button" class="btn btn-tonal btn-sm" data-config-domain="${esc(pair.domain)}">
              配置路由
            </button>
            ${renderPopoverMenuHtml(pair)}
          </div>
        </div>
      </article>
    `;
  }

  function renderCompactListHtml(pairs) {
    return `
      <div class="bento-card" style="padding:0;overflow:visible;">
        <div class="table-wrap" style="overflow-x:auto;overflow-y:visible;">
          <table class="data-table">
            <thead>
              <tr>
                <th>服务与域名</th>
                <th>公网入口 (default)</th>
                <th>内网入口 (home)</th>
                <th>SSL 证书</th>
                <th style="text-align:right;">操作</th>
              </tr>
            </thead>
            <tbody>
              ${pairs
                .map((p) => {
                  const title = cleanServiceTitle(p);
                  const gStyle = getGroupStyle(p.groupName);
                  const def = p.defaultRule;
                  const home = p.homeRule;
                  const defSec = getRuleSecurity(def);
                  return `
                    <tr class="reveal-item">
                      <td>
                        <div style="display:flex;align-items:center;gap:10px;min-width:170px;">
                          <div class="icon-tile" style="width:32px;height:32px;border-radius:9px;display:grid;place-items:center;flex-shrink:0;background:${gStyle.bg};color:${gStyle.color};border:1px solid ${gStyle.border};">
                            <span style="width:15px;height:15px;display:inline-flex;">${gStyle.icon}</span>
                          </div>
                          <div style="min-width:0;">
                            <div style="font-weight:600;font-size:13px;color:var(--text-primary);">${esc(title)}</div>
                            <div class="mono muted" style="font-size:11.5px;">${esc(p.domain)}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        ${
                          def
                            ? `<div style="display:flex;align-items:center;gap:8px;">
                                <label class="switch">
                                  <input type="checkbox" data-toggle-rule="${esc(def.id)}" ${def.enabled ? 'checked' : ''} />
                                  <span class="switch-thumb"></span>
                                </label>
                                <div style="min-width:0;">
                                  <div class="mono truncate" style="font-size:12px;max-width:190px;${def.enabled ? '' : 'opacity:0.5;'}">${esc(shortTarget(def.target))}</div>
                                  <div style="display:flex;gap:4px;margin-top:2px;">
                                    ${defSec.sanitize ? '<span class="muted" style="font-size:10px;">🛡清洗头</span>' : ''}
                                    ${defSec.sso ? '<span class="text-accent" style="font-size:10px;">🔐SSO</span>' : ''}
                                    ${defSec.waf ? '<span class="text-ok" style="font-size:10px;">🛡WAF</span>' : ''}
                                  </div>
                                </div>
                              </div>`
                            : `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--accent);" data-quick-complete-domain="${esc(p.domain)}" data-quick-complete-side="default">+ 补充公网</button>`
                        }
                      </td>
                      <td>
                        ${
                          home
                            ? `<div style="display:flex;align-items:center;gap:8px;">
                                <label class="switch">
                                  <input type="checkbox" data-toggle-rule="${esc(home.id)}" ${home.enabled ? 'checked' : ''} />
                                  <span class="switch-thumb"></span>
                                </label>
                                <div class="mono truncate" style="font-size:12px;max-width:190px;${home.enabled ? '' : 'opacity:0.5;'}">${esc(shortTarget(home.target))}</div>
                              </div>`
                            : `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--accent);" data-quick-complete-domain="${esc(p.domain)}" data-quick-complete-side="home">+ 补充内网</button>`
                        }
                      </td>
                      <td>${renderCertPillHtml(p)}</td>
                      <td style="text-align:right;">
                        <div style="display:inline-flex;align-items:center;gap:5px;">
                          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy-btn data-copy-value="https://${esc(p.domain)}" data-copy-label="已复制 https://${esc(p.domain)}" title="复制 HTTPS">${ICONS.copy}</button>
                          <a class="btn btn-ghost btn-icon btn-sm" href="https://${esc(p.domain)}" target="_blank" rel="noopener noreferrer" title="访问">${ICONS.extLink}</a>
                          <button type="button" class="btn btn-tonal btn-sm" data-config-domain="${esc(p.domain)}">配置路由</button>
                          ${renderPopoverMenuHtml(p)}
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderRulesStageHtml() {
    const allPairs = computePairedDomains();
    const filtered = filterPairs(allPairs);

    if (!filtered.length) {
      const hasActiveFilter =
        state.search.trim() || state.groupFilter !== 'all' || state.scenarioFilter !== 'all' || state.certFilter;
      return `
        <div class="bento-card" style="padding:28px;">
          ${emptyStateHtml({
            title: hasActiveFilter ? '没有匹配当前筛选条件的反代服务' : '尚未配置反向代理服务',
            desc: hasActiveFilter
              ? '可以尝试清除搜索关键词、切换分组或重置筛选条件。'
              : '点击「新增路由」一键同步创建公网 + 内网双端 HTTPS 反代并自动匹配泛域名证书。',
            actionHtml: hasActiveFilter
              ? '<button type="button" class="btn btn-tonal" id="btn-reset-filters">重置全部筛选</button>'
              : '<button type="button" class="btn btn-primary" id="btn-empty-add-route">+ 新增路由</button>',
          })}
        </div>
      `;
    }

    if (state.viewMode === 'list') {
      return renderCompactListHtml(filtered);
    }

    return `
      <div class="bento-grid-3">
        ${filtered.map(renderServiceCardHtml).join('')}
      </div>
    `;
  }

  function renderCertsStageHtml() {
    const certs = Array.isArray(state.data?.certificates) ? state.data.certificates : [];
    const pairs = computePairedDomains();
    const serviceCountMap = countServicesByCert(pairs);

    if (!certs.length) {
      return `
        <div class="bento-card" style="padding:28px;">
          ${emptyStateHtml({
            title: '暂无 SSL 证书记录',
            desc: 'OpenLucky 尚未配置或未返回 TLS 证书列表。',
          })}
        </div>
      `;
    }

    return `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="muted" style="font-size:12.5px;">
            绿色 &gt;30 天 · 琥珀 15–30 天 · 红色 &lt;15 天；点击「已绑定服务」可反向筛查反代路由
          </div>
        </div>

        <div class="bento-grid-2">
          ${certs
            .map((c) => {
              const cid = String(c.id);
              const tone = certTone(c.daysLeft);
              const renewing = state.renewingCertIds.has(cid);
              const domains = Array.isArray(c.domains) ? c.domains : [];
              const boundCount = serviceCountMap.get(cid) || 0;
              const isHighlighted = state.highlightCertId && state.highlightCertId === cid;
              const statusLabel =
                Number.isFinite(Number(c.daysLeft)) && Number(c.daysLeft) < 15
                  ? '即将到期'
                  : c.state === 'valid' || c.state === 'active' || Number(c.daysLeft) > 0
                    ? '有效'
                    : c.state || '异常';

              return `
                <article class="bento-card reveal-item ${isHighlighted ? 'is-highlighted' : ''}" data-cert-card-id="${esc(cid)}"
                  style="display:flex;flex-direction:column;gap:14px;padding:18px;${isHighlighted ? 'border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-dim),0 12px 32px rgba(34,211,238,0.16);' : ''}">
                  <div style="display:flex;align-items:flex-start;gap:16px;">
                    <div style="flex-shrink:0;padding-top:2px;">
                      ${renderRing(c.daysLeft, 72)}
                    </div>

                    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;">
                      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <div style="min-width:0;">
                          <div style="font-size:15px;font-weight:650;color:var(--text-primary);">${esc(c.name || c.id)}</div>
                          <div class="muted" style="font-size:12px;margin-top:2px;">
                            CA：${esc(c.issuer || "Let's Encrypt")} · 到期 <span class="mono">${c.expiresAt ? esc(fmtDate(c.expiresAt)) : '—'}</span>
                          </div>
                        </div>
                        <div style="display:flex;gap:4px;flex-wrap:wrap;">
                          ${badgeHtml(statusLabel, tone)}
                          ${c.autoRenew ? badgeHtml('自动续签', 'accent') : badgeHtml('手动续签', 'neutral')}
                          ${c.imported ? badgeHtml('导入', 'neutral') : ''}
                        </div>
                      </div>

                      <div style="display:flex;gap:5px;flex-wrap:wrap;">
                        ${
                          domains.length
                            ? domains
                                .map(
                                  (dm) =>
                                    `<button type="button" class="badge badge-neutral mono" data-copy-target="${esc(dm)}" title="点击复制域名" style="cursor:pointer;">${esc(dm)}</button>`
                                )
                                .join('')
                            : '<span class="muted" style="font-size:11.5px;">无 SAN 域名信息</span>'
                        }
                      </div>

                      <div class="muted" style="font-size:11.5px;">
                        上次检查：${c.lastAttempt ? esc(fmtRelative(c.lastAttempt)) : '暂无记录'}
                      </div>
                    </div>
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:12px;border-top:1px solid var(--border);margin-top:auto;">
                    <button type="button" class="btn btn-tonal btn-sm" data-filter-by-cert="${esc(cid)}"
                      title="点击跳回反代服务并筛选绑定此证书的服务">
                      <span style="width:13px;height:13px;display:inline-flex;">${ICONS.link}</span>
                      <span>已绑定 ${boundCount} 个服务</span>
                    </button>

                    <button type="button" class="btn btn-primary btn-sm" data-renew-cert="${esc(cid)}" ${renewing ? 'disabled' : ''}>
                      ${renewing ? '续签中…' : '↻ 一键续签'}
                    </button>
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderDdnsAndBackupsStageHtml() {
    const ddns = Array.isArray(state.data?.ddns) ? state.data.ddns : [];
    const backups = Array.isArray(state.data?.backups) ? state.data.backups : [];

    const ddnsContent = ddns.length
      ? `<div class="bento-grid-3">
          ${ddns
            .map((item) => {
              const ok =
                item.status === 'ok' ||
                item.status === 'synced' ||
                item.status === 'success' ||
                (item.enabled !== false && item.status !== 'error');
              const domains = Array.isArray(item.domains) ? item.domains.join(', ') : item.domain || item.name || '—';
              const ipVal = item.ip || item.currentIp || item.lastIp || '—';
              const recType = item.recordType || item.ipVersion || item.type || 'A';
              const provider = item.provider || item.dnsProvider || 'DNS';

              return `
                <article class="bento-card reveal-item" style="padding:16px;display:flex;flex-direction:column;gap:12px;">
                  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                    <div style="min-width:0;">
                      <div class="mono truncate" style="font-size:14px;font-weight:650;color:var(--text-primary);" title="${esc(domains)}">${esc(domains)}</div>
                      ${item.name && item.name !== domains ? `<div class="muted" style="font-size:11.5px;margin-top:2px;">${esc(item.name)}</div>` : ''}
                    </div>
                    <span class="badge badge-${ok ? 'ok' : 'danger'}" style="display:inline-flex;align-items:center;gap:5px;">
                      <span class="pulse-dot ${ok ? 'ok' : 'danger'}"></span>
                      ${esc(ok ? (item.status === 'synced' ? '已同步' : item.status || '正常') : item.status || '异常')}
                    </span>
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border-radius:10px;background:var(--bg-tonal);border:1px solid var(--border-subtle);">
                    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                      ${badgeHtml(recType, 'accent')}
                      <span class="mono truncate" style="font-size:12.5px;font-weight:600;color:var(--text-primary);" title="${esc(ipVal)}">${esc(ipVal)}</span>
                    </div>
                    <button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy-btn data-copy-value="${esc(ipVal)}"
                      data-copy-label="已复制解析 IP：${esc(ipVal)}" title="复制 IP" style="width:26px;height:26px;padding:0;">
                      ${ICONS.copy}
                    </button>
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;">
                    ${badgeHtml(provider, 'neutral')}
                    <span class="muted">同步于 ${item.updatedAt || item.lastUpdatedAt ? esc(fmtRelative(item.updatedAt || item.lastUpdatedAt)) : '—'}</span>
                  </div>
                  ${item.lastError ? `<div class="text-danger" style="font-size:11.5px;">${esc(item.lastError)}</div>` : ''}
                </article>
              `;
            })
            .join('')}
        </div>`
      : `<div class="bento-card" style="padding:24px;">${emptyStateHtml({
          title: '暂无 DDNS 条目',
          desc: '当前 OpenLucky 未配置动态域名解析任务。',
        })}</div>`;

    const snapshotsContent = backups.length
      ? `<div style="display:flex;flex-direction:column;">
          ${backups
            .map((b, idx) => {
              const reasonMeta = formatBackupReason(b.reason);
              return `
                <div class="reveal-item" style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 16px;${idx > 0 ? 'border-top:1px solid var(--border);' : ''}flex-wrap:wrap;">
                  <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${idx === 0 ? 'var(--ok)' : 'var(--accent)'};flex-shrink:0;"></span>
                    <div style="min-width:0;flex:1;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        ${badgeHtml(reasonMeta.label, reasonMeta.tone)}
                        <button type="button" class="mono truncate" data-copy-target="${esc(b.filename)}"
                          title="点击复制快照文件名" style="font-size:12.5px;font-weight:600;color:var(--text-primary);padding:0;text-align:left;">
                          ${esc(b.filename)}
                        </button>
                      </div>
                      <div class="muted" style="font-size:11.5px;margin-top:3px;">
                        ${b.createdAt ? `${esc(fmtDate(b.createdAt))} · ${esc(fmtRelative(b.createdAt))}` : '—'}
                      </div>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                    <span class="mono muted" style="font-size:12px;">${esc(fmtBytes(b.sizeBytes || 0))}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>`
      : `<div style="padding:24px;">${emptyStateHtml({
          title: '暂无备份快照',
          desc: '每次新增、修改、启停或删除反代规则前，系统均会自动导出 OpenLucky 全量配置快照。',
        })}</div>`;

    return `
      <div style="display:flex;flex-direction:column;gap:22px;">
        <section style="display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:650;color:var(--text-primary);">DDNS 动态解析监控</div>
              <div class="muted" style="font-size:12px;margin-top:2px;">只读同步状态；修改 DNS 服务商凭据请前往 OpenLucky 原生后台</div>
            </div>
            ${badgeHtml(`${ddns.length} 条记录`, 'neutral')}
          </div>
          ${ddnsContent}
        </section>

        <section id="ol-snapshots-section" style="display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:650;color:var(--text-primary);">写前自动备份快照时间线</div>
              <div class="muted" style="font-size:12px;margin-top:2px;">自动滚动保留最近 30 份 OpenLucky 全量配置快照（当前已留存 ${backups.length} 份）</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-manual-backup-stage" ${state.backingUp ? 'disabled' : ''}>
              ${state.backingUp ? '正在备份…' : '💾 立即备份'}
            </button>
          </div>
          <div class="bento-card" style="padding:0;overflow:hidden;">
            ${snapshotsContent}
          </div>
        </section>
      </div>
    `;
  }

  function renderStage() {
    if (destroyed) return;
    const stageEl = containerEl.querySelector('#ol-stage');
    if (!stageEl) return;

    if (state.activeTab === 'rules') {
      stageEl.innerHTML = renderRulesStageHtml();
    } else if (state.activeTab === 'certs') {
      stageEl.innerHTML = renderCertsStageHtml();
    } else {
      stageEl.innerHTML = renderDdnsAndBackupsStageHtml();
    }

    stageEl.querySelectorAll('.reveal-item').forEach((el) => el.classList.add('revealed'));
    bindStageEvents(stageEl);

    // Highlighted cert card smooth scroll & transient highlight clear
    if (state.activeTab === 'certs' && state.highlightCertId) {
      const targetCard = stageEl.querySelector(`[data-cert-card-id="${CSS.escape(state.highlightCertId)}"]`);
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => {
          if (destroyed) return;
          state.highlightCertId = '';
          targetCard.classList.remove('is-highlighted');
          targetCard.style.borderColor = '';
          targetCard.style.boxShadow = '';
        }, 2800);
      } else {
        state.highlightCertId = '';
      }
    }
  }

  /* --------------------------------------------------------------------------
   * Stage Event Bindings
   * -------------------------------------------------------------------------- */
  function bindStageEvents(stageEl) {
    // Bind shared viewport-safe popover menus
    bindPopoverMenus(stageEl);

    // Empty state actions
    stageEl.querySelector('#btn-reset-filters')?.addEventListener('click', () => {
      state.search = '';
      state.groupFilter = 'all';
      state.scenarioFilter = 'all';
      state.certFilter = '';
      const input = containerEl.querySelector('#ol-search');
      if (input) input.value = '';
      updateShellChrome();
      renderStage();
    });
    stageEl.querySelector('#btn-empty-add-route')?.addEventListener('click', () => {
      openRouteDrawer({ mode: 'create' });
    });

    // Manual backup inside DDNS/Snapshots stage
    stageEl.querySelector('#btn-manual-backup-stage')?.addEventListener('click', triggerManualBackup);

    // Transient ✓ copy icon buttons
    stageEl.querySelectorAll('[data-copy-btn]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const val = btn.getAttribute('data-copy-value') || '';
        const lbl = btn.getAttribute('data-copy-label') || '已复制到剪贴板';
        const ok = await copyText(val, lbl);
        if (ok) flashCopyFeedback(btn);
      });
    });

    // Clickable domain subtitle copy
    stageEl.querySelectorAll('[data-copy-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-copy-url') || '';
        copyText(url, `已复制 ${url}`);
      });
    });

    // Clickable target / SAN / filename copy
    stageEl.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-copy-target') || '';
        if (val && val !== '—') copyText(val, `已复制 ${val}`);
      });
    });

    // Jump from Proxy Card cert pill -> SSL Certs Tab & highlight
    stageEl.querySelectorAll('[data-jump-cert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-jump-cert') || '';
        state.highlightCertId = cid;
        switchTab('certs');
      });
    });

    // Reverse filter from SSL Cert Card -> Rules Tab filtered by cert
    stageEl.querySelectorAll('[data-filter-by-cert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-filter-by-cert') || '';
        state.certFilter = cid;
        state.groupFilter = 'all';
        state.scenarioFilter = 'all';
        state.activeTab = 'rules';
        updateShellChrome();
        renderStage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    // Renew SSL certificate
    stageEl.querySelectorAll('[data-renew-cert]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-renew-cert');
        if (!id || state.renewingCertIds.has(id)) return;
        state.renewingCertIds.add(id);
        renderStage();
        try {
          const res = await apiPost(`/api/openlucky/certificates/${encodeURIComponent(id)}/renew`, {});
          toast(formatBackupToast('已触发证书续签任务', res?.backupFile), 'ok');
          await fetchOverview(true);
        } catch (err) {
          toast(err?.message || '证书续签失败', 'danger');
        } finally {
          state.renewingCertIds.delete(id);
          if (!destroyed) renderStage();
        }
      });
    });

    // Dual-route aggregated edit drawer
    const pairs = computePairedDomains();
    const pairByDomain = new Map(pairs.map((p) => [p.domain, p]));
    const rules = Array.isArray(state.data?.webRules) ? state.data.webRules : [];

    stageEl.querySelectorAll('[data-config-domain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const domain = btn.getAttribute('data-config-domain') || '';
        const pair = pairByDomain.get(domain);
        if (pair) openRouteDrawer({ mode: 'edit', pair });
      });
    });

    // Quick-complete missing listener slot -> opens unified drawer with missing side pre-enabled & sibling target prefilled
    stageEl.querySelectorAll('[data-quick-complete-domain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const domain = btn.getAttribute('data-quick-complete-domain') || '';
        const side = btn.getAttribute('data-quick-complete-side') || 'home';
        const pair = pairByDomain.get(domain);
        if (pair) openRouteDrawer({ mode: 'edit', pair, completeSide: side });
      });
    });

    // Optimistic Apple Switch toggle with automatic rollback on failure
    stageEl.querySelectorAll('[data-toggle-rule]').forEach((input) => {
      input.addEventListener('change', async () => {
        const id = input.getAttribute('data-toggle-rule');
        if (!id || togglingRuleIds.has(id)) {
          input.checked = !input.checked;
          return;
        }
        const rule = rules.find((r) => String(r.id) === String(id));
        if (!rule) return;

        const nextEnabled = input.checked;
        const prevEnabled = rule.enabled;
        togglingRuleIds.add(id);

        // Optimistic UI update
        rule.enabled = nextEnabled;
        const trackEl = input.closest('.route-track');
        if (trackEl) {
          trackEl.classList.toggle('is-off', !nextEnabled);
          trackEl.style.opacity = nextEnabled ? '' : '0.58';
        }
        const cardEl = input.closest('[data-service-domain]');
        if (cardEl) {
          const dom = cardEl.getAttribute('data-service-domain');
          const pair = pairByDomain.get(dom);
          if (pair) {
            const present = [pair.defaultRule, pair.homeRule].filter(Boolean);
            const onCnt = present.filter((r) => r.enabled).length;
            const dot = cardEl.querySelector('[data-card-dot]');
            if (dot) {
              dot.className = `pulse-dot ${onCnt === 0 ? 'muted' : onCnt < present.length ? 'warn' : 'ok'}`;
            }
            cardEl.style.opacity = onCnt === 0 ? '0.74' : '';
          }
        }

        try {
          const res = await apiPut(`/api/openlucky/web/${encodeURIComponent(id)}`, {
            ...rule,
            enabled: nextEnabled,
          });
          toast(formatBackupToast(nextEnabled ? '入口已启用' : '入口已停用', res?.backupFile), 'ok');
          await fetchOverview(true);
        } catch (err) {
          // Rollback optimistic state
          rule.enabled = prevEnabled;
          input.checked = prevEnabled;
          if (trackEl) {
            trackEl.classList.toggle('is-off', !prevEnabled);
            trackEl.style.opacity = prevEnabled ? '' : '0.58';
          }
          toast(err?.message || '切换规则启停失败，已自动回滚', 'danger');
        } finally {
          togglingRuleIds.delete(id);
        }
      });
    });

    // Popover menu actions
    stageEl.querySelectorAll('[data-menu-action]').forEach((item) => {
      item.addEventListener('click', async () => {
        const action = item.getAttribute('data-menu-action');
        const domain = item.getAttribute('data-domain') || '';
        const ruleId = item.getAttribute('data-rule-id') || '';
        const menu = item.closest('.popover-menu');
        menu?.classList.remove('open', 'align-left', 'open-up');

        const pair = pairByDomain.get(domain);

        if (action === 'copy-url' && domain) {
          copyText(`https://${domain}`, `已复制 https://${domain}`);
          return;
        }

        if ((action === 'enable-all' || action === 'disable-all') && pair) {
          const targetEnabled = action === 'enable-all';
          const targets = [pair.defaultRule, pair.homeRule].filter((r) => r && r.enabled !== targetEnabled);
          if (!targets.length) return;
          try {
            let lastBackup = '';
            for (const r of targets) {
              const res = await apiPut(`/api/openlucky/web/${encodeURIComponent(r.id)}`, {
                ...r,
                enabled: targetEnabled,
              });
              if (res?.backupFile) lastBackup = res.backupFile;
            }
            toast(
              formatBackupToast(
                `${cleanServiceTitle(pair)} 已${targetEnabled ? '全部启用' : '全部停用'}`,
                lastBackup
              ),
              'ok'
            );
            await fetchOverview(true);
          } catch (err) {
            toast(err?.message || '批量切换状态失败', 'danger');
          }
          return;
        }

        if (action === 'clone' && pair) {
          const defSec = getRuleSecurity(pair.defaultRule);
          openRouteDrawer({
            mode: 'create',
            prefill: {
              name: `${cleanServiceTitle(pair)} Copy`,
              domain: '',
              groupId: pair.groupId || '',
              certificateId: pair.certificateId || '',
              hasDefault: Boolean(pair.defaultRule),
              hasHome: Boolean(pair.homeRule),
              defaultTarget: pair.defaultRule?.target || pair.homeRule?.target || '',
              homeTarget: pair.homeRule?.target || pair.defaultRule?.target || '',
              sanitizeLanAuthHeader: defSec.sanitize,
              waf: defSec.waf,
              sso: defSec.sso,
              httpsRedirect: (pair.defaultRule || pair.homeRule)?.httpsRedirect !== false,
              preserveHost: (pair.defaultRule || pair.homeRule)?.preserveHost !== false,
              options: (pair.defaultRule || pair.homeRule)?.options || {},
            },
          });
          return;
        }

        if (action === 'delete-rule' && ruleId) {
          const rule = rules.find((r) => String(r.id) === String(ruleId));
          if (rule) await deleteSingleRule(rule);
          return;
        }

        if (action === 'delete-service' && pair) {
          await deleteWholeService(pair);
        }
      });
    });
  }

  /* --------------------------------------------------------------------------
   * Write Operations: Backup & Delete Helpers
   * -------------------------------------------------------------------------- */
  async function triggerManualBackup() {
    if (state.backingUp) return;
    state.backingUp = true;
    updateShellChrome();
    if (state.activeTab === 'ddns') renderStage();
    try {
      const res = await apiPost('/api/openlucky/backup', { reason: 'manual' });
      const sizeStr = res?.sizeBytes ? ` (${fmtBytes(res.sizeBytes)})` : '';
      toast(`手动快照成功：${res?.backupFile || '已留存'}${sizeStr}`, 'ok');
      await fetchOverview(true);
    } catch (err) {
      toast(err?.message || '触发快照备份失败', 'danger');
    } finally {
      state.backingUp = false;
      if (!destroyed) {
        updateShellChrome();
        if (state.activeTab === 'ddns') renderStage();
      }
    }
  }

  async function deleteSingleRule(rule) {
    const lst = normalizeListener(rule);
    const ok = await confirmAction({
      title: `删除${lst === 'home' ? '内网' : '公网'}入口？`,
      message: `域名：${rule.domain || rule.name}（${lst === 'home' ? '内网 home' : '公网 default'}）→ ${rule.target || '—'}。删除前系统将自动导出 OpenLucky 全量配置快照。`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return false;
    try {
      const res = await apiDelete(`/api/openlucky/web/${encodeURIComponent(rule.id)}`);
      toast(formatBackupToast(`已删除 ${lst === 'home' ? '内网' : '公网'}入口「${rule.domain || rule.name}」`, res?.backupFile), 'ok');
      await fetchOverview(true);
      return true;
    } catch (err) {
      toast(err?.message || '删除反代规则失败', 'danger');
      return false;
    }
  }

  async function deleteWholeService(pair) {
    const rulesToDel = [pair.defaultRule, pair.homeRule].filter(Boolean);
    if (!rulesToDel.length) return false;
    const title = cleanServiceTitle(pair);
    const ok = await confirmAction({
      title: `删除整个服务「${title}」？`,
      message: `将移除 ${pair.domain} 下的全部 ${rulesToDel.length} 条监听规则。每次删除前系统均会自动导出全量配置快照。`,
      confirmLabel: `删除全部 ${rulesToDel.length} 条规则`,
      danger: true,
    });
    if (!ok) return false;
    try {
      let lastBackup = '';
      for (const r of rulesToDel) {
        const res = await apiDelete(`/api/openlucky/web/${encodeURIComponent(r.id)}`);
        if (res?.backupFile) lastBackup = res.backupFile;
      }
      toast(formatBackupToast(`已删除服务「${title}」`, lastBackup), 'ok');
      await fetchOverview(true);
      return true;
    } catch (err) {
      toast(err?.message || '删除服务失败', 'danger');
      return false;
    }
  }

  /* --------------------------------------------------------------------------
   * Unified Dual-Route Visual Config Drawer (Create + Dual-Listener Edit)
   * -------------------------------------------------------------------------- */
  function openRouteDrawer({ mode = 'create', pair = null, completeSide = '', prefill = {} } = {}) {
    const isEdit = mode === 'edit' && Boolean(pair);
    const groups = Array.isArray(state.data?.groups) ? state.data.groups : [];
    const certs = Array.isArray(state.data?.certificates) ? state.data.certificates : [];

    const existingDef = isEdit ? pair.defaultRule : null;
    const existingHome = isEdit ? pair.homeRule : null;
    const baseRule = existingDef || existingHome || null;
    const baseOpts = normalizeOptsForDiff(baseRule?.options || prefill.options || {});
    const defSec = existingDef ? getRuleSecurity(existingDef) : {
      sanitize: prefill.sanitizeLanAuthHeader !== undefined ? Boolean(prefill.sanitizeLanAuthHeader) : true,
      waf: Boolean(prefill.waf),
      sso: Boolean(prefill.sso),
    };

    const initialDomain = isEdit ? pair.domain : prefill.domain || '';
    const initialTitle = isEdit ? cleanServiceTitle(pair) : prefill.name || '';
    const initialGroupId = isEdit ? pair.groupId || '' : prefill.groupId ?? (groups[0]?.id || '');
    const initialCertId =
      (isEdit ? pair.certificateId : prefill.certificateId) || findRecommendedCertId(initialDomain, certs);

    // Initial listener active flags
    const initHasDefault = isEdit
      ? Boolean(existingDef) || completeSide === 'default'
      : prefill.hasDefault !== undefined
        ? Boolean(prefill.hasDefault)
        : true;
    const initHasHome = isEdit
      ? Boolean(existingHome) || completeSide === 'home'
      : prefill.hasHome !== undefined
        ? Boolean(prefill.hasHome)
        : true;

    const initDefEnabled = existingDef ? Boolean(existingDef.enabled) : true;
    const initHomeEnabled = existingHome ? Boolean(existingHome.enabled) : true;

    const initDefTarget = existingDef?.target || existingHome?.target || prefill.defaultTarget || '';
    const initHomeTarget = existingHome?.target || existingDef?.target || prefill.homeTarget || '';
    const initSameTarget =
      !(initHasDefault && initHasHome && initDefTarget && initHomeTarget && initDefTarget !== initHomeTarget);

    const initPreset =
      initHasDefault && initHasHome ? 'both' : initHasHome ? 'home' : 'default';

    const contentHtml = `
      <form id="ol-route-form" style="display:flex;flex-direction:column;gap:16px;">
        <!-- 1. Real-time Visual Traffic Flow Preview Card -->
        <div class="route-flow-preview" id="ol-flow-preview"
          style="padding:13px 14px;border-radius:14px;border:1px solid var(--border);background:var(--bg-tonal);display:flex;flex-direction:column;align-items:stretch;gap:8px;">
        </div>

        <!-- 2. 3 Scenario Preset Touch Cards (Create or Quick-Complete) -->
        ${
          !isEdit || completeSide
            ? `<div style="display:flex;flex-direction:column;gap:7px;">
                <div style="font-size:12px;font-weight:600;color:var(--text-secondary);">场景预设</div>
                <div class="preset-grid" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
                  <button type="button" class="preset-card ${initPreset === 'both' ? 'active' : ''}" data-preset="both"
                    style="text-align:left;padding:10px 11px;border-radius:12px;border:1px solid var(--border);background:var(--bg-canvas);display:flex;flex-direction:column;gap:3px;transition:all 150ms ease;">
                    <div style="font-size:12.5px;font-weight:650;color:var(--text-primary);">双端互通</div>
                    <div class="muted" style="font-size:11px;">推荐 · 公网+内网</div>
                  </button>
                  <button type="button" class="preset-card ${initPreset === 'home' ? 'active' : ''}" data-preset="home"
                    style="text-align:left;padding:10px 11px;border-radius:12px;border:1px solid var(--border);background:var(--bg-canvas);display:flex;flex-direction:column;gap:3px;transition:all 150ms ease;">
                    <div style="font-size:12.5px;font-weight:650;color:var(--text-primary);">仅内网访问</div>
                    <div class="muted" style="font-size:11px;">仅 home 监听</div>
                  </button>
                  <button type="button" class="preset-card ${initPreset === 'default' ? 'active' : ''}" data-preset="default"
                    style="text-align:left;padding:10px 11px;border-radius:12px;border:1px solid var(--border);background:var(--bg-canvas);display:flex;flex-direction:column;gap:3px;transition:all 150ms ease;">
                    <div style="font-size:12.5px;font-weight:650;color:var(--text-primary);">仅公网反代</div>
                    <div class="muted" style="font-size:11px;">仅 default 监听</div>
                  </button>
                </div>
              </div>`
            : ''
        }

        <!-- 3. Basic Identity -->
        <div class="form-grid">
          <div class="field field-full">
            <label>
              <span>访问域名 *</span>
              <span id="ol-cert-match-hint" class="hint">${initialCertId ? '已匹配证书' : '输入域名自动匹配泛域名证书'}</span>
            </label>
            <input name="domain" required class="mono" value="${esc(initialDomain)}" placeholder="app.example.com" />
          </div>

          <div class="field">
            <label>服务名称</label>
            <input name="serviceName" value="${esc(initialTitle)}" placeholder="如 NAS Console（留空取域名）" />
          </div>

          <div class="field">
            <label>服务分组</label>
            <select name="groupId">
              <option value="">默认分组</option>
              ${groups
                .map(
                  (g) =>
                    `<option value="${esc(g.id)}" ${String(initialGroupId) === String(g.id) ? 'selected' : ''}>${esc(g.name)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="field field-full">
            <label>绑定 SSL 证书</label>
            <select name="certificateId">
              <option value="">自动 / 不指定证书</option>
              ${certs
                .map(
                  (c) =>
                    `<option value="${esc(c.id)}" ${String(initialCertId) === String(c.id) ? 'selected' : ''}>${esc(c.name)}（剩 ${c.daysLeft ?? '—'} 天 · ${esc((c.domains || []).slice(0, 2).join(', '))}）</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <!-- 4. Dual-Listener Configuration + Shared Target Toggle -->
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div id="ol-same-target-bar" class="field-inline" style="display:${initHasDefault && initHasHome ? 'flex' : 'none'};border-radius:12px;">
            <div>
              <div style="font-size:12.5px;font-weight:600;color:var(--text-primary);">内外网共用同一上游地址</div>
              <div class="muted" style="font-size:11px;">关闭后可为公网与内网分别指定不同上游（内外分流）</div>
            </div>
            <label class="switch">
              <input type="checkbox" id="ol-same-target" ${initSameTarget ? 'checked' : ''} />
              <span class="switch-thumb"></span>
            </label>
          </div>

          <div id="ol-shared-target-wrap" class="field" style="display:${initHasDefault && initHasHome && initSameTarget ? '' : 'none'};">
            <label>共用上游目标地址 *</label>
            <input name="sharedTarget" class="mono" value="${esc(initDefTarget || initHomeTarget)}" placeholder="http://10.0.0.20:5000" />
          </div>

          <!-- Public Listener (default) Panel -->
          <div style="padding:12px 13px;border-radius:13px;border:1px solid rgba(16,185,129,0.24);background:rgba(16,185,129,0.035);display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="display:flex;align-items:center;gap:7px;">
                <span style="width:7px;height:7px;border-radius:50%;background:var(--ok);"></span>
                <strong style="font-size:13px;">公网入口 (default)</strong>
                ${existingDef ? badgeHtml('已配置', 'ok') : badgeHtml(completeSide === 'default' ? '待补建' : '未配置', 'neutral')}
              </div>
              <label class="switch" title="${existingDef ? '启用或停用公网入口' : '勾选以创建公网入口'}">
                <input type="checkbox" name="useDefault" ${existingDef ? (initDefEnabled ? 'checked' : '') : initHasDefault ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div id="ol-default-fields" style="display:flex;flex-direction:column;gap:10px;">
              <div class="field" id="ol-default-target-wrap">
                <label>公网目标地址 *</label>
                <input name="defaultTarget" class="mono" value="${esc(initDefTarget)}" placeholder="http://10.0.0.20:5000" />
              </div>

              <div style="display:flex;flex-direction:column;gap:7px;">
                <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--text-secondary);cursor:pointer;">
                  <span>🛡 自动清洗内网鉴权头（防止公网伪造）</span>
                  <span class="switch">
                    <input type="checkbox" name="sanitizeLanAuthHeader" ${defSec.sanitize ? 'checked' : ''} />
                    <span class="switch-thumb"></span>
                  </span>
                </label>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                  <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--bg-canvas);font-size:12px;cursor:pointer;">
                    <span>🛡 WAF 防护</span>
                    <span class="switch">
                      <input type="checkbox" name="waf" ${defSec.waf ? 'checked' : ''} />
                      <span class="switch-thumb"></span>
                    </span>
                  </label>
                  <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--bg-canvas);font-size:12px;cursor:pointer;">
                    <span>🔐 SSO 认证</span>
                    <span class="switch">
                      <input type="checkbox" name="sso" ${defSec.sso ? 'checked' : ''} />
                      <span class="switch-thumb"></span>
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <!-- LAN Listener (home) Panel -->
          <div style="padding:12px 13px;border-radius:13px;border:1px solid rgba(59,130,246,0.24);background:rgba(59,130,246,0.035);display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="display:flex;align-items:center;gap:7px;">
                <span style="width:7px;height:7px;border-radius:50%;background:#3B82F6;"></span>
                <strong style="font-size:13px;">内网入口 (home)</strong>
                ${existingHome ? badgeHtml('已配置', 'info') : badgeHtml(completeSide === 'home' ? '待补建' : '未配置', 'neutral')}
              </div>
              <label class="switch" title="${existingHome ? '启用或停用内网入口' : '勾选以创建内网入口'}">
                <input type="checkbox" name="useHome" ${existingHome ? (initHomeEnabled ? 'checked' : '') : initHasHome ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div id="ol-home-fields" style="display:flex;flex-direction:column;gap:8px;">
              <div class="field" id="ol-home-target-wrap">
                <label>内网目标地址 *</label>
                <input name="homeTarget" class="mono" value="${esc(initHomeTarget)}" placeholder="http://10.0.0.20:5001" />
              </div>
            </div>
          </div>
        </div>

        <!-- 5. Collapsible Advanced Protocol Settings -->
        <details class="details-fold" style="border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:var(--bg-canvas);">
          <summary id="ol-adv-summary" style="cursor:pointer;font-size:12px;font-weight:600;color:var(--text-secondary);user-select:none;">
            高级协议与超时设置
          </summary>
          <div class="form-grid" style="margin-top:12px;">
            <div class="field-inline">
              <span>Preserve Host</span>
              <label class="switch">
                <input name="preserveHost" type="checkbox" ${(baseRule ? baseRule.preserveHost : prefill.preserveHost) !== false ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div class="field-inline">
              <span>强制 HTTPS 跳转</span>
              <label class="switch">
                <input name="httpsRedirect" type="checkbox" ${(baseRule ? baseRule.httpsRedirect : prefill.httpsRedirect) !== false ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div class="field-inline">
              <span>启用 HTTP/2</span>
              <label class="switch">
                <input name="http2" type="checkbox" ${baseOpts.http2 ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div class="field-inline">
              <span>启用 HTTP/3 (QUIC)</span>
              <label class="switch">
                <input name="http3" type="checkbox" ${baseOpts.http3 ? 'checked' : ''} />
                <span class="switch-thumb"></span>
              </label>
            </div>

            <div class="field">
              <label>上游协议版本</label>
              <select name="upstreamProtocol">
                ${['auto', 'http1.1', 'h2c', 'http2']
                  .map((p) => `<option value="${p}" ${baseOpts.upstreamProtocol === p ? 'selected' : ''}>${p}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label>连接超时 (秒)</label>
              <input name="connectTimeoutSec" type="number" min="1" max="300" value="${esc(baseOpts.connectTimeoutSec)}" />
            </div>

            <div class="field field-full">
              <label>响应超时 (秒)</label>
              <input name="responseTimeoutSec" type="number" min="1" max="600" value="${esc(baseOpts.responseTimeoutSec)}" />
            </div>
          </div>
        </details>

        <!-- 6. Pre-write Snapshot Protection Banner -->
        <div style="padding:10px 13px;border-radius:12px;background:linear-gradient(90deg,rgba(16,185,129,0.10),rgba(34,211,238,0.08));border:1px solid rgba(16,185,129,0.28);font-size:12px;color:var(--text-secondary);display:flex;align-items:center;gap:8px;">
          <span>🔒</span>
          <span><strong style="color:var(--text-primary);">写前自动导出全量快照保护</strong> · 仅提交实际变更的监听端，自动留存可恢复备份</span>
        </div>

        <!-- 7. Drawer Footer -->
        <div class="drawer-foot" style="margin:4px -20px -18px;justify-content:space-between;">
          <div>
            ${
              isEdit
                ? `<button type="button" class="btn btn-danger btn-sm" id="btn-drawer-delete-service">删除整个服务</button>`
                : ''
            }
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button type="button" class="btn" id="btn-cancel-route-drawer">取消</button>
            <button type="submit" class="btn btn-primary" id="btn-save-route">
              ${isEdit ? '备份并保存变更' : '备份并创建路由'}
            </button>
          </div>
        </div>
      </form>
    `;

    openDrawer({
      title: isEdit ? `配置双端路由 · ${initialTitle}` : '新增反向代理路由',
      subtitle: isEdit
        ? `${pair.domain} · 同抽屉同步管理公网 default 与内网 home`
        : '可视化配置公网/内网路由、泛域名证书与安全清洗策略',
      width: 640,
      contentHtml,
      onMount(drawerEl) {
        const form = drawerEl.querySelector('#ol-route-form');
        const previewEl = drawerEl.querySelector('#ol-flow-preview');
        const advSummaryEl = drawerEl.querySelector('#ol-adv-summary');
        const domainInput = form.querySelector('[name="domain"]');
        const certSelect = form.querySelector('[name="certificateId"]');
        const certHint = drawerEl.querySelector('#ol-cert-match-hint');
        const sameTargetBar = drawerEl.querySelector('#ol-same-target-bar');
        const sameTargetChk = drawerEl.querySelector('#ol-same-target');
        const sharedTargetWrap = drawerEl.querySelector('#ol-shared-target-wrap');
        const sharedTargetInput = form.querySelector('[name="sharedTarget"]');
        const useDefChk = form.querySelector('[name="useDefault"]');
        const useHomeChk = form.querySelector('[name="useHome"]');
        const defFields = drawerEl.querySelector('#ol-default-fields');
        const homeFields = drawerEl.querySelector('#ol-home-fields');
        const defTargetWrap = drawerEl.querySelector('#ol-default-target-wrap');
        const homeTargetWrap = drawerEl.querySelector('#ol-home-target-wrap');
        const defTargetInput = form.querySelector('[name="defaultTarget"]');
        const homeTargetInput = form.querySelector('[name="homeTarget"]');
        let userTouchedCert = false;

        drawerEl.querySelector('#btn-cancel-route-drawer')?.addEventListener('click', closeDrawer);
        drawerEl.querySelector('#btn-drawer-delete-service')?.addEventListener('click', async () => {
          if (!pair) return;
          const deleted = await deleteWholeService(pair);
          if (deleted) closeDrawer();
        });

        certSelect?.addEventListener('change', () => {
          userTouchedCert = true;
          updatePreview();
        });

        function resolveTargets() {
          const defActive = Boolean(existingDef) || Boolean(useDefChk.checked);
          const homeActive = Boolean(existingHome) || Boolean(useHomeChk.checked);
          const canShare = defActive && homeActive;
          const shared = canShare && Boolean(sameTargetChk.checked);
          const sharedVal = sharedTargetInput.value.trim();
          const defTarget = shared ? sharedVal : defTargetInput.value.trim();
          const homeTarget = shared ? sharedVal : homeTargetInput.value.trim();
          return { defActive, homeActive, canShare, shared, defTarget, homeTarget };
        }

        function syncVisibility() {
          const { defActive, homeActive, canShare, shared } = resolveTargets();

          if (sameTargetBar) sameTargetBar.style.display = canShare ? 'flex' : 'none';
          if (sharedTargetWrap) sharedTargetWrap.style.display = shared ? '' : 'none';

          if (defFields) defFields.style.display = defActive ? 'flex' : 'none';
          if (homeFields) homeFields.style.display = homeActive ? 'flex' : 'none';

          if (defTargetWrap) defTargetWrap.style.display = defActive && !shared ? '' : 'none';
          if (homeTargetWrap) homeTargetWrap.style.display = homeActive && !shared ? '' : 'none';

          // Visual highlight on active preset cards
          drawerEl.querySelectorAll('[data-preset]').forEach((btn) => {
            const p = btn.getAttribute('data-preset');
            const active =
              (p === 'both' && useDefChk.checked && useHomeChk.checked) ||
              (p === 'home' && !useDefChk.checked && useHomeChk.checked) ||
              (p === 'default' && useDefChk.checked && !useHomeChk.checked);
            btn.classList.toggle('active', active);
            btn.style.borderColor = active ? 'var(--accent)' : 'var(--border)';
            btn.style.background = active ? 'var(--accent-dim)' : 'var(--bg-canvas)';
          });

          updatePreview();
        }

        function updateAdvSummary() {
          if (!advSummaryEl) return;
          const parts = [];
          if (form.querySelector('[name="httpsRedirect"]')?.checked) parts.push('HTTPS跳转');
          if (form.querySelector('[name="preserveHost"]')?.checked) parts.push('PreserveHost');
          if (form.querySelector('[name="http2"]')?.checked) parts.push('H2');
          if (form.querySelector('[name="http3"]')?.checked) parts.push('H3');
          const up = form.querySelector('[name="upstreamProtocol"]')?.value || 'auto';
          const ct = form.querySelector('[name="connectTimeoutSec"]')?.value || '15';
          const rt = form.querySelector('[name="responseTimeoutSec"]')?.value || '60';
          parts.push(`上游 ${up}`);
          parts.push(`${ct}s/${rt}s`);
          advSummaryEl.textContent = `高级协议与超时 · ${parts.join(' · ')}`;
        }

        function updatePreview() {
          if (!previewEl) return;
          const dom = domainInput.value.trim() || 'your-app.example.com';
          const cid = certSelect.value;
          const certObj = certs.find((c) => String(c.id) === String(cid));
          const certShort = shortCertLabel(certObj?.name) || '自动证书';
          const { defTarget, homeTarget } = resolveTargets();

          const defOn = Boolean(useDefChk.checked);
          const homeOn = Boolean(useHomeChk.checked);
          const defExists = Boolean(existingDef) || defOn;
          const homeExists = Boolean(existingHome) || homeOn;

          const badges = [`🔒 ${certShort}`];
          if (form.querySelector('[name="sanitizeLanAuthHeader"]')?.checked) badges.push('🛡清洗头');
          if (form.querySelector('[name="waf"]')?.checked) badges.push('🛡WAF');
          if (form.querySelector('[name="sso"]')?.checked) badges.push('🔐SSO');

          const renderLane = (icon, label, active, exists, midText, targetUrl) => `
            <div style="display:flex;align-items:center;gap:7px;font-size:11.5px;flex-wrap:wrap;${active ? '' : 'opacity:0.45;'}">
              <span style="min-width:60px;font-weight:600;color:${active ? 'var(--text-primary)' : 'var(--text-muted)'};">${icon} ${label}</span>
              <span class="mono" style="color:var(--text-primary);">https://${esc(dom)}</span>
              <span class="muted">→</span>
              <span style="padding:2px 8px;border-radius:999px;font-size:10.5px;border:1px ${active ? 'solid var(--border-strong)' : 'dashed var(--border-strong)'};background:var(--bg-card);color:var(--text-secondary);">
                ${esc(active ? midText : exists ? '已停用' : '未配置')}
              </span>
              <span class="muted">→</span>
              <span class="mono" style="color:${active ? 'var(--accent)' : 'var(--text-muted)'};">🎯 ${esc(active ? shortTarget(targetUrl) || '待填上游' : '—')}</span>
            </div>
          `;

          previewEl.innerHTML = `
            <div style="font-size:10.5px;font-family:var(--font-mono);letter-spacing:0.06em;color:var(--text-muted);text-transform:uppercase;">实时流量路径预览</div>
            ${renderLane('🌐', '公网', defOn, defExists, badges.join(' · '), defTarget)}
            ${renderLane('🏠', '内网', homeOn, homeExists, `🔒 ${certShort} · 内网直连`, homeTarget)}
          `;
          updateAdvSummary();
        }

        // Preset cards click
        drawerEl.querySelectorAll('[data-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const preset = btn.getAttribute('data-preset');
            if (preset === 'both') {
              useDefChk.checked = true;
              useHomeChk.checked = true;
              form.querySelector('[name="sanitizeLanAuthHeader"]').checked = true;
            } else if (preset === 'home') {
              useDefChk.checked = false;
              useHomeChk.checked = true;
            } else if (preset === 'default') {
              useDefChk.checked = true;
              useHomeChk.checked = false;
              form.querySelector('[name="sanitizeLanAuthHeader"]').checked = true;
            }
            syncVisibility();
          });
        });

        // Keep shared and split target inputs synced when toggling shared switch
        sameTargetChk?.addEventListener('change', () => {
          if (sameTargetChk.checked) {
            sharedTargetInput.value = defTargetInput.value.trim() || homeTargetInput.value.trim() || sharedTargetInput.value;
          } else {
            const v = sharedTargetInput.value.trim();
            if (v) {
              if (!defTargetInput.value.trim()) defTargetInput.value = v;
              if (!homeTargetInput.value.trim()) homeTargetInput.value = v;
            }
          }
          syncVisibility();
        });

        useDefChk?.addEventListener('change', syncVisibility);
        useHomeChk?.addEventListener('change', syncVisibility);

        // Auto-match wildcard cert on domain input
        domainInput?.addEventListener('input', () => {
          if (!userTouchedCert) {
            const matchedId = findRecommendedCertId(domainInput.value, certs);
            if (matchedId && certSelect) {
              certSelect.value = matchedId;
              const matchedCert = certs.find((c) => String(c.id) === matchedId);
              if (certHint && matchedCert) {
                certHint.textContent = `✓ 已自动匹配证书：${matchedCert.name}`;
                certHint.className = 'hint text-ok';
              }
            } else if (certHint) {
              certHint.textContent = '未匹配到泛域名证书，可手动选择';
              certHint.className = 'hint';
            }
          }
          updatePreview();
        });

        form.addEventListener('input', updatePreview);
        form.addEventListener('change', updatePreview);
        syncVisibility();

        // Submit with Smart Diff Save
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const domain = domainInput.value.trim().toLowerCase();
          const serviceName = form.querySelector('[name="serviceName"]').value.trim() || domain;
          const groupId = form.querySelector('[name="groupId"]').value || '';
          const certificateId = certSelect.value || '';
          const httpsRedirect = form.querySelector('[name="httpsRedirect"]').checked;
          const preserveHost = form.querySelector('[name="preserveHost"]').checked;
          const sanitizeLanAuthHeader = form.querySelector('[name="sanitizeLanAuthHeader"]').checked;
          const waf = form.querySelector('[name="waf"]').checked;
          const sso = form.querySelector('[name="sso"]').checked;
          const sharedOpts = {
            http2: form.querySelector('[name="http2"]').checked,
            http3: form.querySelector('[name="http3"]').checked,
            upstreamProtocol: form.querySelector('[name="upstreamProtocol"]').value || 'auto',
            connectTimeoutSec: Number(form.querySelector('[name="connectTimeoutSec"]').value || 15),
            responseTimeoutSec: Number(form.querySelector('[name="responseTimeoutSec"]').value || 60),
          };

          const { defActive, homeActive, defTarget, homeTarget } = resolveTargets();

          if (!domain) {
            toast('请输入访问域名', 'warn');
            domainInput.focus();
            return;
          }
          if (!defActive && !homeActive) {
            toast('请至少开启公网或内网其中一个入口', 'warn');
            return;
          }
          if (defActive && !defTarget) {
            toast('请填写公网目标地址', 'warn');
            return;
          }
          if (homeActive && !homeTarget) {
            toast('请填写内网目标地址', 'warn');
            return;
          }

          const saveBtn = drawerEl.querySelector('#btn-save-route');
          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = '备份并提交中…';
          }

          try {
            let lastBackup = '';

            if (!isEdit) {
              // Fresh create: single POST call (triggers only 1 pre-write snapshot!)
              const listener = defActive && homeActive ? 'both' : homeActive ? 'home' : 'default';
              const payload = {
                name: serviceName,
                domain,
                listener,
                target: defActive ? defTarget : homeTarget,
                ...(listener === 'both' ? { defaultTarget: defTarget, homeTarget } : {}),
                certificateId: certificateId || null,
                groupId: groupId || null,
                enabled: true,
                httpsRedirect,
                preserveHost,
                sanitizeLanAuthHeader: defActive ? sanitizeLanAuthHeader : false,
                options: {
                  ...sharedOpts,
                  ...(defActive ? { waf, sso } : {}),
                },
              };
              const res = await apiPost('/api/openlucky/web', payload);
              lastBackup = res?.backupFile || '';
              const cnt = Array.isArray(res?.created) ? res.created.length : listener === 'both' ? 2 : 1;
              toast(formatBackupToast(`已创建 ${cnt} 条路由「${serviceName}」`, lastBackup), 'ok');
            } else {
              // Dual-listener smart diff save
              const ops = [];
              const dualAfter = defActive && homeActive;

              // Check default side
              if (existingDef) {
                const nextDef = {
                  name: dualAfter ? `${serviceName} (External)` : serviceName,
                  domain,
                  listener: 'default',
                  target: defTarget,
                  certificateId: certificateId || '',
                  groupId: groupId || '',
                  enabled: useDefChk.checked,
                  httpsRedirect,
                  preserveHost,
                  sanitizeLanAuthHeader,
                  options: { ...sharedOpts, waf, sso },
                };
                if (isRuleChanged(existingDef, nextDef)) {
                  ops.push(() => apiPut(`/api/openlucky/web/${encodeURIComponent(existingDef.id)}`, nextDef));
                }
              } else if (useDefChk.checked) {
                ops.push(() =>
                  apiPost('/api/openlucky/web', {
                    name: dualAfter ? `${serviceName} (External)` : serviceName,
                    domain,
                    listener: 'default',
                    target: defTarget,
                    certificateId: certificateId || null,
                    groupId: groupId || null,
                    enabled: true,
                    httpsRedirect,
                    preserveHost,
                    sanitizeLanAuthHeader,
                    options: { ...sharedOpts, waf, sso },
                  })
                );
              }

              // Check home side
              if (existingHome) {
                const nextHome = {
                  name: dualAfter ? `${serviceName} (LAN)` : serviceName,
                  domain,
                  listener: 'home',
                  target: homeTarget,
                  certificateId: certificateId || '',
                  groupId: groupId || '',
                  enabled: useHomeChk.checked,
                  httpsRedirect,
                  preserveHost,
                  sanitizeLanAuthHeader: false,
                  options: { ...sharedOpts },
                };
                if (isRuleChanged(existingHome, nextHome)) {
                  ops.push(() => apiPut(`/api/openlucky/web/${encodeURIComponent(existingHome.id)}`, nextHome));
                }
              } else if (useHomeChk.checked) {
                ops.push(() =>
                  apiPost('/api/openlucky/web', {
                    name: dualAfter ? `${serviceName} (LAN)` : serviceName,
                    domain,
                    listener: 'home',
                    target: homeTarget,
                    certificateId: certificateId || null,
                    groupId: groupId || null,
                    enabled: true,
                    httpsRedirect,
                    preserveHost,
                    sanitizeLanAuthHeader: false,
                    options: { ...sharedOpts },
                  })
                );
              }

              if (!ops.length) {
                toast('未检测到配置变更', 'info');
                closeDrawer();
                return;
              }

              for (const fn of ops) {
                const res = await fn();
                if (res?.backupFile) lastBackup = res.backupFile;
              }
              toast(formatBackupToast(`已同步 ${ops.length} 项路由变更「${serviceName}」`, lastBackup), 'ok');
            }

            closeDrawer();
            await fetchOverview(true);
          } catch (err) {
            toast(err?.message || '保存路由配置失败', 'danger');
            if (saveBtn) {
              saveBtn.disabled = false;
              saveBtn.textContent = isEdit ? '备份并保存变更' : '备份并创建路由';
            }
          }
        });
      },
    });
  }

  // Keep openModal / closeModal referenced cleanly per shared module contract
  void openModal;
  void closeModal;

  await fetchOverview(false);

  return () => {
    destroyed = true;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (typeof segCleanup === 'function') {
      try {
        segCleanup();
      } catch {}
    }
  };
}
