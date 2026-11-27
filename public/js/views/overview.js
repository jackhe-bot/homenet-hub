/**
 * HomeNet Hub — Overview Control Dashboard (Apple HIG × M3 Expressive Bento)
 * 4 Bento KPI Hero Cards (Pastel Icon Tiles + Ring Gauge / Sparkline) ·
 * Full-Chain Bento Topology · 24h/7d Traffic Area Curve · Health Alerts · Audit Timeline.
 */

import {
  esc,
  fmtBytes,
  fmtLatency,
  fmtRelative,
  badgeHtml,
  emptyStateHtml,
  skeletonCardsHtml,
  ringGaugeSvg,
  sparklineSvg,
  bindSegmentedIndicators,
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

export async function renderView(containerEl, ctx) {
  let range = 'h24';
  let destroyed = false;
  let segCleanup = null;

  containerEl.innerHTML = skeletonCardsHtml(4, 'kpi');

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
    const vpsPct = pct(s.vpsTrafficUsedBytes, s.vpsTrafficQuotaBytes);
    const subPct = pct(s.subUsedBytes, s.subQuotaBytes);
    const meshPct = pct(s.meshOnline, s.meshTotal);
    const proxyPct = pct(s.proxyEnabled, s.proxyTotal);
    const certMin = s.certMinDaysLeft;
    const certTone = certMin !== undefined && certMin !== null && certMin <= 14 ? 'danger' : certMin <= 30 ? 'warn' : 'ok';

    const alerts = Array.isArray(data?.alerts) ? data.alerts : [];
    const audits = Array.isArray(data?.recentAudits) ? data.recentAudits : [];
    const seriesMap = data?.trafficSeries || { h24: [], d7: [] };

    const sparkValues = (seriesMap.h24 || []).slice(-10).map((d) => Number(d.totalBytes ?? d.downloadBytes ?? 0));
    const vpsSparkValues = sparkValues.length >= 2 ? sparkValues : [12, 18, 16, 24, 22, 28, 25];

    containerEl.innerHTML = `
      <!-- 1. 4 Bento KPI Hero Cards -->
      <section class="bento-grid-4">
        <article class="bento-card bento-kpi interactive reveal-item" data-jump="vps-sub">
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

        <article class="bento-card bento-kpi interactive reveal-item" data-jump="vps-sub">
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

        <article class="bento-card bento-kpi interactive reveal-item" data-jump="mesh">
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

        <article class="bento-card bento-kpi interactive reveal-item" data-jump="openlucky">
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
              刷新遥测
            </button>
          </div>
        </div>
        <div id="overviewTopoHost"></div>
      </section>

      <!-- 3. Split Bento Cards: Traffic Area Trend + Unified Health Alerts -->
      <section class="split-grid ratio-60-40">
        <div class="split-pane reveal-item">
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">代理集群流量趋势</div>
              <div class="section-sub">实线为下行流量面积曲线，虚线为上行流量；移动光标查看精准刻度。</div>
            </div>
            <div class="seg-control" id="trafficRangeSeg">
              <button type="button" data-range="h24" class="${range === 'h24' ? 'active' : ''}">24 小时</button>
              <button type="button" data-range="d7" class="${range === 'd7' ? 'active' : ''}">近 7 天</button>
            </div>
          </div>
          <div id="overviewChartHost"></div>
        </div>

        <div class="split-pane reveal-item">
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">统一健康告警</div>
              <div class="section-sub">自动巡检节点配额、证书到期、熔断订阅与待审批组网路由。</div>
            </div>
            ${badgeHtml(alerts.length ? `${alerts.length} 项待关注` : '全网健康', alerts.length ? 'warn' : 'ok')}
          </div>
          <div class="alert-list">
            ${alerts.length
              ? alerts.map((a) => `
                  <div class="alert-row">
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        ${badgeHtml(severityLabel(a.severity), severityTone(a.severity))}
                        <span class="alert-title">${esc(a.title)}</span>
                      </div>
                      <div class="alert-detail">${esc(a.detail)}</div>
                    </div>
                    ${a.actionView ? `<button class="btn btn-tonal btn-sm" type="button" data-alert-view="${esc(a.actionView)}">处理 →</button>` : ''}
                  </div>
                `).join('')
              : emptyStateHtml({
                  title: '当前无异常告警',
                  desc: '所有代理节点、订阅配额、TLS 证书及 Mesh 路由均处于健康状态。',
                })}
          </div>
        </div>
      </section>

      <!-- 4. Recent Operation Audit Timeline Bento Card -->
      <section class="bento-card reveal-item">
        <div class="section-head">
          <div class="section-head-left">
            <div class="section-title">近期操作审计时间线</div>
            <div class="section-sub">记录配置变更、订阅分发、路由审批与自动备份快照等关键动作。</div>
          </div>
          <button class="btn btn-tonal btn-sm" id="btnJumpAllAudits" type="button">完整审计日志 →</button>
        </div>
        <div class="audit-list">
          ${audits.length
            ? audits.slice(0, 8).map((row) => `
                <div class="audit-row">
                  <span class="mono muted">${esc(fmtRelative(row.createdAt))}</span>
                  <div style="min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    ${badgeHtml(row.module || 'system', 'neutral')}
                    <span style="font-weight:600;color:var(--text-primary);">${esc(row.action || '')}</span>
                    ${row.target ? `<span class="mono text-accent">${esc(row.target)}</span>` : ''}
                    ${row.detail ? `<span class="text-secondary truncate" style="max-width:420px;">${esc(row.detail)}</span>` : ''}
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="mono muted" style="font-size:11.5px;">${esc(row.actor || 'system')}</span>
                    ${badgeHtml(row.status === 'error' ? '失败' : '成功', row.status === 'error' ? 'danger' : 'ok')}
                  </div>
                </div>
              `).join('')
            : emptyStateHtml({ title: '暂无审计记录', desc: '产生配置写入或管理操作后将自动在此归档。' })}
        </div>
      </section>
    `;

    renderArchitectureTopology(containerEl.querySelector('#overviewTopoHost'), data?.topology || {}, {
      onNavigate: (view) => ctx.navigate(view),
    });

    const chartHost = containerEl.querySelector('#overviewChartHost');
    renderAreaChart(chartHost, seriesMap[range] || []);

    if (segCleanup) segCleanup();
    segCleanup = bindSegmentedIndicators(containerEl);

    containerEl.querySelectorAll('[data-jump]').forEach((el) => {
      el.addEventListener('click', () => ctx.navigate(el.getAttribute('data-jump')));
    });

    containerEl.querySelectorAll('[data-alert-view]').forEach((btn) => {
      btn.addEventListener('click', () => ctx.navigate(btn.getAttribute('data-alert-view')));
    });

    containerEl.querySelector('#btnJumpAllAudits')?.addEventListener('click', () => ctx.navigate('settings'));
    containerEl.querySelector('#btnOverviewRefresh')?.addEventListener('click', () => loadAndRender(true));

    containerEl.querySelectorAll('#trafficRangeSeg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        range = btn.getAttribute('data-range') || 'h24';
        containerEl.querySelectorAll('#trafficRangeSeg button').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderAreaChart(chartHost, seriesMap[range] || []);
      });
    });

    animateCountUps(containerEl);
    staggerReveal(containerEl);
  }

  await loadAndRender(false);

  return () => {
    destroyed = true;
    if (segCleanup) segCleanup();
  };
}
