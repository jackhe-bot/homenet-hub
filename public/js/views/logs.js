/**
 * HomeNet Hub — Unified Security & Anomaly Logs Center
 * Apple iOS Liquid Glass Bento Layout · Top 5 Hosts & Status Code Insights ·
 * Independent Exact-Host Chip · Tab-Aware Filters · 2-Step Clear Preview Drawer · Zero-IME-Break Search
 */

import { auditTableHtml, bindAuditDetails } from '../audit-format.js';
import { pageInfo, pagerHtml, bindPager } from '../pagination.js';
import { apiGet, apiPost } from '../api.js';
import {
  esc,
  fmtDate,
  fmtRelative,
  badgeHtml,
  copyText,
  emptyStateHtml,
  openDrawer,
  confirmAction,
  skeletonHtml,
  toast,
} from '../components.js';
import { staggerReveal } from '../effects.js';

const CATEGORY_META = {
  attack: { label: '攻击拦截', tone: 'danger' },
  proxy_error: { label: '反代异常', tone: 'warn' },
  vps_offline: { label: '节点掉线', tone: 'danger' },
  sub_limit: { label: '订阅风控', tone: 'warn' },
  auth_fail: { label: '登录失败', tone: 'warn' },
  cert: { label: '证书告警', tone: 'indigo' },
  system: { label: '系统告警', tone: 'neutral' },
  infra_limit: { label: '节点与订阅风控', tone: 'indigo' },
  auth_system: { label: '登录失败与系统告警', tone: 'teal' },
};

const SOURCE_LABELS = {
  waf: 'WAF',
  openlucky: 'OpenLucky',
  auth: 'Auth',
  vps: 'VPS',
  sub: 'Sub',
  mesh: 'Mesh',
  scheduler: 'Scheduler',
};

const SEVERITY_LABELS = {
  all: '全部级别',
  danger: '严重',
  warn: '告警',
  info: '提示',
};

function statusToneForCode(code) {
  const n = Number(code || 0);
  if (n === 403 || n === 429) return 'danger';
  if (n >= 500) return 'danger';
  if (n >= 400) return 'warn';
  return 'neutral';
}

function severityBadge(sev, statusCode) {
  const code = Number(statusCode || 0);
  if (code > 0) {
    return badgeHtml(`HTTP ${code}`, statusToneForCode(code));
  }
  if (sev === 'danger') return badgeHtml('严重', 'danger');
  if (sev === 'warn') return badgeHtml('告警', 'warn');
  return badgeHtml('提示', 'info');
}

const LOG_SVG_SHIELD = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
const LOG_SVG_STAR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const LOG_SVG_CLOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';

function retentionBadgeHtml(item, retentionDays) {
  if (item.retentionTier === 'permanent') {
    return `<span class="logs-ret-pill perm" title="攻击/WAF 事件受留存铁律保护，永不自动清理">${LOG_SVG_SHIELD}<span>永久</span></span>`;
  }
  if (item.pinned) {
    return `<span class="logs-ret-pill pinned" title="已手动标星，清理过期日志时永久保留">${LOG_SVG_STAR}<span>标星永久</span></span>`;
  }
  return `<span class="logs-ret-pill std" title="超过 ${esc(retentionDays)} 天后自动滚动清理">${LOG_SVG_CLOCK}<span>${esc(retentionDays)}天</span></span>`;
}

