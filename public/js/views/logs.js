/**
 * HomeNet Hub — Unified Security & Anomaly Logs Center
 * Apple Porcelain / Graphite Bento Layout · 7-Day Rolling / Permanent Attack Archive · Zero-IME-Break Search
 */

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
  bindSegmentedIndicators,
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

function retentionBadgeHtml(item, retentionDays) {
  if (item.retentionTier === 'permanent') {
    return `<span class="logs-ret-pill perm" title="攻击/WAF 事件受留存铁律保护，永不自动清理">🛡️ 永久</span>`;
  }
  if (item.pinned) {
    return `<span class="logs-ret-pill pinned" title="已手动标星，清理过期日志时永久保留">⭐ 标星永久</span>`;
  }
  return `<span class="logs-ret-pill std" title="超过 ${esc(retentionDays)} 天后自动滚动清理">⏱ ${esc(retentionDays)}天</span>`;
}

function formatDuration(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)}ms`;
}

export async function renderView(containerEl, ctx) {
  let destroyed = false;
  let segCleanup = null;
  let searchDebounce = null;
  let isComposing = false;
  let fetchSeq = 0;

  const filterState = {
    hours: 24,
    category: 'all', // 'all' | 'attack' | 'proxy_error' | 'infra_limit' | 'auth_system'
    retention: 'all', // 'all' | 'permanent' | 'standard'
    severity: 'all', // 'all' | 'danger' | 'warn' | 'info'
    search: '',
    tab: 'events', // 'events' | 'audits'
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
      <!-- 1. Hero Header & Retention Policy Shimmer Bar -->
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
            <button type="button" class="btn btn-tonal btn-sm" id="btnLogsPrune" title="清理超过保留天数的普通日志（攻击事件与标星日志永不删除）">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
              立即清理过期
            </button>
            <button type="button" class="btn btn-tonal btn-sm" id="btnLogsExport">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              导出 JSON
            </button>
            <button type="button" class="btn btn-primary btn-sm" id="btnLogsRefresh">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              刷新
            </button>
          </div>
        </div>
      </section>

      <!-- 2. Four Clickable Category Bento KPI Cards -->
      <section class="bento-grid-4 logs-kpi-grid" id="logsKpiGrid">
        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-danger reveal-item" data-kpi-cat="attack">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-danger" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </span>
            <span class="badge badge-danger">🛡️ 永久存档</span>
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
            <span class="badge badge-warn">4xx / 5xx</span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">反代网络异常</div>
            <div class="kpi-value mono tabular" id="kpiValProxy" style="margin-top:4px;">0</div>
          </div>
          <div class="bento-kpi-foot">
            <span class="muted">全站反代报错与服务响应超时</span>
          </div>
        </button>

        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-indigo reveal-item" data-kpi-cat="infra_limit">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-indigo" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </span>
            <span class="badge badge-indigo">节点 / 风控</span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">节点与订阅风控</div>
            <div class="kpi-value mono tabular" id="kpiValInfra" style="margin-top:4px;">0</div>
          </div>
          <div class="bento-kpi-foot">
            <span class="muted">VPS 掉线 / 超额熔断 / 设备超限</span>
          </div>
        </button>

        <button type="button" class="bento-card bento-kpi logs-kpi-card tone-card-teal reveal-item" data-kpi-cat="auth_system">
          <div class="bento-kpi-top">
            <span class="icon-tile tone-teal" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            </span>
            <span class="badge badge-teal">安全告警</span>
          </div>
          <div>
            <div class="muted" style="font-size:12px;">登录失败与系统告警</div>
            <div class="kpi-value mono tabular" id="kpiValAuth" style="margin-top:4px;">0</div>
          </div>
          <div class="bento-kpi-foot">
            <span class="muted">认证失败 / 证书续签告警</span>
          </div>
        </button>
      </section>

      <!-- 3. Bento Insight Strip: Top 5 Hosts + Status Code Pills -->
      <section class="split-grid ratio-60-40 logs-insight-grid">
        <div class="split-pane reveal-item">
          <div class="section-head" style="margin-bottom:12px;">
            <div class="section-head-left">
              <div class="section-title" style="font-size:14px;">Top 5 异常命中域名 / 目标</div>
              <div class="section-sub">点击任意目标快速填入检索过滤</div>
            </div>
            <span class="badge badge-neutral mono" id="insightWindowBadge">近 24 小时</span>
          </div>
          <div class="logs-host-bars" id="logsTopHostsHost"></div>
        </div>

        <div class="split-pane reveal-item">
          <div class="section-head" style="margin-bottom:12px;">
            <div class="section-head-left">
              <div class="section-title" style="font-size:14px;">状态码分布胶囊</div>
              <div class="section-sub">点击状态码按对应响应码筛选</div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="btnLogsClearFilters" style="display:none;">清除筛选</button>
          </div>
          <div class="logs-status-pills" id="logsStatusPillsHost"></div>
        </div>
      </section>

      <!-- 4. Persistent Unified Search & Filter Bar + Stream Host -->
      <section class="band-flush reveal-item">
        <div class="logs-filter-bar">
          <div class="logs-filter-row">
            <div class="seg-control" id="logsTimeSeg" role="tablist" aria-label="时间范围">
              <button type="button" data-hours="1">近 1 小时</button>
              <button type="button" class="active" data-hours="24">近 24 小时</button>
              <button type="button" data-hours="168">近 7 天</button>
              <button type="button" data-hours="0">全部</button>
            </div>

            <div class="filter-pills" id="logsRetPills">
              <button type="button" class="pill active" data-ret="all">全部留存</button>
              <button type="button" class="pill" data-ret="permanent">🛡️ 仅永久攻击存档</button>
              <button type="button" class="pill" data-ret="standard" id="pillRetStd">⏱ 7天滚动</button>
            </div>

            <div class="logs-filter-right">
              <select class="logs-sev-select" id="logsSevSelect" aria-label="告警级别">
                <option value="all">全部级别</option>
                <option value="danger">严重 (Danger)</option>
                <option value="warn">告警 (Warn)</option>
                <option value="info">提示 (Info)</option>
              </select>

              <div class="filter-pills" id="logsModePills">
                <button type="button" class="pill active" data-tab="events">异常事件流</button>
                <button type="button" class="pill" data-tab="audits">操作审计流水</button>
              </div>
            </div>
          </div>

          <div class="logs-filter-row logs-search-row">
            <div class="search-box logs-search-box">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                id="logsSearchInput"
                type="text"
                placeholder="搜索域名、路径、来源 IP、状态码或详情摘要..."
                autocomplete="off"
                spellcheck="false"
              />
              <button type="button" class="logs-search-clear" id="btnLogsSearchClear" title="清空搜索" style="display:none;">×</button>
            </div>
            <div class="logs-result-meta mono muted" id="logsResultMeta">加载中...</div>
          </div>
        </div>

        <div id="logsStreamHost" style="padding:16px;">${skeletonHtml(5)}</div>
      </section>
    </div>
  `;

  segCleanup = bindSegmentedIndicators(containerEl);

  const searchInput = containerEl.querySelector('#logsSearchInput');
  const searchClearBtn = containerEl.querySelector('#btnLogsSearchClear');

  function syncFilterVisuals() {
    containerEl.querySelectorAll('[data-kpi-cat]').forEach((card) => {
      const c = card.getAttribute('data-kpi-cat');
      card.classList.toggle('active', filterState.category === c && filterState.tab === 'events');
    });

    containerEl.querySelectorAll('#logsRetPills .pill').forEach((p) => {
      p.classList.toggle('active', p.getAttribute('data-ret') === filterState.retention);
    });

    containerEl.querySelectorAll('#logsModePills .pill').forEach((p) => {
      p.classList.toggle('active', p.getAttribute('data-tab') === filterState.tab);
    });

    const hasActiveFilter =
      filterState.category !== 'all' ||
      filterState.retention !== 'all' ||
      filterState.severity !== 'all' ||
      Boolean(filterState.search);
    const clearFiltersBtn = containerEl.querySelector('#btnLogsClearFilters');
    if (clearFiltersBtn) {
      clearFiltersBtn.style.display = hasActiveFilter ? '' : 'none';
    }
    if (searchClearBtn) {
      searchClearBtn.style.display = filterState.search ? '' : 'none';
    }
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
              <span class="logs-kv-v mono">${esc(item.host || '—')}</span>
            </div>
            <div class="logs-kv-item">
              <span class="logs-kv-k">请求方法与路径</span>
              <span class="logs-kv-v mono" style="word-break:break-all;">${esc(item.method ? `${item.method} ${item.path || '/'}` : (item.path || '—'))}</span>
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
            ${!isPerm ? `
              <button type="button" class="btn ${item.pinned ? 'btn-tonal' : 'btn-primary'}" id="drawerPinToggleBtn">
                ${item.pinned ? '取消标星永久保留' : '⭐ 标星永久保留'}
              </button>
            ` : `
              <span class="muted" style="font-size:12px;">🛡️ 该事件属于永久安全取证档案，无需手动标星</span>
            `}
            <button type="button" class="btn btn-tonal" id="drawerCopyJsonBtn">复制结构化 JSON</button>
          </div>
        </div>
      `,
      onMount(bodyEl, { close }) {
        bodyEl.querySelector('#drawerCopyJsonBtn')?.addEventListener('click', () => {
          copyText(JSON.stringify(item, null, 2), '已复制事件脱敏 JSON');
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
    if (stdPill) stdPill.textContent = `⏱ ${days}天滚动`;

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
    if (winBadge) {
      winBadge.textContent =
        filterState.hours === 1
          ? '近 1 小时'
          : filterState.hours === 24
            ? '近 24 小时'
            : filterState.hours === 168
              ? '近 7 天'
              : '全部时间';
    }

    // Top 5 Hosts Bars
    const hostsEl = containerEl.querySelector('#logsTopHostsHost');
    if (hostsEl) {
      const topHosts = Array.isArray(s.topHosts) ? s.topHosts : [];
      if (!topHosts.length) {
        hostsEl.innerHTML = `<div class="muted" style="font-size:12.5px;padding:8px 0;">当前时间窗口内暂无异常命中目标</div>`;
      } else {
        const maxCnt = Math.max(1, ...topHosts.map((h) => Number(h.count || 0)));
        hostsEl.innerHTML = topHosts
          .map((h) => {
            const pct = Math.max(8, Math.round((Number(h.count || 0) / maxCnt) * 100));
            const isAttack = Number(h.attackCount || 0) > 0;
            const isSelected = filterState.search.toLowerCase() === String(h.host || '').toLowerCase();
            return `
              <button type="button" class="logs-host-bar-row ${isSelected ? 'selected' : ''}" data-filter-host="${esc(h.host)}">
                <div class="logs-host-bar-meta">
                  <span class="mono truncate logs-host-name">${esc(h.host)}</span>
                  <span class="mono logs-host-count">
                    ${isAttack ? `<span class="text-danger">🛡️ ${Number(h.attackCount || 0)}</span> · ` : ''}${Number(h.count || 0)} 次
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
            const host = btn.getAttribute('data-filter-host') || '';
            const nextVal = filterState.search === host ? '' : host;
            filterState.search = nextVal;
            filterState.tab = 'events';
            if (searchInput) searchInput.value = nextVal;
            syncFilterVisuals();
            fetchLogs(false);
          });
        });
      }
    }

    // Status Code Pills
    const statusEl = containerEl.querySelector('#logsStatusPillsHost');
    if (statusEl) {
      const codes = Array.isArray(s.statusCodes) ? s.statusCodes : [];
      if (!codes.length) {
        statusEl.innerHTML = `<div class="muted" style="font-size:12.5px;padding:8px 0;">当前时间窗口内暂无 HTTP 状态码分布</div>`;
      } else {
        statusEl.innerHTML = codes
          .map((sc) => {
            const codeStr = String(sc.statusCode);
            const tone = statusToneForCode(sc.statusCode);
            const active = filterState.search === codeStr;
            return `
              <button type="button" class="logs-status-pill tone-${tone} ${active ? 'active' : ''}" data-filter-code="${esc(codeStr)}">
                <span class="mono" style="font-weight:700;">${esc(codeStr)}</span>
                <span class="logs-status-pill-cnt mono">${esc(sc.count)}</span>
              </button>
            `;
          })
          .join('');

        statusEl.querySelectorAll('[data-filter-code]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const code = btn.getAttribute('data-filter-code') || '';
            const nextVal = filterState.search === code ? '' : code;
            filterState.search = nextVal;
            filterState.tab = 'events';
            if (searchInput) searchInput.value = nextVal;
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
      const q = filterState.search.trim().toLowerCase();
      const visible = q
        ? audits.filter((a) =>
            `${a.actor} ${a.module} ${a.action} ${a.target} ${a.detail}`.toLowerCase().includes(q)
          )
        : audits;

      if (metaEl) metaEl.textContent = `操作审计 ${visible.length} 条`;

      if (!visible.length) {
        host.innerHTML = emptyStateHtml({
          title: '暂无匹配的操作审计流水',
          desc: '执行管理配置变更或放宽搜索条件后将显示审计记录。',
        });
        return;
      }

      host.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>模块</th>
                <th>动作</th>
                <th>目标</th>
                <th>操作者</th>
                <th>详情</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              ${visible.map((row) => `
                <tr>
                  <td class="mono muted" title="${esc(fmtDate(row.createdAt))}">${esc(fmtRelative(row.createdAt))}</td>
                  <td>${badgeHtml(row.module || 'system', 'neutral')}</td>
                  <td style="font-weight:600;">${esc(row.action || '')}</td>
                  <td class="mono text-accent">${esc(row.target || '—')}</td>
                  <td class="mono">${esc(row.actor || 'system')}</td>
                  <td class="text-secondary" style="max-width:340px;word-break:break-word;">${esc(row.detail || '—')}</td>
                  <td>${badgeHtml(row.status === 'error' ? '失败' : '成功', row.status === 'error' ? 'danger' : 'ok')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const days = Number(data.retentionDays || 7);
    if (metaEl) {
      const totalMatched = Number(data.summary?.filteredTotal ?? items.length);
      metaEl.textContent = `命中 ${totalMatched} 条（展示 ${items.length} 条）`;
    }

    if (!items.length) {
      host.innerHTML = emptyStateHtml({
        title: '当前筛选条件下暂无异常或攻击记录',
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
        ${items.map((item) => {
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
                <div class="mono muted logs-target-path truncate" title="${esc(item.method ? `${item.method} ${item.path || '/'}` : (item.path || ''))}">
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
                ${!isPerm ? `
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
                ` : `
                  <span class="logs-perm-lock" title="攻击事件永久存档">🛡️</span>
                `}
              </div>
            </div>
          `;
        }).join('')}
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
    const params = new URLSearchParams();
    params.set('hours', String(filterState.hours));
    params.set('category', filterState.category);
    params.set('retention', filterState.retention);
    params.set('severity', filterState.severity);
    if (filterState.search.trim()) params.set('search', filterState.search.trim());
    if (filterState.tab === 'audits') params.set('includeAudits', '1');
    if (forceRefresh) params.set('refresh', '1');

    try {
      const data = await apiGet(`/api/logs/unified?${params.toString()}`);
      if (destroyed || seq !== fetchSeq) return;
      latestData = data || latestData;
      renderSummaryAndInsights(latestData);
      renderStream(latestData);
    } catch (err) {
      if (destroyed || seq !== fetchSeq) return;
      const host = containerEl.querySelector('#logsStreamHost');
      if (host) {
        host.innerHTML = emptyStateHtml({ title: '日志拉取失败', desc: err?.message });
      }
    }
  }

  // Bind KPI cards click -> filter category
  containerEl.querySelectorAll('[data-kpi-cat]').forEach((card) => {
    card.addEventListener('click', () => {
      const c = card.getAttribute('data-kpi-cat');
      filterState.tab = 'events';
      filterState.category = filterState.category === c ? 'all' : c;
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Time Window segmented control
  containerEl.querySelectorAll('#logsTimeSeg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      containerEl.querySelectorAll('#logsTimeSeg button').forEach((b) => b.classList.toggle('active', b === btn));
      filterState.hours = Number(btn.getAttribute('data-hours') ?? 24);
      fetchLogs(false);
    });
  });

  // Bind Retention pills
  containerEl.querySelectorAll('#logsRetPills .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      filterState.retention = pill.getAttribute('data-ret') || 'all';
      filterState.tab = 'events';
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Severity select
  containerEl.querySelector('#logsSevSelect')?.addEventListener('change', (e) => {
    filterState.severity = e.target.value || 'all';
    filterState.tab = 'events';
    syncFilterVisuals();
    fetchLogs(false);
  });

  // Bind Mode switch (Events vs Audits)
  containerEl.querySelectorAll('#logsModePills .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      filterState.tab = pill.getAttribute('data-tab') || 'events';
      syncFilterVisuals();
      fetchLogs(false);
    });
  });

  // Bind Clear Filters
  containerEl.querySelector('#btnLogsClearFilters')?.addEventListener('click', () => {
    filterState.category = 'all';
    filterState.retention = 'all';
    filterState.severity = 'all';
    filterState.search = '';
    if (searchInput) searchInput.value = '';
    const sevEl = containerEl.querySelector('#logsSevSelect');
    if (sevEl) sevEl.value = 'all';
    syncFilterVisuals();
    fetchLogs(false);
  });

  // Bind IME-safe Search Box
  const scheduleSearch = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      filterState.search = searchInput ? searchInput.value : '';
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
    syncFilterVisuals();
    fetchLogs(false);
    searchInput?.focus();
  });

  // Bind Top Action Buttons: Prune, Export JSON, Refresh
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
    const payload = {
      exportedAt: new Date().toISOString(),
      service: 'homenet-hub',
      retentionDays: latestData.retentionDays,
      filter: { ...filterState },
      summary: latestData.summary,
      items: latestData.items,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `homenet-security-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`已导出 ${latestData.items?.length || 0} 条脱敏安全日志 JSON`, 'ok');
  });

  containerEl.querySelector('#btnLogsRefresh')?.addEventListener('click', async () => {
    await fetchLogs(true);
    ctx.refreshOverview?.().catch(() => {});
    toast('已同步最新异常与攻击日志', 'info');
  });

  syncFilterVisuals();
  await fetchLogs(false);
  staggerReveal(containerEl);

  return () => {
    destroyed = true;
    clearTimeout(searchDebounce);
    if (typeof segCleanup === 'function') segCleanup();
  };
}
