import { auditTimelineRow, showAuditDetail } from '../audit-format.js';
import { paginateElements } from '../pagination.js';
/**
 * HomeNet Hub — Overview Control Dashboard (Apple iOS Concentric Rounded Glass)
 * 4 Bento KPI Hero Cards · Secondary PVE & Security Glass Strip ·
 * Dual-Plane Interactive Topology · 24h/7d Traffic Area Curve ·
 * Paginated Health Alerts · Paginated Audit Timeline.
 */

import {
  esc,
  fmtBytes,
  fmtLatency,
  badgeHtml,
  emptyStateHtml,
  skeletonCardsHtml,
  ringGaugeSvg,
  sparklineSvg,
  bindRichTooltips,
  hideRichTooltip,
  toast,
} from '../components.js';
import { renderArchitectureTopology, renderAreaChart, animateCountUps, staggerReveal } from '../effects.js';
import { refreshOverview } from '../state.js';

function pct(used, quota) {
  const q = Number(quota || 0);
  if (q <= 0) return 0;
  return Math.min(100, Math.round((Number(used || 0) / q) * 100));
}

function gaugeTone(p) {
  if (p >= 90) return 'danger';
  if (p >= 75) return 'warn';
  return 'accent';
}

function severityTone(sev) {
  if (sev === 'danger' || sev === 'error') return 'danger';
  if (sev === 'warn' || sev === 'warning') return 'warn';
  return 'accent';
}

function severityLabel(sev) {
  if (sev === 'danger' || sev === 'error') return '紧急';
  if (sev === 'warn' || sev === 'warning') return '告警';
  return '提示';
}

function resolveAlertTargetView(alert) {
  const explicit = String(alert?.actionView || '').trim();
  if (explicit) return explicit;
  const mod = String(alert?.module || '').trim().toLowerCase();
  if (mod === 'pve') return 'pve';
  if (mod === 'mesh' || mod === 'headscale') return 'mesh';
  if (mod === 'openlucky' || mod === 'proxy' || mod === 'cert') return 'openlucky';
  if (mod === 'vps' || mod === 'sub' || mod === 'vps-sub') return 'vps-sub';
  if (mod === 'logs' || mod === 'security' || mod === 'waf') return 'logs';
  return 'logs';
}

function alertTargetLabel(view) {
  const map = {
    pve: '前往 PVE →',
    mesh: '前往组网 →',
    openlucky: '前往反代 →',
    'vps-sub': '前往节点 →',
    logs: '查看日志 →',
    settings: '前往设置 →',
  };
  return map[view] || '处理 →';
}