function formatDuration(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)}ms`;
}

function windowLabel(hours) {
  if (hours === 1) return '近 1 小时';
  if (hours === 24) return '近 24 小时';
  if (hours === 168) return '近 7 天';
  return '全部时间';
}

export async function renderView(containerEl, ctx = {}) {
  // Read routeParams from unified router (with fallback to legacy sessionStorage key)
  const routeParams = ctx?.consumeRouteParams?.() || null;
  let storedHost = '';
  try {
    storedHost = sessionStorage.getItem('homenet.logHost') || '';
    sessionStorage.removeItem('homenet.logHost');
  } catch {
    // ignore storage restrictions
  }

  let exactHost = String(routeParams?.host || storedHost || '').trim();
  const initialTab = routeParams?.tab === 'audits' && !exactHost ? 'audits' : 'events';

  let destroyed = false;
  let searchDebounce = null;
  let isComposing = false;
  let fetchSeq = 0;
  let page = 1;
  let pageSize = 20;
  let lastFilter = '';

  const filterState = {
    hours: 24,
    category: 'all', // 'all' | 'attack' | 'proxy_error' | 'infra_limit' | 'auth_system'
    retention: 'all', // 'all' | 'permanent' | 'standard'
    severity: 'all', // 'all' | 'danger' | 'warn' | 'info'
    statusCode: '', // exact HTTP status code filter (events tab only)
    search: '',
    tab: initialTab, // 'events' | 'audits'
  };

  let latestData = {
    hours: 24,
    retentionDays: 7,
    summary: {
      total: 0,
      filteredTotal: 0,
      attackCount: 0,
      proxyErrorCount: 0,
      authFailCount: 0,
      infraLimitCount: 0,
      permanentCount: 0,
      permanentAttackTotal: 0,
      topHosts: [],
      statusCodes: [],
    },
    items: [],
    audits: [],
  };

  // Mount persistent shell once so search input & IME composition NEVER break
  containerEl.innerHTML = `
    <div class="logs-page">
      <!-- 1. Hero Header & Retention Policy Bar -->
      <section class="bento-card logs-hero reveal-item">
        <div class="logs-hero-top">
          <div class="logs-hero-title-wrap">
            <div class="section-title" style="font-size:19px;">异常与安全日志中心</div>
            <div class="logs-policy-strip" id="logsPolicyStrip">
              <span class="logs-policy-dot"></span>
              <span id="logsPolicyText">普通日志滚动保留 7 天 · 攻击与暴破事件永久存档 · 已永久归档 0 条</span>
            </div>
          </div>
          <div class="logs-hero-actions">
            <button type="button" class="btn btn-tonal btn-sm" id="btnLogsClear" title="按当前筛选清理普通异常，保留攻击及标星记录">手动清理</button>
            <button type="button" class="btn btn-tonal btn-sm" id="btnLogsPrune" title="清理超过保留天数的普通日志（攻击事件与标星日志永不删除）">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
              立即清理过期
            </button>
            <button type="button" class="btn btn-tonal btn-sm" id="btnLogsExport">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              导出当前页 JSON
            </button>
            <button type="button" class="btn btn-primary btn-sm" id="btnLogsRefresh">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              刷新
            </button>
          </div>
        </div>
      </section>

      <!-- 2. Four Clickable Category Bento KPI Cards (Events Tab Only) -->
      <section class="bento-grid-4 logs-kpi-grid" id="logsKpiGrid">
        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-danger reveal-item" data-kpi-cat="attack">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-danger" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">网络攻击与拦截</div>
            <div class="kpi-value mono tabular" id="kpiValAttack" style="margin-top:4px;">0</div>
          </div>
          <div class="bento-kpi-foot">
            <span class="muted" id="kpiSubAttack">WAF 拦截 + 登录暴破</span>
          </div>
        </button>

        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-warn reveal-item" data-kpi-cat="proxy_error">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-warn" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
            </span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">反代网络异常</div>
            <div class="kpi-value mono tabular" id="kpiValProxy" style="margin-top:4px;">0</div>
          </div>
        </button>

        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-indigo reveal-item" data-kpi-cat="infra_limit">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-indigo" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">节点与订阅风控</div>
            <div class="kpi-value mono tabular" id="kpiValInfra" style="margin-top:4px;">0</div>
          </div>
        </button>

        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-teal reveal-item" data-kpi-cat="auth_system">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-teal" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            </span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">登录失败与系统告警</div>
            <div class="kpi-value mono tabular" id="kpiValAuth" style="margin-top:4px;">0</div>
          </div>
        </button>
      </section>

      <!-- 3. Restored Top 5 Anomaly Hosts & HTTP Status Code Distribution Insight Cards (Events Tab Only) -->
      <section class="split-grid logs-insight-grid reveal-item" id="logsInsightGrid">
        <div class="bento-card split-pane" style="display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <div class="section-title" style="font-size:14.5px;margin:0;">Top 5 异常主机</div>
              <span class="badge badge-neutral mono" id="insightWindowBadge">近 24 小时</span>
            </div>
          </div>
          <div class="logs-host-bars" id="logsTopHostsHost">
            <div class="muted" style="font-size:12.5px;padding:8px 0;">加载中…</div>
          </div>
        </div>

        <div class="bento-card split-pane" style="display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <div class="section-title" style="font-size:14.5px;margin:0;">HTTP 状态码分布</div>
              <span class="badge badge-neutral mono" id="insightCodesBadge">0 类</span>
            </div>
          </div>
          <div class="logs-status-pills" id="logsStatusPillsHost">
            <div class="muted" style="font-size:12.5px;padding:8px 0;">加载中…</div>
          </div>
        </div>
      </section>

      <!-- 4. Persistent Unified Search & Filter Bar + Active Filter Chips + Stream Host + Bottom Pagination -->
      <section class="bento-card band-flush reveal-item" style="overflow:visible;">
        <div class="logs-filter-bar">
          <div class="logs-filter-row">
            <!-- Primary Tab Switcher: Events vs Audits -->
            <div class="ios-segmented" id="logsModeSeg" role="tablist" aria-label="日志视图切换">
              <button type="button" role="tab" class="ios-seg-btn ${initialTab === 'events' ? 'active' : ''}" aria-selected="${initialTab === 'events'}" data-tab="events">异常事件流</button>
              <button type="button" role="tab" class="ios-seg-btn ${initialTab === 'audits' ? 'active' : ''}" aria-selected="${initialTab === 'audits'}" data-tab="audits">操作审计流水</button>
            </div>

            <!-- Time Window -->
            <div class="ios-segmented" id="logsTimeSeg" role="tablist" aria-label="时间范围">
              <button type="button" class="ios-seg-btn" data-hours="1">近 1 小时</button>
              <button type="button" class="ios-seg-btn active" data-hours="24">近 24 小时</button>
              <button type="button" class="ios-seg-btn" data-hours="168">近 7 天</button>
              <button type="button" class="ios-seg-btn" data-hours="0">全部</button>
            </div>

            <!-- Events-Only Controls: Retention & Severity -->
            <div class="logs-filter-right" id="logsEventsOnlyControls">
              <div class="filter-pills" id="logsRetPills">
                <button type="button" class="pill active" data-ret="all">全部留存</button>
                <button type="button" class="pill" data-ret="permanent">${LOG_SVG_SHIELD}<span>仅永久攻击</span></button>
                <button type="button" class="pill" data-ret="standard" id="pillRetStd">${LOG_SVG_CLOCK}<span>7天滚动</span></button>
              </div>

              <div class="logs-level-control" id="logsLevelControl">
                <select hidden id="logsSevSelect" aria-hidden="true">
                  <option value="all">全部级别</option>
                  <option value="danger">严重</option>
                  <option value="warn">告警</option>
                  <option value="info">提示</option>
                </select>
                <button type="button" class="logs-level-trigger" id="logsLevelTrigger" aria-label="告警级别" aria-haspopup="listbox" aria-expanded="false">
                  <span>全部级别</span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
                </button>
                <div class="logs-level-options" id="logsLevelOptions" role="listbox" aria-label="告警级别选项" hidden>
                  ${[['all', '全部级别'], ['danger', '严重'], ['warn', '告警'], ['info', '提示']]
                    .map(
                      ([v, label]) =>
                        `<button type="button" role="option" aria-selected="${v === 'all'}" data-level="${v}"><span class="level-dot level-${v}"></span><span>${label}</span><span class="level-check">✓</span></button>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>

          <div class="logs-filter-row logs-search-row">
            <div class="search-box logs-search-box">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                id="logsSearchInput"
                type="text"
                placeholder="搜索域名、路径、来源 IP、状态码或详情摘要…"
                title="支持域名、路径、来源 IP、状态码或详情摘要"
                autocomplete="off"
                spellcheck="false"
              />
              <button type="button" class="logs-search-clear" id="btnLogsSearchClear" title="清空搜索" style="display:none;">×</button>
            </div>
            <div class="logs-result-meta mono muted" id="logsResultMeta">加载中…</div>
          </div>
        </div>

        <!-- Independent Dismissible Active Filter Chips Bar (Exact Host, Category, Retention, Severity) -->
        <div id="logsActiveChipsRow" style="display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--ios-divider);background:var(--ios-surface-low);"></div>

        <div id="logsStreamHost" style="padding:16px;">${skeletonHtml(5)}</div>
        <div id="logsPagerHost"></div>
      </section>
    </div>
  `;

  const searchInput = containerEl.querySelector('#logsSearchInput');
  const searchClearBtn = containerEl.querySelector('#btnLogsSearchClear');
  const levelAbort = new AbortController();
  const levelTrigger = containerEl.querySelector('#logsLevelTrigger');
  const levelOptions = containerEl.querySelector('#logsLevelOptions');

  const closeLevel = () => {
    if (!levelOptions || !levelTrigger) return;
    levelOptions.hidden = true;
    levelTrigger.setAttribute('aria-expanded', 'false');
  };

  const syncLevel = () => {
    if (!levelTrigger || !levelOptions) return;
    const span = levelTrigger.querySelector('span');
    if (span) span.textContent = SEVERITY_LABELS[filterState.severity] || SEVERITY_LABELS.all;
    levelOptions.querySelectorAll('[data-level]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.level === filterState.severity));
    });
  };

  function renderActiveFilterChips() {
    const chipsRow = containerEl.querySelector('#logsActiveChipsRow');
    if (!chipsRow) return;

    if (filterState.tab === 'audits') {
      chipsRow.style.display = 'none';
      chipsRow.innerHTML = '';
      return;
    }

    const chips = [];
    if (exactHost) {
      chips.push(`
        <span class="chip active" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 12px;border-radius:999px;background:var(--accent-dim);color:var(--accent-text);border:1px solid var(--accent-border);font-size:12px;font-weight:600;">
          <span>精确主机：</span>
          <span class="mono">${esc(exactHost)}</span>
          <span style="opacity:0.72;font-size:11px;font-weight:500;">(含全部入口)</span>
          <button type="button" id="btnClearExactHost" aria-label="移除精确主机筛选" title="移除精确主机筛选"
            style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;border:0;background:rgba(0,122,255,0.16);color:inherit;font-size:13px;line-height:1;cursor:pointer;margin-left:2px;">×</button>
        </span>
      `);
    }

    if (filterState.category !== 'all') {
      const catMeta = CATEGORY_META[filterState.category] || { label: filterState.category };
      chips.push(`
        <span class="chip active" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 11px;border-radius:999px;font-size:12px;">
          <span>分类：${esc(catMeta.label)}</span>
          <button type="button" data-clear-chip="category" aria-label="清除分类筛选"
            style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:0;background:rgba(15,23,42,0.10);color:inherit;font-size:12px;line-height:1;cursor:pointer;">×</button>
        </span>
      `);
    }

    if (filterState.retention !== 'all') {
      const retLabel = filterState.retention === 'permanent' ? '仅永久攻击存档' : `${latestData.retentionDays || 7}天滚动`;
      chips.push(`
        <span class="chip active" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 11px;border-radius:999px;font-size:12px;">
          <span>留存：${esc(retLabel)}</span>
          <button type="button" data-clear-chip="retention" aria-label="清除留存筛选"
            style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:0;background:rgba(15,23,42,0.10);color:inherit;font-size:12px;line-height:1;cursor:pointer;">×</button>
        </span>
      `);
    }

    if (filterState.statusCode) {
      chips.push(`
        <span class="chip active" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 11px;border-radius:999px;font-size:12px;">
          <span class="mono">状态码：HTTP ${esc(filterState.statusCode)}</span>
          <button type="button" data-clear-chip="statusCode" aria-label="清除状态码筛选"
            style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:0;background:rgba(15,23,42,0.10);color:inherit;font-size:12px;line-height:1;cursor:pointer;">×</button>
        </span>
      `);
    }

    if (filterState.severity !== 'all') {
      chips.push(`
        <span class="chip active" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 11px;border-radius:999px;font-size:12px;">
          <span>级别：${esc(SEVERITY_LABELS[filterState.severity] || filterState.severity)}</span>
          <button type="button" data-clear-chip="severity" aria-label="清除级别筛选"
            style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:0;background:rgba(15,23,42,0.10);color:inherit;font-size:12px;line-height:1;cursor:pointer;">×</button>
        </span>
      `);
    }

    if (!chips.length) {
      chipsRow.style.display = 'none';
      chipsRow.innerHTML = '';
      return;
    }

    chipsRow.style.display = 'flex';
    chipsRow.innerHTML = `
      <span class="muted" style="font-size:11.5px;font-weight:600;">已启用筛选：</span>
      ${chips.join('')}
      <button type="button" class="btn btn-ghost btn-sm" id="btnLogsClearFilters" style="margin-left:auto;height:26px;padding:0 10px;font-size:11.5px;color:var(--accent-text);">
        重置全部筛选
      </button>
    `;

    chipsRow.querySelector('#btnClearExactHost')?.addEventListener('click', () => {
      exactHost = '';
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    });

    chipsRow.querySelectorAll('[data-clear-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.getAttribute('data-clear-chip');
        if (kind === 'category') filterState.category = 'all';
        else if (kind === 'retention') filterState.retention = 'all';
        else if (kind === 'statusCode') filterState.statusCode = '';
        else if (kind === 'severity') {
          filterState.severity = 'all';
          const sevEl = containerEl.querySelector('#logsSevSelect');
          if (sevEl) sevEl.value = 'all';
          syncLevel();
        }
        page = 1;
        syncFilterVisuals();
        fetchLogs(false);
      });
    });

    chipsRow.querySelector('#btnLogsClearFilters')?.addEventListener('click', () => {
      exactHost = '';
      filterState.category = 'all';
      filterState.retention = 'all';
      filterState.severity = 'all';
      filterState.statusCode = '';
      filterState.search = '';
      page = 1;
      if (searchInput) searchInput.value = '';
      const sevEl = containerEl.querySelector('#logsSevSelect');
      if (sevEl) sevEl.value = 'all';
      syncLevel();
      syncFilterVisuals();
      fetchLogs(false);
    });
  }

  function syncFilterVisuals() {
    const isAudits = filterState.tab === 'audits';

    // Tab-aware visibility: hide anomaly-only controls when viewing Operation Audits
    const kpiGrid = containerEl.querySelector('#logsKpiGrid');
    const insightGrid = containerEl.querySelector('#logsInsightGrid');
    const eventsOnlyControls = containerEl.querySelector('#logsEventsOnlyControls');
    const clearBtn = containerEl.querySelector('#btnLogsClear');

    if (kpiGrid) kpiGrid.style.display = isAudits ? 'none' : '';
    if (insightGrid) insightGrid.style.display = isAudits ? 'none' : '';
    if (eventsOnlyControls) eventsOnlyControls.style.display = isAudits ? 'none' : 'flex';
    if (clearBtn) clearBtn.style.display = isAudits ? 'none' : '';

    if (isAudits) closeLevel();

    if (searchInput) {
      searchInput.placeholder = isAudits
        ? '搜索审计操作、模块、操作人或目标详情…'
        : '搜索域名、路径、来源 IP、状态码或详情摘要…';
    }

    containerEl.querySelectorAll('[data-kpi-cat]').forEach((card) => {
      const c = card.getAttribute('data-kpi-cat');
      card.classList.toggle('active', !isAudits && filterState.category === c);
    });

    containerEl.querySelectorAll('#logsRetPills .pill').forEach((p) => {
      p.classList.toggle('active', p.getAttribute('data-ret') === filterState.retention);
    });

    containerEl.querySelectorAll('#logsModeSeg [data-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-tab') === filterState.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    containerEl.querySelectorAll('#logsTimeSeg [data-hours]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.getAttribute('data-hours')) === filterState.hours);
    });

    if (searchClearBtn) {
      searchClearBtn.style.display = filterState.search ? '' : 'none';
    }

    renderActiveFilterChips();
  }

  function openEventDetailDrawer(item) {
    if (!item) return;
    const catMeta = CATEGORY_META[item.category] || { label: item.category, tone: 'neutral' };
    const isPerm = item.retentionTier === 'permanent';
    const retentionText = isPerm
      ? '攻击/WAF 永久存档（自动清理永不删除）'
      : item.pinned
        ? '已由管理员标星永久保留（自动清理跳过）'
        : `普通异常日志（${latestData.retentionDays} 天滚动自动清理）`;

    openDrawer({
      title: item.title || '安全事件详情',
      subtitle: `${catMeta.label} · ${SOURCE_LABELS[item.source] || item.source} · ${fmtDate(item.createdAt)}`,
      width: 560,
      contentHtml: `
        <div class="logs-drawer-content">
          <div class="logs-drawer-badges">
            ${badgeHtml(catMeta.label, catMeta.tone)}
            ${severityBadge(item.severity, item.statusCode)}
            ${retentionBadgeHtml(item, latestData.retentionDays)}
          </div>

          <div class="logs-drawer-box">
            <div class="logs-drawer-label">事件摘要与诊断详情</div>
            <div class="logs-drawer-detail">${esc(item.detail || item.title || '—')}</div>
          </div>

          <div class="logs-drawer-kv">
            <div class="logs-kv-item">
              <span class="logs-kv-k">发生时间</span>
              <span class="logs-kv-v mono">${esc(fmtDate(item.createdAt))} (${esc(fmtRelative(item.createdAt))})</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">目标主机 / 对象</span>
              <span class="logs-kv-v mono" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span>${esc(item.host || '—')}</span>
                ${
                  item.host && item.host !== '—'
                    ? `<button type="button" class="btn btn-ghost btn-sm" id="drawerFilterThisHost" style="height:22px;padding:0 8px;font-size:11px;color:var(--accent-text);">按此主机筛选</button>`
                    : ''
                }
              </span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">请求方法与路径</span>
              <span class="logs-kv-v mono" style="word-break:break-all;">${esc(item.method ? `${item.method} ${item.path || '/'}` : item.path || '—')}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">监听通道</span>
              <span class="logs-kv-v mono">${esc(item.listener || 'default')}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">来源 IP</span>
              <span class="logs-kv-v mono">${esc(item.clientIp || '—')}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">处理耗时</span>
              <span class="logs-kv-v mono">${esc(formatDuration(item.durationMs))}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">事件来源</span>
              <span class="logs-kv-v mono">${esc(SOURCE_LABELS[item.source] || item.source)}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">留存策略</span>
              <span class="logs-kv-v">${esc(retentionText)}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">事件 ID</span>
              <span class="logs-kv-v mono muted">${esc(item.id)}</span>
            </div>
          </div>

          <div class="logs-drawer-actions">
            ${
              !isPerm
                ? `
              <button type="button" class="btn ${item.pinned ? 'btn-tonal' : 'btn-primary'}" id="drawerPinToggleBtn">
                ${item.pinned ? '取消标星永久保留' : `${LOG_SVG_STAR}<span>标星永久保留</span>`}
              </button>
            `
                : `
              <span class="muted" style="font-size:12px;display:inline-flex;align-items:center;gap:5px;">${LOG_SVG_SHIELD}<span>该事件属于永久安全取证档案，无需手动标星</span></span>
            `
            }
            <button type="button" class="btn btn-tonal" id="drawerCopyJsonBtn">复制结构化 JSON</button>
          </div>
        </div>
      `,
      onMount(bodyEl, { close }) {
        bodyEl.querySelector('#drawerCopyJsonBtn')?.addEventListener('click', () => {
          copyText(JSON.stringify(item, null, 2), '已复制事件脱敏 JSON');
        });
        bodyEl.querySelector('#drawerFilterThisHost')?.addEventListener('click', () => {
          exactHost = String(item.host || '').trim();
          filterState.tab = 'events';
          page = 1;
          close();
          syncFilterVisuals();
          fetchLogs(false);
        });
        bodyEl.querySelector('#drawerPinToggleBtn')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const nextPinned = !item.pinned;
            const res = await apiPost(`/api/logs/${encodeURIComponent(item.id)}/pin`, { pinned: nextPinned });
            toast(nextPinned ? '已标星为永久保留，过期清理将跳过该条' : '已取消标星，恢复按保留天数滚动清理', 'ok');
            close();
            await fetchLogs(false);
            ctx.refreshOverview?.().catch(() => {});
            if (res?.event) openEventDetailDrawer(res.event);
          } catch (err) {
            toast(err?.message || '切换标星失败', 'danger');
            btn.disabled = false;
          }
        });
      },
    });
  }

  function renderSummaryAndInsights(data) {
    const s = data.summary || {};
    const days = Number(data.retentionDays || 7);

    const policyText = containerEl.querySelector('#logsPolicyText');
    if (policyText) {
      policyText.textContent = `普通日志滚动保留 ${days} 天 · 攻击与暴破事件永久存档 · 已永久归档 ${s.permanentCount || 0} 条`;
    }

    const stdPill = containerEl.querySelector('#pillRetStd');
    if (stdPill) stdPill.innerHTML = `${LOG_SVG_CLOCK}<span>${esc(days)}天滚动</span>`;

    const setVal = (sel, v) => {
      const el = containerEl.querySelector(sel);
      if (el) el.textContent = String(v ?? 0);
    };
    setVal('#kpiValAttack', s.attackCount || 0);
    setVal('#kpiValProxy', s.proxyErrorCount || 0);
    setVal('#kpiValInfra', s.infraLimitCount || 0);
    setVal('#kpiValAuth', s.authFailCount || 0);

    const subAttack = containerEl.querySelector('#kpiSubAttack');
    if (subAttack) {
      subAttack.textContent = `WAF + 登录暴破 · 累计永久 ${s.permanentAttackTotal || 0} 条`;
    }

    const winBadge = containerEl.querySelector('#insightWindowBadge');
    if (winBadge) winBadge.textContent = windowLabel(filterState.hours);

    // Top 5 Anomaly Hosts (clicking toggles exactHost filter)
    const hostsEl = containerEl.querySelector('#logsTopHostsHost');
    if (hostsEl) {
      const topHosts = (Array.isArray(s.topHosts) ? s.topHosts : []).slice(0, 5);
      if (!topHosts.length) {
        hostsEl.innerHTML = `<div class="muted" style="font-size:12.5px;padding:12px 0;">当前时间窗口内暂无异常命中目标</div>`;
      } else {
        const maxCnt = Math.max(1, ...topHosts.map((h) => Number(h.count || 0)));
        hostsEl.innerHTML = topHosts
          .map((h) => {
            const hostStr = String(h.host || '');
            const pct = Math.max(8, Math.round((Number(h.count || 0) / maxCnt) * 100));
            const isAttack = Number(h.attackCount || 0) > 0;
            const isSelected = Boolean(exactHost) && exactHost.toLowerCase() === hostStr.toLowerCase();
            return `
              <button type="button" class="logs-host-bar-row ${isSelected ? 'selected' : ''}" data-filter-host="${esc(hostStr)}" title="${isSelected ? '点击取消精确主机筛选' : `点击按主机 ${hostStr} 精确筛选`}">
                <div class="logs-host-bar-meta">
                  <span class="mono truncate logs-host-name">${esc(hostStr)}</span>
                  <span class="mono logs-host-count">
                    ${isAttack ? `<span class="text-danger" style="display:inline-flex;align-items:center;gap:3px;">${LOG_SVG_SHIELD}${Number(h.attackCount || 0)}</span> · ` : ''}${Number(h.count || 0)} 次
                  </span>
                </div>
                <div class="logs-host-track">
                  <div class="logs-host-fill ${isAttack ? 'danger' : 'warn'}" style="width:${pct}%"></div>
                </div>
              </button>
            `;
          })
          .join('');

        hostsEl.querySelectorAll('[data-filter-host]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const host = String(btn.getAttribute('data-filter-host') || '').trim();
            exactHost = exactHost.toLowerCase() === host.toLowerCase() ? '' : host;
            filterState.tab = 'events';
            page = 1;
            syncFilterVisuals();
            fetchLogs(false);
          });
        });
      }
    }

    // HTTP Status Code Distribution
    const statusEl = containerEl.querySelector('#logsStatusPillsHost');
    const codesBadge = containerEl.querySelector('#insightCodesBadge');
    const codes = Array.isArray(s.statusCodes) ? s.statusCodes : [];
    if (codesBadge) {
      codesBadge.textContent = `${codes.length} 类`;
    }
    if (statusEl) {
      if (!codes.length) {
        statusEl.innerHTML = `<div class="muted" style="font-size:12.5px;padding:12px 0;">当前时间窗口内暂无 HTTP 状态码分布</div>`;
      } else {
        const totalCodeHits = Math.max(1, codes.reduce((n, c) => n + Number(c.count || 0), 0));
        const maxCodeHits = Math.max(1, ...codes.map((c) => Number(c.count || 0)));
        statusEl.innerHTML = codes
          .map((sc) => {
            const codeStr = String(sc.statusCode);
            const cnt = Number(sc.count || 0);
            const sharePct = Math.round((cnt / totalCodeHits) * 100);
            const barPct = Math.max(4, Math.round((cnt / maxCodeHits) * 100));
            const tone = statusToneForCode(sc.statusCode);
            const active = filterState.statusCode === codeStr;
            return `
              <button type="button" class="logs-status-pill tone-${tone} ${active ? 'active' : ''}" data-filter-code="${esc(codeStr)}" title="${active ? '点击清除状态码过滤' : `点击过滤 HTTP ${codeStr} 异常`}">
                <span class="mono" style="font-weight:700;">HTTP ${esc(codeStr)}</span>
                <span class="logs-status-pill-cnt mono">${esc(cnt)} 次 · ${sharePct}%</span>
                <span class="logs-code-track"><span style="width:${barPct}%"></span></span>
              </button>
            `;
          })
          .join('');

        statusEl.querySelectorAll('[data-filter-code]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const code = btn.getAttribute('data-filter-code') || '';
            filterState.statusCode = filterState.statusCode === code ? '' : code;
            filterState.tab = 'events';
            page = 1;
            syncFilterVisuals();
            fetchLogs(false);
          });
        });
      }
    }
  }

  function renderStream(data) {
    const host = containerEl.querySelector('#logsStreamHost');
    const metaEl = containerEl.querySelector('#logsResultMeta');
    if (!host) return;

    if (filterState.tab === 'audits') {
      const audits = Array.isArray(data.audits) ? data.audits : [];
      if (metaEl) metaEl.textContent = `操作审计 ${data.pagination?.total ?? audits.length} 条`;

      if (!audits.length) {
        host.innerHTML = emptyStateHtml({
          title: '暂无匹配的操作审计流水',
          desc: '执行管理配置变更或放宽时间/关键词搜索条件后将显示审计记录。',
        });
        return;
      }

      host.innerHTML = auditTableHtml(audits);
      bindAuditDetails(host, audits);
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const days = Number(data.retentionDays || 7);
    if (metaEl) {
      const totalMatched = Number(data.pagination?.total ?? data.summary?.filteredTotal ?? items.length);
      metaEl.textContent = `命中 ${totalMatched} 条（当前页 ${items.length} 条）`;
    }

    if (!items.length) {
      host.innerHTML = emptyStateHtml({
        title: exactHost ? `主机 ${exactHost} 暂无匹配的异常或攻击记录` : '当前筛选条件下暂无异常或攻击记录',
        desc: '系统运行平稳，或尝试切换时间范围至「近 7 天」/「全部」查看历史永久攻击归档。',
      });
      return;
    }

    host.innerHTML = `
      <div class="logs-stream-list" role="list">
        <div class="logs-stream-head">
          <span>时间</span>
          <span>分类与留存</span>
          <span>状态 / 级别</span>
          <span>目标与路径</span>
          <span>来源 IP · 耗时</span>
          <span>事件摘要</span>
          <span style="text-align:right;">操作</span>
        </div>
        ${items
          .map((item) => {
            const catMeta = CATEGORY_META[item.category] || { label: item.category, tone: 'neutral' };
            const isPerm = item.retentionTier === 'permanent';
            return `
            <div class="logs-row ${isPerm ? 'is-permanent' : ''} ${item.pinned ? 'is-pinned' : ''}" data-log-id="${esc(item.id)}" role="listitem" tabindex="0">
              <div class="logs-col-time" title="${esc(fmtDate(item.createdAt))}">
                <div class="mono logs-time-rel">${esc(fmtRelative(item.createdAt))}</div>
                <div class="mono muted logs-time-abs">${esc(fmtDate(item.createdAt).slice(5))}</div>
              </div>

              <div class="logs-col-cat">
                ${badgeHtml(catMeta.label, catMeta.tone)}
                ${retentionBadgeHtml(item, days)}
              </div>

              <div class="logs-col-sev">
                ${severityBadge(item.severity, item.statusCode)}
                <span class="mono muted" style="font-size:10.5px;">${esc(SOURCE_LABELS[item.source] || item.source)}</span>
              </div>

              <div class="logs-col-target">
                <div class="mono logs-target-host truncate" title="${esc(item.host || '—')}">${esc(item.host || '—')}</div>
                <div class="mono muted logs-target-path truncate" title="${esc(item.method ? `${item.method} ${item.path || '/'}` : item.path || '')}">
                  ${item.method ? `<span class="logs-method-tag">${esc(item.method)}</span>` : ''}${esc(item.path || '—')}
                </div>
              </div>

              <div class="logs-col-ip">
                <div class="mono logs-ip-val truncate">${esc(item.clientIp || '—')}</div>
                <div class="mono muted logs-dur-val">${esc(formatDuration(item.durationMs))}</div>
              </div>

              <div class="logs-col-summary">
                <div class="logs-summary-title truncate" title="${esc(item.title)}">${esc(item.title)}</div>
                <div class="logs-summary-detail truncate" title="${esc(item.detail)}">${esc(item.detail || '—')}</div>
              </div>

              <div class="logs-col-actions">
                ${
                  !isPerm
                    ? `
                  <button
                    type="button"
                    class="logs-pin-btn ${item.pinned ? 'active' : ''}"
                    data-pin-id="${esc(item.id)}"
                    data-pin-next="${item.pinned ? '0' : '1'}"
                    title="${item.pinned ? '取消标星永久保留' : '标星永久保留（免疫自动清理）'}"
                    aria-label="${item.pinned ? '取消标星' : '标星永久保留'}"
                  >
                    ${item.pinned ? '★' : '☆'}
                  </button>
                `
                    : `
                  <span class="logs-perm-lock" title="攻击事件永久存档">${LOG_SVG_SHIELD}</span>
                `
                }
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    `;

    // Bind row click -> open detail drawer
    const itemById = new Map(items.map((it) => [it.id, it]));
    host.querySelectorAll('.logs-row[data-log-id]').forEach((row) => {
      const openRow = () => openEventDetailDrawer(itemById.get(row.getAttribute('data-log-id')));
      row.addEventListener('click', (e) => {
        if (e.target?.closest?.('[data-pin-id]')) return;
        openRow();
      });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openRow();
        }
      });
    });

    // Bind quick pin buttons
    host.querySelectorAll('[data-pin-id]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-pin-id');
        const nextPinned = btn.getAttribute('data-pin-next') === '1';
        btn.disabled = true;
        try {
          await apiPost(`/api/logs/${encodeURIComponent(id)}/pin`, { pinned: nextPinned });
          toast(nextPinned ? '已标星永久保留' : '已取消标星', 'ok');
          await fetchLogs(false);
          ctx.refreshOverview?.().catch(() => {});
        } catch (err) {
          toast(err?.message || '操作失败', 'danger');
          btn.disabled = false;
        }
      });
    });
  }

  async function fetchLogs(forceRefresh = false) {
    const seq = ++fetchSeq;
    const isAudits = filterState.tab === 'audits';
    const params = new URLSearchParams();
    params.set('hours', String(filterState.hours));
    if (!isAudits) {
      if (exactHost) params.set('host', exactHost);
      if (filterState.statusCode) params.set('statusCode', filterState.statusCode);
      params.set('category', filterState.category);
      params.set('retention', filterState.retention);
      params.set('severity', filterState.severity);
    } else {
      params.set('includeAudits', '1');
    }
    if (filterState.search.trim()) params.set('search', filterState.search.trim());
    if (forceRefresh) params.set('refresh', '1');

    const filterKey = JSON.stringify({
      ...filterState,
      exactHost: isAudits ? '' : exactHost,
      statusCode: isAudits ? '' : filterState.statusCode,
    });
    if (filterKey !== lastFilter) {
      page = 1;
      lastFilter = filterKey;
    }
    params.set('page', String(page));
    params.set('limit', String(pageSize));

    try {
      const data = await apiGet(`/api/logs/unified?${params.toString()}`);
      if (destroyed || seq !== fetchSeq) return;
      latestData = data || latestData;
      renderSummaryAndInsights(latestData);
      renderActiveFilterChips();
      renderStream(latestData);

      const p = pageInfo(data.pagination?.total || 0, data.pagination?.page || page, pageSize);
      page = p.page;
      const ph = containerEl.querySelector('#logsPagerHost');
      if (ph) {
        if (p.total > 0) {
          ph.innerHTML = pagerHtml(p, isAudits ? '操作审计分页' : '异常日志分页');
          bindPager(ph, p, (next, size) => {
            page = next;
            pageSize = size;
            fetchLogs(false);
          });
        } else {
          ph.innerHTML = '';
        }
      }
    } catch (err) {
      if (destroyed || seq !== fetchSeq) return;
      const host = containerEl.querySelector('#logsStreamHost');
      if (host) {
        host.innerHTML = emptyStateHtml({ title: '日志拉取失败', desc: err?.message });
      }
    }
  }

  // 2-Step Clear Preview Drawer (Step 1: Choose Scope -> Step 2: Preview Counts & Confirm Execute)
  function openClearPreviewDrawer() {
    if (filterState.tab === 'audits') {
      toast('请切换到异常事件流后再执行手动清理', 'info');
      return;
    }

    const retentionLabel =
      filterState.retention === 'permanent'
        ? '仅永久攻击存档'
        : filterState.retention === 'standard'
          ? `${latestData.retentionDays || 7}天滚动`
          : '';
    const activeFilterSummary = [
      `时间范围：${windowLabel(filterState.hours)}`,
      exactHost ? `精确主机：${exactHost}` : '',
      filterState.category !== 'all' ? `分类：${CATEGORY_META[filterState.category]?.label || filterState.category}` : '',
      retentionLabel ? `留存：${retentionLabel}` : '',
      filterState.statusCode ? `状态码：HTTP ${filterState.statusCode}` : '',
      filterState.severity !== 'all' ? `级别：${SEVERITY_LABELS[filterState.severity] || filterState.severity}` : '',
      filterState.search.trim() ? `关键词：${filterState.search.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    openDrawer({
      title: '手动清理普通异常',
      width: 500,
      contentHtml: `<div id="logsClearDrawerBody"></div>`,
      onMount(bodyEl, { close }) {
        const root = bodyEl.querySelector('#logsClearDrawerBody');

        function renderStep1(infoBanner = '') {
          root.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:14px;">
              ${
                infoBanner
                  ? `<div style="padding:10px 12px;border-radius:12px;background:var(--accent-dim);border:1px solid var(--accent-border);color:var(--accent-text);font-size:12.5px;">${esc(infoBanner)}</div>`
                  : ''
              }
              <div style="padding:14px;border-radius:16px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);display:flex;flex-direction:column;gap:10px;">
                <div style="font-weight:650;font-size:13.5px;color:var(--text-primary);">方案一：清理当前筛选条件下的普通异常</div>
                <div class="muted" style="font-size:12px;line-height:1.5;">
                  范围涵盖全部分页（${esc(activeFilterSummary)}）。
                </div>
                <div>
                  <button type="button" class="btn btn-primary btn-sm" data-clear-scope="filtered">下一步：预览当前筛选数量</button>
                </div>
              </div>

              <div style="padding:14px;border-radius:16px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);display:flex;flex-direction:column;gap:10px;">
                <div style="font-weight:650;font-size:13.5px;color:var(--text-primary);">方案二：清理全部反代访问异常日志</div>
                <div class="muted" style="font-size:12px;line-height:1.5;">
                  包含全部时间与域名的 HTTP 4xx/5xx 等普通反代记录，无需等待自动滚动过期。
                </div>
                <div>
                  <button type="button" class="btn btn-tonal btn-sm" data-clear-scope="proxy">下一步：预览全部反代异常</button>
                </div>
              </div>

              <div style="padding:11px 13px;border-radius:13px;background:var(--ok-dim);border:1px solid var(--ok-border);font-size:12px;color:var(--ok-text);line-height:1.5;display:flex;align-items:flex-start;gap:7px;">
                <span style="margin-top:2px;">${LOG_SVG_SHIELD}</span>
                <span>安全留存铁律：WAF / 暴破等永久攻击存档、手动标星记录以及操作审计日志均会被自动跳过并完整保留。</span>
              </div>
            </div>
          `;

          root.querySelectorAll('[data-clear-scope]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const isProxy = btn.dataset.clearScope === 'proxy';
              const label = isProxy ? '清理全部反代访问异常' : '清理当前筛选的普通异常';
              const filters = isProxy
                ? { hours: 0, category: 'proxy_error', source: 'all', severity: 'all', retention: 'all', host: '', search: '' }
                : { ...filterState, host: exactHost };

              root.querySelectorAll('button').forEach((b) => {
                b.disabled = true;
              });
              btn.textContent = '正在统计预览…';

              try {
                const preview = await apiPost('/api/logs/clear-preview', { filters });
                if (destroyed) return;
                if (!preview?.count) {
                  toast('当前筛选下没有可清理的普通异常', 'info');
                  renderStep1(`「${label}」范围内没有可清理的普通异常记录（受保护/跳过 ${preview?.skipped || 0} 条）。`);
                  return;
                }
                renderStep2(preview, label);
              } catch (err) {
                toast(err?.message || '获取清理预览失败', 'danger');
                renderStep1(err?.message || '获取清理预览失败，请重试');
              }
            });
          });
        }

        function renderStep2(preview, label) {
          root.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:14px;">
              <div style="font-size:13px;font-weight:650;color:var(--text-primary);">第二步：确认清理预览 · ${esc(label)}</div>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                <div style="padding:14px;border-radius:16px;background:var(--danger-dim);border:1px solid var(--danger-border);">
                  <div class="muted" style="font-size:11.5px;">即将移出列表</div>
                  <div class="mono" style="font-size:24px;font-weight:750;color:var(--danger-text);margin-top:4px;">${esc(preview.count)}</div>
                  <div class="muted" style="font-size:11px;margin-top:2px;">条普通异常记录</div>
                </div>
                <div style="padding:14px;border-radius:16px;background:var(--ok-dim);border:1px solid var(--ok-border);">
                  <div class="muted" style="font-size:11.5px;">受保护自动跳过</div>
                  <div class="mono" style="font-size:24px;font-weight:750;color:var(--ok-text);margin-top:4px;">${esc(preview.skipped || 0)}</div>
                  <div class="muted" style="font-size:11px;margin-top:2px;">条永久攻击 / 标星记录</div>
                </div>
              </div>

              <div class="muted" style="font-size:12px;line-height:1.6;">
                已锁定本次预览的精确事件快照，后续新到达的故障告警不会受影响；操作审计与原去重标记保留，刷新页面后已清理记录不会重新出现。
                ${preview.truncated ? '<br><strong style="color:var(--warn-text);">提示：本次单批最多处理前 10,000 条，剩余记录可再次清理。</strong>' : ''}
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:10px;border-top:1px solid var(--ios-divider);">
                <button type="button" class="btn btn-tonal" id="btnClearStepBack">← 返回重选</button>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn btn-ghost" id="btnClearStepCancel">取消</button>
                  <button type="button" class="btn btn-danger" id="btnClearStepConfirm">确认清理 ${esc(preview.count)} 条</button>
                </div>
              </div>
            </div>
          `;

          root.querySelector('#btnClearStepBack')?.addEventListener('click', () => renderStep1());
          root.querySelector('#btnClearStepCancel')?.addEventListener('click', close);
          root.querySelector('#btnClearStepConfirm')?.addEventListener('click', async (e) => {
            const confirmBtn = e.currentTarget;
            confirmBtn.disabled = true;
            confirmBtn.textContent = '清理中…';
            try {
              const result = await apiPost('/api/logs/clear', { ids: preview.ids });
              toast(
                `已清理 ${result.cleared || 0} 条普通异常${result.skipped ? `，跳过 ${result.skipped} 条` : ''}`,
                'ok'
              );
              close();
              page = 1;
              await fetchLogs(false);
              ctx.refreshOverview?.().catch(() => {});
            } catch (err) {
              toast(err?.message || '执行清理失败', 'danger');
              confirmBtn.disabled = false;
              confirmBtn.textContent = `确认清理 ${preview.count} 条`;
            }
          });
        }

        renderStep1();
      },
    });
  }

  // Bind KPI cards click -> filter category
  containerEl.querySelectorAll('[data-kpi-cat]').forEach((card) => {
    card.addEventListener('click', () => {
      const c = card.getAttribute('data-kpi-cat');
      filterState.tab = 'events';
      filterState.category = filterState.category === c ? 'all' : c;
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Mode Switcher (Events vs Audits)
  containerEl.querySelectorAll('#logsModeSeg [data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.getAttribute('data-tab') || 'events';
      if (filterState.tab === nextTab) return;
      filterState.tab = nextTab;
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Time Window segmented control
  containerEl.querySelectorAll('#logsTimeSeg [data-hours]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterState.hours = Number(btn.getAttribute('data-hours') ?? 24);
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Retention pills
  containerEl.querySelectorAll('#logsRetPills .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      filterState.retention = pill.getAttribute('data-ret') || 'all';
      filterState.tab = 'events';
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Severity custom listbox
  levelTrigger?.addEventListener('click', () => {
    if (!levelOptions) return;
    levelOptions.hidden = !levelOptions.hidden;
    levelTrigger.setAttribute('aria-expanded', String(!levelOptions.hidden));
    if (!levelOptions.hidden) {
      levelOptions.querySelector('[aria-selected="true"]')?.focus();
    }
  });

  levelOptions?.querySelectorAll('[data-level]').forEach((b) => {
    b.addEventListener('click', () => {
      const select = containerEl.querySelector('#logsSevSelect');
      if (select) {
        select.value = b.dataset.level;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      syncLevel();
      closeLevel();
      levelTrigger?.focus();
    });
  });

  document.addEventListener(
    'click',
    (e) => {
      if (!e.target.closest('.logs-level-control')) closeLevel();
    },
    { signal: levelAbort.signal }
  );

  levelOptions?.addEventListener('keydown', (e) => {
    const choices = [...levelOptions.querySelectorAll('[data-level]')];
    const i = choices.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLevel();
      levelTrigger?.focus();
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const idx =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? choices.length - 1
            : (i + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
      choices[idx]?.focus();
    }
  });

  containerEl.querySelector('#logsSevSelect')?.addEventListener('change', (e) => {
    filterState.severity = e.target.value || 'all';
    filterState.tab = 'events';
    page = 1;
    syncFilterVisuals();
    fetchLogs(false);
  });

  // Bind IME-safe Search Box
  const scheduleSearch = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      filterState.search = searchInput ? searchInput.value : '';
      page = 1;
      syncFilterVisuals();
      fetchLogs(false);
    }, 220);
  };

  searchInput?.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  searchInput?.addEventListener('compositionend', () => {
    isComposing = false;
    scheduleSearch();
  });
  searchInput?.addEventListener('input', () => {
    if (isComposing) return;
    scheduleSearch();
  });
  searchClearBtn?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    filterState.search = '';
    page = 1;
    syncFilterVisuals();
    fetchLogs(false);
    searchInput?.focus();
  });

  // Bind Top Action Buttons: 2-Step Clear Drawer, Prune, Export JSON, Refresh
  containerEl.querySelector('#btnLogsClear')?.addEventListener('click', openClearPreviewDrawer);

  containerEl.querySelector('#btnLogsPrune')?.addEventListener('click', async () => {
    const days = Number(latestData.retentionDays || 7);
    const ok = await confirmAction({
      title: '清理过期普通日志',
      message: `将清理超过 ${days} 天的普通异常日志与旧审计记录。所有 WAF / 暴破攻击事件及手动标星记录将 100% 永久保留，不受影响。`,
      confirmLabel: '立即清理',
    });
    if (!ok) return;
    try {
      const res = await apiPost('/api/logs/prune', {});
      toast(
        `已清理 ${res.prunedEvents || 0} 条过期普通日志、${res.prunedAudits || 0} 条旧审计（永久档案保留 ${res.permanentKept || 0} 条）`,
        'ok'
      );
      await fetchLogs(false);
      ctx.refreshOverview?.().catch(() => {});
    } catch (err) {
      toast(err?.message || '清理过期日志失败', 'danger');
    }
  });

  containerEl.querySelector('#btnLogsExport')?.addEventListener('click', () => {
    const isAudits = filterState.tab === 'audits';
    const payload = isAudits
      ? {
          exportedAt: new Date().toISOString(),
          service: 'homenet-hub',
          type: 'audit-logs',
          filter: { hours: filterState.hours, search: filterState.search },
          audits: latestData.audits || [],
        }
      : {
          exportedAt: new Date().toISOString(),
          service: 'homenet-hub',
          type: 'security-events',
          retentionDays: latestData.retentionDays,
          filter: { ...filterState, host: exactHost },
          summary: latestData.summary,
          items: latestData.items || [],
        };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `homenet-${isAudits ? 'audit' : 'security'}-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const exportedCount = isAudits ? latestData.audits?.length || 0 : latestData.items?.length || 0;
    toast(`已导出当前页 ${exportedCount} 条${isAudits ? '操作审计' : '脱敏安全'}日志 JSON`, 'ok');
  });

  containerEl.querySelector('#btnLogsRefresh')?.addEventListener('click', async () => {
    await fetchLogs(true);
    ctx.refreshOverview?.().catch(() => {});
    toast('已同步最新异常与攻击日志', 'info');
  });

  syncLevel();
  syncFilterVisuals();
  await fetchLogs(false);
  staggerReveal(containerEl);

  return () => {
    levelAbort.abort();
    destroyed = true;
    clearTimeout(searchDebounce);
  };
}