export async function renderView(containerEl, ctx) {
  let range = 'h24';
  let destroyed = false;
  const pageMemory = {};

  containerEl.innerHTML = skeletonCardsHtml(4, 'kpi');

  function safeNavigate(view) {
    if (!view || typeof ctx?.navigate !== 'function') return;
    hideRichTooltip();
    ctx.navigate(view);
  }

  async function loadAndRender(showToast = false) {
    let data;
    try {
      data = await refreshOverview();
    } catch (err) {
      if (destroyed) return;
      containerEl.innerHTML = `
        <div class="bento-card">
          ${emptyStateHtml({
            title: '总览数据加载失败',
            desc: err?.message || '请稍后重试或检查后端连接',
            actionHtml: `<button class="btn btn-primary" id="btnOverviewRetry" type="button">重新加载</button>`,
          })}
        </div>
      `;
      containerEl.querySelector('#btnOverviewRetry')?.addEventListener('click', () => loadAndRender(false));
      return;
    }

    if (destroyed) return;
    if (showToast) toast('全网遥测与拓扑已刷新', 'ok');

    const s = data?.summary || {};
    const pve = data?.pveSummary || null;
    const vpsPct = pct(s.vpsTrafficUsedBytes, s.vpsTrafficQuotaBytes);
    const subPct = pct(s.subUsedBytes, s.subQuotaBytes);
    const meshPct = pct(s.meshOnline, s.meshTotal);
    const proxyPct = pct(s.proxyEnabled, s.proxyTotal);
    const certMin = s.certMinDaysLeft;
    const certTone = certMin !== undefined && certMin !== null && certMin <= 14 ? 'danger' : certMin <= 30 ? 'warn' : 'ok';

    const pveRunning = Number(pve?.vmsRunning || 0) + Number(pve?.lxcRunning || 0);
    const pveTotal = Number(pve?.vmsTotal || 0) + Number(pve?.lxcTotal || 0);
    const pveCpu = Math.round(Number(pve?.cpuPct || 0));
    const pveMem = Math.round(Number(pve?.memPct || 0));
    const pveOfflineSt = Number(pve?.storageOffline || 0);
    const pveTone = pve?.status === 'error' || pveOfflineSt > 0 || pveMem >= 90 ? 'danger' : pveMem >= 75 ? 'warn' : 'ok';

    const anomaly24h = Number(s.anomalyHits24h || 0);
    const attack24h = Number(s.attackHits24h || 0);
    const proxyErr24h = Number(s.proxyErrors24h || 0);
    const permAttackTotal = Number(s.permanentAttackTotal || 0);
    const secTone = attack24h > 0 ? 'danger' : anomaly24h > 0 || proxyErr24h > 0 ? 'warn' : 'ok';

    const alerts = Array.isArray(data?.alerts) ? data.alerts : [];
    const audits = Array.isArray(data?.recentAudits) ? data.recentAudits : [];
    const seriesMap = data?.trafficSeries || { h24: [], d7: [] };

    const sparkValues = (seriesMap.h24 || []).slice(-10).map((d) => Number(d.totalBytes ?? d.downloadBytes ?? 0));
    const vpsSparkValues = sparkValues.length >= 2 ? sparkValues : [12, 18, 16, 24, 22, 28, 25];

    containerEl.innerHTML = `
      <!-- 1. 4 Bento KPI Hero Cards -->
      <section class="bento-grid-4">
        <article
          class="bento-card bento-kpi interactive reveal-item"
          role="button"
          tabindex="0"
          data-jump="vps-sub"
          data-rich-tip-title="VPS 代理节点"
          data-rich-tip="点击进入「订阅与规则」，查看各 VPS 节点延迟、实时配额与探针健康度。"
        >
          <div class="bento-kpi-top">
            <span class="icon-tile tone-blue" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
            </span>
            ${badgeHtml(`均延 ${fmtLatency(s.vpsAvgLatencyMs)}`, 'accent')}
          </div>
          <div class="bento-kpi-mid">
            <div style="min-width:0;">
              <div class="muted" style="font-size:12px;font-weight:500;">VPS 代理节点</div>
              <div class="kpi-value" style="margin-top:4px;">
                <span data-countup="${Number(s.vpsOnline || 0)}">0</span>
                <span class="kpi-unit">/ ${Number(s.vpsTotal || 0)} 在线</span>
              </div>
            </div>
            ${sparklineSvg(vpsSparkValues, { width: 78, height: 34, tone: 'accent' })}
          </div>
          <div class="bento-kpi-foot">
            <span class="mono truncate">${esc(fmtBytes(s.vpsTrafficUsedBytes))} / ${esc(fmtBytes(s.vpsTrafficQuotaBytes))}</span>
            <span class="mono" style="font-weight:600;color:var(--text-primary);">${vpsPct}%</span>
          </div>
        </article>

        <article
          class="bento-card bento-kpi interactive reveal-item"
          role="button"
          tabindex="0"
          data-jump="vps-sub"
          data-rich-tip-title="Clash 订阅分发"
          data-rich-tip="点击管理用户订阅链接、月度流量限额与自动熔断策略。"
        >
          <div class="bento-kpi-top">
            <span class="icon-tile tone-teal" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            </span>
            ${Number(s.subExhausted || 0) > 0
              ? badgeHtml(`${s.subExhausted} 已熔断`, 'danger')
              : badgeHtml('配额健康', 'ok')}
          </div>
          <div class="bento-kpi-mid">
            <div style="min-width:0;">
              <div class="muted" style="font-size:12px;font-weight:500;">Clash 订阅分发</div>
              <div class="kpi-value" style="margin-top:4px;">
                <span data-countup="${Number(s.subActive || 0)}">0</span>
                <span class="kpi-unit">/ ${Number(s.subTotal || 0)} 活跃</span>
              </div>
            </div>
            ${ringGaugeSvg(subPct, { size: 54, stroke: 5.5, tone: gaugeTone(subPct) })}
          </div>
          <div class="bento-kpi-foot">
            <span class="mono truncate">${esc(fmtBytes(s.subUsedBytes))} / ${esc(fmtBytes(s.subQuotaBytes))}</span>
            <span class="mono" style="font-weight:600;color:var(--text-primary);">已用</span>
          </div>
        </article>

        <article
          class="bento-card bento-kpi interactive reveal-item"
          role="button"
          tabindex="0"
          data-jump="mesh"
          data-rich-tip-title="Headscale 私有组网"
          data-rich-tip="点击查看 Tailnet 节点在线状态、审批待启用路由与 Split DNS 配置。"
        >
          <div class="bento-kpi-top">
            <span class="icon-tile tone-ok" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10.8 7.2L6.2 15.8M13.2 7.2l4.6 8.6M7.5 18h9"/></svg>
            </span>
            ${Number(s.meshPendingRoutes || 0) > 0
              ? badgeHtml(`${s.meshPendingRoutes} 待批路由`, 'warn')
              : badgeHtml(`${Number(s.meshApprovedRoutes || 0)} 已批路由`, 'ok')}
          </div>
          <div class="bento-kpi-mid">
            <div style="min-width:0;">
              <div class="muted" style="font-size:12px;font-weight:500;">Headscale 私有组网</div>
              <div class="kpi-value" style="margin-top:4px;">
                <span data-countup="${Number(s.meshOnline || 0)}">0</span>
                <span class="kpi-unit">/ ${Number(s.meshTotal || 0)} 在线</span>
              </div>
            </div>
            ${ringGaugeSvg(meshPct, { size: 54, stroke: 5.5, tone: 'ok' })}
          </div>
          <div class="bento-kpi-foot">
            <span>WireGuard Tailnet 通道</span>
            <span class="mono" style="font-weight:600;color:var(--ok-text);">ONLINE</span>
          </div>
        </article>

        <article
          class="bento-card bento-kpi interactive reveal-item"
          role="button"
          tabindex="0"
          data-jump="openlucky"
          data-rich-tip-title="OpenLucky 反代网关"
          data-rich-tip="点击管理公网/内网配对反代规则、WAF 防护开关与 TLS 证书续签。"
        >
          <div class="bento-kpi-top">
            <span class="icon-tile tone-indigo" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
            </span>
            ${certMin !== undefined && certMin !== null
              ? badgeHtml(`证书余 ${certMin} 天`, certTone)
              : badgeHtml(`${Number(s.certTotal || 0)} 张证书`, 'indigo')}
          </div>
          <div class="bento-kpi-mid">
            <div style="min-width:0;">
              <div class="muted" style="font-size:12px;font-weight:500;">OpenLucky 反代网关</div>
              <div class="kpi-value" style="margin-top:4px;">
                <span data-countup="${Number(s.proxyEnabled || 0)}">0</span>
                <span class="kpi-unit">/ ${Number(s.proxyTotal || 0)} 启用</span>
              </div>
            </div>
            ${ringGaugeSvg(proxyPct, { size: 54, stroke: 5.5, tone: 'indigo' })}
          </div>
          <div class="bento-kpi-foot">
            <span>覆盖 ${Number(s.proxyDomains || 0)} 域名 · ${Number(s.certTotal || 0)} 证书</span>
            <span class="mono" style="font-weight:600;color:var(--indigo-text);">TLS</span>
          </div>
        </article>
      </section>

      <!-- 1.5 Secondary iOS Glass Metric Strip: PVE Compute + 24h Security/Anomalies -->
      <section class="split-grid reveal-item" style="gap:14px;">
        <article
          class="bento-card interactive"
          role="button"
          tabindex="0"
          data-jump="pve"
          style="padding:14px 18px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;cursor:pointer;"
          data-rich-tip-title="Proxmox VE 虚拟化宿主机"
          data-rich-tip="点击进入「虚拟机 PVE」，管理实例电源、存储池、定时备份与原生 VNC/Shell 控制台。"
        >
          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
            <span class="icon-tile sm tone-${pveTone === 'danger' ? 'danger' : pveTone === 'warn' ? 'warn' : 'blue'}" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2.5"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
            </span>
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:13.5px;font-weight:700;color:var(--text-primary);">PVE 虚拟化集群</span>
                ${
                  pve
                    ? badgeHtml(
                        pve.status === 'error'
                          ? '连接异常'
                          : pveOfflineSt > 0
                            ? `${pveOfflineSt} 存储离线`
                            : `${pveRunning}/${pveTotal} 运行中`,
                        pveTone
                      )
                    : badgeHtml('未接入', 'neutral')
                }
              </div>
              <div class="muted mono" style="font-size:11.5px;margin-top:3px;">
                ${
                  pve
                    ? `CPU ${pveCpu}% · 内存 ${pveMem}% · 存储 ${Math.max(0, Number(pve.storageTotal || 0) - pveOfflineSt)}/${Number(pve.storageTotal || 0)} 在线`
                    : '前往配置 Proxmox VE API Token 接管宿主机与实例'
                }
              </div>
            </div>
          </div>
          <span class="text-accent" style="font-size:12px;font-weight:650;flex-shrink:0;">管理 PVE →</span>
        </article>

        <article
          class="bento-card interactive"
          role="button"
          tabindex="0"
          data-jump="logs"
          style="padding:14px 18px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;cursor:pointer;"
          data-rich-tip-title="24h 安全与异常日志"
          data-rich-tip="点击进入「异常与日志」，排查 WAF 攻击拦截、反代 4xx/5xx 异常与审计流水。"
        >
          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
            <span class="icon-tile sm tone-${secTone === 'danger' ? 'danger' : secTone === 'warn' ? 'warn' : 'ok'}" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M7.5 12h2.2l1.3-2.6 2 5.2 1.3-2.6h2.2"/></svg>
            </span>
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:13.5px;font-weight:700;color:var(--text-primary);">24h 安全与异常监测</span>
                ${badgeHtml(
                  attack24h > 0 ? `${attack24h} 次攻击拦截` : anomaly24h > 0 ? `${anomaly24h} 项异常` : '运行平稳',
                  secTone
                )}
              </div>
              <div class="muted mono" style="font-size:11.5px;margin-top:3px;">
                反代异常 ${proxyErr24h} · 认证异常 ${Number(s.infraAuthErrors24h || 0)} · 永久攻击存档 ${permAttackTotal}
              </div>
            </div>
          </div>
          <span class="text-accent" style="font-size:12px;font-weight:650;flex-shrink:0;">异常日志 →</span>
        </article>
      </section>

      <!-- 2. Full-Chain Bento Architecture Topology Card -->
      <section class="bento-card reveal-item">
        <div class="section-head">
          <div class="section-head-left">
            <div class="section-title">
              <span class="pulse-dot ok ping"></span>
              <span>全链路网络架构拓扑</span>
            </div>
            <div class="section-sub">实时串联公网终端、OpenLucky 边缘反代、VPS 代理节点集群与 Headscale 私有组网；悬停查看明细，点击进入对应模块。</div>
          </div>
          <div class="section-actions">
            <button class="btn btn-tonal btn-sm" id="btnOverviewRefresh" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              <span>刷新遥测</span>
            </button>
          </div>
        </div>
        <div id="overviewTopoHost"></div>
      </section>

      <!-- 3. Split Bento Cards: Traffic Area Trend + Unified Health Alerts -->
      <section class="split-grid ratio-60-40">
        <div class="bento-card reveal-item" style="padding:18px 20px;">
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">代理集群流量趋势</div>
              <div class="section-sub">实线为下行流量面积曲线，虚线为上行流量；移动光标查看精准刻度。</div>
            </div>
            <div class="ios-segmented" id="trafficRangeSeg" role="tablist" aria-label="流量时间窗口">
              <button type="button" class="ios-seg-btn ${range === 'h24' ? 'active' : ''}" data-range="h24" aria-selected="${range === 'h24'}">24 小时</button>
              <button type="button" class="ios-seg-btn ${range === 'd7' ? 'active' : ''}" data-range="d7" aria-selected="${range === 'd7'}">近 7 天</button>
            </div>
          </div>
          <div id="overviewChartHost"></div>
        </div>

        <div class="bento-card reveal-item" id="overviewAlertsCard" style="padding:0;overflow:hidden;display:flex;flex-direction:column;">
          <div style="padding:18px 20px 14px;display:flex;flex-direction:column;flex:1;">
            <div class="section-head">
              <div class="section-head-left">
                <div class="section-title">统一健康告警</div>
                <div class="section-sub">自动巡检节点配额、证书到期、熔断订阅、PVE 状态与待审批组网路由。</div>
              </div>
              ${badgeHtml(alerts.length ? `${alerts.length} 项待关注` : '全网健康', alerts.length ? 'warn' : 'ok')}
            </div>
            <div class="alert-list" id="overviewAlertsList" style="flex:1;">
              ${alerts.length
                ? alerts.map((a, idx) => {
                    const targetView = resolveAlertTargetView(a);
                    const rowId = String(a.id || `alert-${idx}`);
                    return `
                      <div
                        class="alert-row"
                        data-row-id="${esc(rowId)}"
                        data-alert-jump="${esc(targetView)}"
                        role="button"
                        tabindex="0"
                        style="cursor:pointer;"
                      >
                        <div style="min-width:0;flex:1;">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            ${badgeHtml(severityLabel(a.severity), severityTone(a.severity))}
                            <span class="alert-title">${esc(a.title)}</span>
                          </div>
                          <div class="alert-detail">${esc(a.detail)}</div>
                        </div>
                        <button class="btn btn-tonal btn-sm" type="button" data-alert-view="${esc(targetView)}" style="flex-shrink:0;">
                          ${esc(alertTargetLabel(targetView))}
                        </button>
                      </div>
                    `;
                  }).join('')
                : emptyStateHtml({
                    title: '当前无异常告警',
                    desc: '所有代理节点、订阅配额、TLS 证书、PVE 存储及 Mesh 路由均处于健康状态。',
                  })}
            </div>
          </div>
        </div>
      </section>

      <!-- 4. Recent Operation Audit Timeline Bento Card -->
      <section class="bento-card reveal-item" id="overviewAuditsCard" style="padding:0;overflow:hidden;">
        <div style="padding:18px 20px ${audits.length ? '12px' : '18px'};">
          <div class="section-head" style="padding-bottom:6px;">
            <div class="section-head-left">
              <div class="section-title">
                <span>近期操作审计时间线</span>
                ${badgeHtml(`${audits.length} 条记录`, 'neutral')}
              </div>
              <div class="section-sub">记录配置变更、订阅分发、路由审批与自动备份快照等关键动作。</div>
            </div>
            <div class="section-actions">
              <button class="btn btn-tonal btn-sm" id="btnJumpLogs" type="button">异常与日志 →</button>
              <button class="btn btn-tonal btn-sm" id="btnJumpAllAudits" type="button">完整审计日志 →</button>
            </div>
          </div>
          <div class="audit-list" id="overviewAuditList">
            ${audits.length
              ? audits
                  .map((row, index) => {
                    const rowHtml = auditTimelineRow(row, index);
                    const stableId = esc(String(row.id ?? `${row.createdAt || ''}-${index}`));
                    return rowHtml.replace('<div class="audit-row ', `<div data-row-id="${stableId}" class="audit-row `);
                  })
                  .join('')
              : emptyStateHtml({ title: '暂无审计记录', desc: '产生配置写入或管理操作后将自动在此归档。' })}
          </div>
        </div>
      </section>
    `;

    renderArchitectureTopology(containerEl.querySelector('#overviewTopoHost'), data?.topology || {}, {
      onNavigate: (view) => safeNavigate(view),
    });

    const chartHost = containerEl.querySelector('#overviewChartHost');
    renderAreaChart(chartHost, seriesMap[range] || []);

    // Paginate alerts & audits using the upgraded iOS pill paginator
    const alertsCard = containerEl.querySelector('#overviewAlertsCard');
    if (alertsCard && alerts.length > 0) {
      paginateElements(alertsCard, '.alert-row', 'overview-alerts', pageMemory, '健康告警分页');
    }
    const auditsCard = containerEl.querySelector('#overviewAuditsCard');
    if (auditsCard && audits.length > 0) {
      paginateElements(auditsCard, '.overview-audit-row', 'overview-audits', pageMemory, '操作审计分页');
    }

    // Bind clickable KPI cards & metric strip (mouse + keyboard)
    containerEl.querySelectorAll('[data-jump]').forEach((el) => {
      const target = el.getAttribute('data-jump');
      el.addEventListener('click', () => safeNavigate(target));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          safeNavigate(target);
        }
      });
    });

    // Bind clickable alert rows & explicit action buttons
    containerEl.querySelectorAll('[data-alert-jump]').forEach((row) => {
      const target = row.getAttribute('data-alert-jump');
      row.addEventListener('click', (e) => {
        if (e.target?.closest?.('[data-alert-view]')) return;
        safeNavigate(target);
      });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          safeNavigate(target);
        }
      });
    });

    containerEl.querySelectorAll('[data-alert-view]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        safeNavigate(btn.getAttribute('data-alert-view'));
      });
    });

    containerEl.querySelectorAll('[data-audit-detail]').forEach((b) => {
      b.addEventListener('click', () => {
        const row = audits[Number(b.dataset.auditDetail)];
        if (row) showAuditDetail(row);
      });
    });

    containerEl.querySelector('#btnJumpLogs')?.addEventListener('click', () => safeNavigate('logs'));
    containerEl.querySelector('#btnJumpAllAudits')?.addEventListener('click', () => ctx.navigate('logs', { tab: 'audits' }));
    containerEl.querySelector('#btnOverviewRefresh')?.addEventListener('click', () => loadAndRender(true));

    containerEl.querySelectorAll('#trafficRangeSeg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        range = btn.getAttribute('data-range') || 'h24';
        containerEl.querySelectorAll('#trafficRangeSeg button').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        renderAreaChart(chartHost, seriesMap[range] || []);
      });
    });

    bindRichTooltips(containerEl);
    animateCountUps(containerEl);
    staggerReveal(containerEl);
  }

  await loadAndRender(false);

  return () => {
    destroyed = true;
    hideRichTooltip();
  };
}
