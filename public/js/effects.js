/**
 * HomeNet Hub — Adaptive Dual-Theme SVG Charts, Topologies & Physics Micro-Animations
 * Reads live CSS custom properties from :root / [data-theme] — zero hardcoded dark colors.
 */

import { esc, fmtBytes, fmtLatency } from './components.js';

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  const isDark = document.documentElement.dataset.theme === 'dark';
  return {
    isDark,
    accent: v('--accent', isDark ? '#0A84FF' : '#007AFF'),
    indigo: v('--indigo', isDark ? '#5E5CE6' : '#5856D6'),
    ok: v('--ok', isDark ? '#30D158' : '#34C759'),
    teal: v('--teal', isDark ? '#38BDF8' : '#0EA5E9'),
    warn: v('--warn', isDark ? '#FF9F0A' : '#FF9500'),
    danger: v('--danger', isDark ? '#FF453A' : '#FF3B30'),
    textPrimary: v('--text-primary', isDark ? '#F5F7FA' : '#0F172A'),
    textSecondary: v('--text-secondary', isDark ? '#A1A9BA' : '#475569'),
    textMuted: v('--text-muted', isDark ? '#768096' : '#64748B'),
    bgCard: v('--bg-card', isDark ? '#181A20' : '#FFFFFF'),
    bgTonal: v('--bg-tonal', isDark ? '#21242D' : '#F1F4F9'),
    border: v('--border', isDark ? 'rgba(255,255,255,0.085)' : 'rgba(15,23,42,0.08)'),
    borderStrong: v('--border-strong', isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.15)'),
    chartGrid: v('--chart-grid', isDark ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.075)'),
    chartAxis: v('--chart-axis', isDark ? '#768096' : '#64748B'),
    chartLineUp: v('--chart-line-up', isDark ? '#8C96AA' : '#8B9BB4'),
    chartDotFill: v('--chart-dot-fill', isDark ? '#181A20' : '#FFFFFF'),
    topoGrid: v('--topo-grid', isDark ? 'rgba(255,255,255,0.028)' : 'rgba(15,23,42,0.035)'),
    topoNodeBg: v('--topo-node-bg', isDark ? '#1F222B' : '#FFFFFF'),
    topoNodeSubBg: v('--topo-node-sub-bg', isDark ? '#15171E' : '#F4F6FA'),
    topoPipe: v('--topo-pipe', isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'),
    topoShadow: v('--topo-shadow-color', isDark ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.08)'),
  };
}

// Track auto theme-redraw hooks per container to avoid listener leaks
const themeRedrawRegistry = new WeakMap();

function registerThemeRedraw(containerEl, redrawFn) {
  const prev = themeRedrawRegistry.get(containerEl);
  if (prev) {
    window.removeEventListener('homenet:theme-change', prev);
  }
  const handler = () => {
    if (!document.body.contains(containerEl)) {
      window.removeEventListener('homenet:theme-change', handler);
      themeRedrawRegistry.delete(containerEl);
      return;
    }
    redrawFn();
  };
  themeRedrawRegistry.set(containerEl, handler);
  window.addEventListener('homenet:theme-change', handler);
}

/* ============================================================================
 * 1. Backward-Compatible Canvas Export (Replaced by pure CSS .login-aurora)
 * ============================================================================ */
export function mountCyberCanvas(canvasEl) {
  if (canvasEl && canvasEl.getContext) {
    const ctx = canvasEl.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvasEl.width || 0, canvasEl.height || 0);
  }
  return () => {};
}

/* ============================================================================
 * 2. Smooth Bezier SVG Area Chart (Apple Weather × Google Analytics Style)
 * ============================================================================ */
function buildSmoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function renderAreaChart(containerEl, series = [], opts = {}) {
  if (!containerEl) return;

  const paint = (animateLine) => {
    const data = Array.isArray(series) ? series : [];
    if (!data.length) {
      containerEl.innerHTML = `<div class="empty-state" style="padding:52px 16px;"><div class="empty-state-desc">暂无流量时序数据</div></div>`;
      return;
    }

    const p = readThemePalette();
    const W = 760;
    const H = 224;
    const pad = { top: 18, right: 16, bottom: 28, left: 56 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const totals = data.map((d) => Number(d.totalBytes ?? ((d.downloadBytes || 0) + (d.uploadBytes || 0))));
    const downs = data.map((d) => Number(d.downloadBytes ?? d.totalBytes ?? 0));
    const ups = data.map((d) => Number(d.uploadBytes ?? 0));
    const maxVal = Math.max(1024 * 1024, ...totals, ...downs, ...ups) * 1.15;

    const xAt = (i) => pad.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
    const yAt = (val) => pad.top + plotH - (Math.max(0, val) / maxVal) * plotH;

    const downPts = data.map((_, i) => ({ x: xAt(i), y: yAt(downs[i]) }));
    const upPts = data.map((_, i) => ({ x: xAt(i), y: yAt(ups[i]) }));

    const downLine = buildSmoothPath(downPts);
    const upLine = buildSmoothPath(upPts);
    const baselineY = (pad.top + plotH).toFixed(1);
    const areaPath = `${downLine} L ${downPts[downPts.length - 1].x.toFixed(1)} ${baselineY} L ${downPts[0].x.toFixed(1)} ${baselineY} Z`;

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((r) => {
      const y = pad.top + plotH * (1 - r);
      const val = maxVal * r;
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="${p.chartGrid}" stroke-dasharray="${r === 0 ? 'none' : '3 5'}"/>
        <text x="${pad.left - 10}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${p.chartAxis}" font-size="10.5" font-family="var(--font-mono)">${esc(r === 0 ? '0' : fmtBytes(val))}</text>
      `;
    }).join('');

    const labelStep = Math.max(1, Math.ceil(data.length / 7));
    const xLabels = data.map((d, i) => {
      if (i % labelStep !== 0 && i !== data.length - 1) return '';
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="${p.chartAxis}" font-size="10.5" font-family="var(--font-mono)">${esc(d.label || '')}</text>`;
    }).join('');

    const uid = `areaGrad_${Math.random().toString(36).slice(2, 8)}`;

    containerEl.innerHTML = `
      <div class="chart-stage">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <defs>
            <linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${p.accent}" stop-opacity="${p.isDark ? '0.32' : '0.24'}"/>
              <stop offset="68%" stop-color="${p.teal}" stop-opacity="${p.isDark ? '0.08' : '0.06'}"/>
              <stop offset="100%" stop-color="${p.accent}" stop-opacity="0"/>
            </linearGradient>
          </defs>
          ${gridLines}
          ${xLabels}
          <path d="${areaPath}" fill="url(#${uid})" class="chart-area-fill"/>
          <path d="${upLine}" fill="none" stroke="${p.chartLineUp}" stroke-width="1.5" stroke-dasharray="4 4" stroke-linecap="round"/>
          <path id="${uid}_downPath" d="${downLine}" fill="none" stroke="${p.accent}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
          <line id="${uid}_cross" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="${p.accent}" stroke-opacity="0.45" stroke-width="1.2" stroke-dasharray="3 3" opacity="0"/>
          <circle id="${uid}_dotDown" cx="0" cy="0" r="4.6" fill="${p.chartDotFill}" stroke="${p.accent}" stroke-width="2.4" opacity="0"/>
          <circle id="${uid}_dotUp" cx="0" cy="0" r="3.4" fill="${p.chartDotFill}" stroke="${p.chartLineUp}" stroke-width="1.8" opacity="0"/>
          <rect id="${uid}_hit" x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>
        </svg>
        <div class="chart-tooltip" id="${uid}_tip"></div>
      </div>
    `;

    // Initial SVG stroke-dashoffset reveal animation
    const downPathEl = containerEl.querySelector(`#${uid}_downPath`);
    if (animateLine && downPathEl && typeof downPathEl.getTotalLength === 'function' && !prefersReducedMotion()) {
      try {
        const len = downPathEl.getTotalLength();
        downPathEl.style.strokeDasharray = `${len}`;
        downPathEl.style.strokeDashoffset = `${len}`;
        requestAnimationFrame(() => {
          downPathEl.style.transition = 'stroke-dashoffset 680ms cubic-bezier(0.32, 0.72, 0, 1)';
          downPathEl.style.strokeDashoffset = '0';
        });
      } catch {
        // ignore if element hidden
      }
    }

    const svg = containerEl.querySelector('svg');
    const hit = containerEl.querySelector(`#${uid}_hit`);
    const cross = containerEl.querySelector(`#${uid}_cross`);
    const dotDown = containerEl.querySelector(`#${uid}_dotDown`);
    const dotUp = containerEl.querySelector(`#${uid}_dotUp`);
    const tip = containerEl.querySelector(`#${uid}_tip`);

    const showIdx = (idx) => {
      const item = data[idx];
      if (!item) return;
      const pD = downPts[idx];
      const pU = upPts[idx];
      cross.setAttribute('x1', pD.x);
      cross.setAttribute('x2', pD.x);
      cross.setAttribute('opacity', '1');
      dotDown.setAttribute('cx', pD.x);
      dotDown.setAttribute('cy', pD.y);
      dotDown.setAttribute('opacity', '1');
      dotUp.setAttribute('cx', pU.x);
      dotUp.setAttribute('cy', pU.y);
      dotUp.setAttribute('opacity', '1');

      tip.innerHTML = `
        <div class="mono" style="font-size:11px;color:var(--text-muted);padding-bottom:6px;margin-bottom:6px;border-bottom:1px solid var(--border);">${esc(item.label || '')}</div>
        <div style="display:flex;justify-content:space-between;gap:14px;font-size:12px;">
          <span style="color:var(--text-secondary);">下行流量</span>
          <span class="mono" style="color:var(--accent);font-weight:600;">${esc(fmtBytes(downs[idx]))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;gap:14px;font-size:12px;margin-top:3px;">
          <span style="color:var(--text-secondary);">上行流量</span>
          <span class="mono">${esc(fmtBytes(ups[idx]))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;gap:14px;font-size:12px;margin-top:5px;padding-top:5px;border-top:1px solid var(--border);">
          <span style="color:var(--text-muted);">合计</span>
          <span class="mono" style="font-weight:600;">${esc(fmtBytes(totals[idx]))}</span>
        </div>
      `;

      const rect = containerEl.getBoundingClientRect();
      const px = (pD.x / W) * rect.width;
      const left = px > rect.width * 0.62 ? Math.max(8, px - 190) : Math.min(rect.width - 190, px + 14);
      tip.style.left = `${left}px`;
      tip.style.top = '12px';
      tip.classList.add('visible');
    };

    hit?.addEventListener('mousemove', (e) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const ratio = Math.max(0, Math.min(1, (relX - pad.left) / Math.max(1, plotW)));
      const idx = Math.round(ratio * (data.length - 1));
      showIdx(idx);
    });

    hit?.addEventListener('mouseleave', () => {
      cross.setAttribute('opacity', '0');
      dotDown.setAttribute('opacity', '0');
      dotUp.setAttribute('opacity', '0');
      tip.classList.remove('visible');
    });

    if (opts.onReady) opts.onReady();
  };

  paint(true);
  registerThemeRedraw(containerEl, () => paint(false));
}

/* ============================================================================
 * Shared SVG Vector Icons & Topology Helpers
 * ============================================================================ */
function trimLabel(str, maxLen = 16) {
  const s = String(str || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function extractHost(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    return new URL(s).host;
  } catch {
    return s.replace(/^https?:\/\//i, '').split('/')[0];
  }
}

function isExitRoute(cidr) {
  return cidr === '0.0.0.0/0' || cidr === '::/0';
}

function regionColor(region, p) {
  const code = String(region || '').toUpperCase();
  if (code === 'US' || code === 'NA') return p.accent;
  if (code === 'HK' || code === 'TW' || code === 'CN') return p.indigo;
  if (code === 'JP' || code === 'KR') return p.isDark ? '#BF5AF2' : '#AF52DE';
  if (code === 'SG' || code === 'EU' || code === 'DE' || code === 'UK') return p.teal;
  return p.accent;
}

function latencyTone(ms, status, p) {
  if (status !== 'online') return p.danger;
  const val = Number(ms || 0);
  if (val <= 0) return p.textMuted;
  if (val <= 60) return p.ok;
  if (val <= 120) return p.accent;
  return p.warn;
}

function svgIconMarkup(kind, color, x, y, size = 16) {
  const scale = (size / 24).toFixed(3);
  const paths = {
    globe: `<circle cx="12" cy="12" r="9.2"/><path d="M2.8 12h18.4"/><path d="M12 2.8a14 14 0 0 1 3.6 9.2A14 14 0 0 1 12 21.2a14 14 0 0 1-3.6-9.2A14 14 0 0 1 12 2.8z"/>`,
    terminal: `<rect x="3" y="4" width="18" height="15" rx="2.5"/><polyline points="7.5 9.5 10.5 12 7.5 14.5"/><line x1="12.5" y1="14.5" x2="16.5" y2="14.5"/>`,
    shield: `<path d="M12 2.8l7.5 3.2v5.8c0 4.8-3.2 8.2-7.5 9.6-4.3-1.4-7.5-4.8-7.5-9.6V6L12 2.8z"/><path d="M9.2 12.2l2 2 3.8-4"/>`,
    mesh: `<polygon points="12 2.8 19.8 7.3 19.8 16.7 12 21.2 4.2 16.7 4.2 7.3"/><circle cx="12" cy="12" r="2.3"/><path d="M12 2.8v6.9M19.8 7.3l-5.8 3.4M4.2 7.3l5.8 3.4M12 14.3v6.9"/>`,
    router: `<rect x="2.5" y="13" width="19" height="7.5" rx="2"/><path d="M6.5 16.8h.01M10 16.8h.01M15.5 16.8h2.5"/><path d="M8 13V8.2M16 13V6.5"/><path d="M5.5 7.5a3.5 3.5 0 0 1 5 0M13 5.2a4.2 4.2 0 0 1 6 0"/>`,
    server: `<rect x="3" y="3.5" width="18" height="7" rx="2"/><rect x="3" y="13.5" width="18" height="7" rx="2"/><circle cx="7" cy="7" r="1" fill="${color}" stroke="none"/><circle cx="7" cy="17" r="1" fill="${color}" stroke="none"/><line x1="11" y1="7" x2="17" y2="7"/><line x1="11" y1="17" x2="17" y2="17"/>`,
    laptop: `<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M2 19.5h20"/>`,
    phone: `<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>`,
  };
  return `<g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${scale})" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">${paths[kind] || paths.mesh}</g>`;
}

function packetOrbMarkup(pathId, color, durSec = 3.2, beginSec = 0, radius = 2.6, paused = false) {
  if (paused) return '';
  const negBegin = beginSec > 0 ? (-beginSec).toFixed(2) : '0';
  return `
    <g class="topo-orb">
      <circle r="${(radius * 2.1).toFixed(1)}" fill="${color}" fill-opacity="0.22">
        <animateMotion dur="${durSec}s" begin="${negBegin}s" repeatCount="indefinite" rotate="auto">
          <mpath href="#${pathId}"/>
        </animateMotion>
      </circle>
      <circle r="${radius.toFixed(1)}" fill="${color}">
        <animateMotion dur="${durSec}s" begin="${negBegin}s" repeatCount="indefinite" rotate="auto">
          <mpath href="#${pathId}"/>
        </animateMotion>
      </circle>
    </g>
  `;
}

function positionTooltip(stage, tip, e) {
  const rect = stage.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const tipW = Math.min(284, Math.max(210, tip.offsetWidth || 256));
  const tipH = Math.min(220, Math.max(116, tip.offsetHeight || 136));
  const left = x > rect.width * 0.58 ? Math.max(10, x - tipW - 14) : Math.min(rect.width - tipW - 10, x + 16);
  const top = Math.max(10, Math.min(rect.height - tipH - 10, y - 18));
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tip.classList.add('visible');
}

function buildTipHtml({ title, tag = '', meta = '', rows = [], foot = '' }) {
  return `
    <div class="topo-tip-head">
      <span class="topo-tip-title">${esc(title)}</span>
      ${tag ? `<span class="topo-tip-tag">${esc(tag)}</span>` : ''}
    </div>
    ${meta ? `<div class="topo-tip-meta">${esc(meta)}</div>` : ''}
    ${
      rows.length
        ? `<div class="topo-tip-list">
            ${rows
              .map(([k, v]) =>
                v !== undefined
                  ? `<div class="topo-tip-row"><span>${esc(k)}</span><span class="mono" style="color:var(--text-primary);font-weight:500;">${esc(v)}</span></div>`
                  : `<div class="topo-tip-row"><span>· ${esc(k)}</span></div>`
              )
              .join('')}
          </div>`
        : ''
    }
    ${foot ? `<div class="topo-tip-foot">${esc(foot)}</div>` : ''}
  `;
}

/* ============================================================================
 * 3. Full-Chain Three-Channel Branched Architecture Topology (Overview)
 *    Apple × Ubiquiti UniFi × Cloudflare Zero Trust · viewBox 0 0 1120 456
 * ============================================================================ */
export function renderArchitectureTopology(containerEl, topology = {}, opts = {}) {
  if (!containerEl) return;

  let activePlane = 'all'; // all | proxy | egress | mesh
  let motionPaused = prefersReducedMotion();

  const paint = () => {
    const p = readThemePalette();
    const vpsNodes = Array.isArray(topology?.vpsNodes) ? topology.vpsNodes : [];
    const meshNodes = Array.isArray(topology?.meshNodes) ? topology.meshNodes : [];
    const proxyGroups = Array.isArray(topology?.proxyGroups) ? topology.proxyGroups : [];

    const proxyCount = Number(topology?.proxyCount || 0);
    const proxyEnabled = Number(topology?.proxyEnabled ?? proxyCount);
    const proxyDomains = Number(topology?.proxyDomains || 0);
    const certCount = Number(topology?.certCount || 0);
    const certMinDaysLeft =
      topology?.certMinDaysLeft !== undefined && topology?.certMinDaysLeft !== null
        ? Number(topology.certMinDaysLeft)
        : null;
    const subTotal = Number(topology?.subTotal || 0);
    const subActive = Number(topology?.subActive || 0);
    const subActiveDevices = Number(topology?.subActiveDevices || 0);
    const controlHost = extractHost(topology?.controlUrl) || 'DERP · Direct P2P';

    const onlineVps = vpsNodes.filter((n) => n.status === 'online').length;
    const onlineMesh = meshNodes.filter((n) => n.online).length;
    const totalApprovedRoutes = meshNodes.reduce((acc, n) => acc + (n.routes?.length || 0), 0);
    const totalPendingRoutes = meshNodes.reduce((acc, n) => acc + (n.pendingRoutes?.length || 0), 0);

    const onNavigate = typeof opts.onNavigate === 'function' ? opts.onNavigate : () => {};
    const uid = `arch_${Math.random().toString(36).slice(2, 8)}`;

    // --- Prepare Right-Column Clusters ---
    // 1) Proxy Service Groups (max 4 capsules in 2x2 grid)
    const groupsDisplay = proxyGroups.slice(0, 4);

    // 2) VPS Satellite Cards (up to 4)
    const vpsDisplay = vpsNodes.slice(0, 4);
    const vpsCount = vpsDisplay.length;
    const vpsGap = vpsCount >= 4 ? 7 : 9;
    const vpsCardW = vpsCount > 0 ? Math.floor((480 - vpsGap * (vpsCount - 1)) / vpsCount) : 480;
    const vpsLayout = vpsDisplay.map((node, idx) => {
      const x = 604 + idx * (vpsCardW + vpsGap);
      const y = 198;
      const w = vpsCardW;
      const h = 88;
      return {
        node,
        id: `vps_${idx}`,
        x,
        y,
        w,
        h,
        cx: x + w / 2,
        cy: y + h / 2,
      };
    });

    // Build lookup for Tailscale IP cross-plane bridges
    const vpsByTsIp = new Map();
    vpsLayout.forEach((v) => {
      const tsIp = String(v.node.tailscaleIp || '').trim();
      if (tsIp) vpsByTsIp.set(tsIp, v);
    });

    // 3) Smart Mesh Placement: Row 0 adapts to ALL bridged VPS peers (up to 4, aligned straight under each VPS!),
    //    Row 1 showcases top 2 non-bridged home/subnet Mesh peers with full width.
    const scoredMesh = meshNodes.map((n, idx) => {
      const ip = String(n.ip || '').trim();
      const bridgedVps = ip ? vpsByTsIp.get(ip) || null : null;
      const hasApproved = (n.routes?.length || 0) > 0;
      const hasPending = (n.pendingRoutes?.length || 0) > 0;
      const score =
        (hasApproved ? 40 : 0) +
        (bridgedVps ? 30 : 0) +
        (hasPending ? 20 : 0) +
        (n.hasExitNode ? 15 : 0) +
        (n.online ? 10 : 0) -
        idx * 0.01;
      return { node: n, bridgedVps, score };
    });

    const allBridged = scoredMesh
      .filter((m) => m.bridgedVps)
      .sort((a, b) => a.bridgedVps.cx - b.bridgedVps.cx)
      .slice(0, 4);
    const nonBridgedSorted = scoredMesh
      .filter((m) => !m.bridgedVps)
      .sort((a, b) => b.score - a.score);

    const row0Items = [];
    const row1Items = [];
    if (allBridged.length >= 2) {
      row0Items.push(...allBridged);
      row1Items.push(...nonBridgedSorted.slice(0, 2));
    } else if (allBridged.length === 1) {
      const b = allBridged[0];
      const nbTop = nonBridgedSorted.slice(0, 3);
      if (b.bridgedVps.cx < 840) {
        row0Items.push(b);
        if (nbTop[0]) row0Items.push(nbTop[0]);
      } else {
        if (nbTop[0]) row0Items.push(nbTop[0]);
        row0Items.push(b);
      }
      row1Items.push(...nbTop.slice(1, 3));
    } else {
      row0Items.push(...nonBridgedSorted.slice(0, 2));
      row1Items.push(...nonBridgedSorted.slice(2, 4));
    }

    const layoutMeshRow = (items, rowIdx) => {
      const count = items.length;
      if (!count) return [];
      const cols = Math.max(2, count);
      const gap = cols >= 4 ? 7 : 8;
      const w = Math.floor((480 - gap * (cols - 1)) / cols);
      const y = 342 + rowIdx * 46;
      const h = 38;
      return items.map((item, colIdx) => {
        const x = 604 + colIdx * (w + gap);
        return {
          ...item,
          slotIdx: rowIdx * 4 + colIdx,
          row: rowIdx,
          colIdx,
          cols,
          id: `mesh_${rowIdx}_${colIdx}`,
          x,
          y,
          w,
          h,
          cx: x + w / 2,
          cy: y + h / 2,
        };
      });
    };

    const meshLayout = [...layoutMeshRow(row0Items, 0), ...layoutMeshRow(row1Items, 1)];

    // Build Cross-Plane Bridge definitions (every visible bridged VPS connects cleanly down to its Mesh peer!)
    const bridges = [];
    meshLayout.forEach((m, i) => {
      if (!m.bridgedVps) return;
      const v = m.bridgedVps;
      const x1 = v.cx;
      const y1 = v.y + v.h;
      const x2 = m.cx;
      const y2 = m.y;
      let d;
      if (m.row === 0) {
        const midY = (y1 + y2) / 2;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else {
        const edgeX = x2 < 840 ? 598 : 1090;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + 24).toFixed(1)}, ${edgeX} ${(y2 - 24).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      }
      bridges.push({
        id: `${uid}_bridge_${i}`,
        linkId: `link_bridge_${i}`,
        vpsId: v.id,
        meshId: m.id,
        vpsName: v.node.name,
        meshName: m.node.name,
        ip: m.node.ip,
        x1,
        y1,
        x2,
        y2,
        d,
      });
    });

    // --- Link & Adjacency Registry for Hover Spotlight ---
    const linksDef = [
      {
        id: 'link_browser_lucky',
        pathId: `${uid}_p_bl`,
        plane: 'proxy',
        planes: ['proxy'],
        endpoints: ['browser', 'openlucky'],
        color: p.indigo,
        d: 'M 224 116 C 248 116, 258 116, 282 116',
        dur: 2.4,
        begin: 0,
      },
      {
        id: 'link_lucky_grp_top',
        pathId: `${uid}_p_lgt`,
        plane: 'proxy',
        planes: ['proxy'],
        endpoints: ['openlucky', 'cluster_proxy'],
        color: p.indigo,
        d: 'M 522 104 C 554 104, 558 84, 592 84',
        dur: 2.8,
        begin: 0.3,
      },
      {
        id: 'link_lucky_grp_bot',
        pathId: `${uid}_p_lgb`,
        plane: 'proxy',
        planes: ['proxy'],
        endpoints: ['openlucky', 'cluster_proxy'],
        color: p.indigo,
        d: 'M 522 128 C 554 128, 558 128, 592 128',
        dur: 3.1,
        begin: 1.1,
      },
      {
        id: 'link_clients_vps',
        pathId: `${uid}_p_cv`,
        plane: 'egress',
        planes: ['egress'],
        endpoints: ['clients', 'cluster_vps', ...vpsLayout.map((v) => v.id)],
        color: p.accent,
        d: 'M 224 294 C 254 294, 248 233, 286 233 L 522 233 C 554 233, 560 232, 592 232',
        dur: 3.6,
        begin: 0.2,
      },
      {
        id: 'link_clients_mesh',
        pathId: `${uid}_p_cm`,
        plane: 'mesh',
        planes: ['mesh'],
        endpoints: ['clients', 'headscale'],
        color: p.ok,
        d: 'M 224 352 C 248 352, 258 352, 282 352',
        dur: 2.7,
        begin: 0.5,
      },
      {
        id: 'link_hs_mesh_top',
        pathId: `${uid}_p_hmt`,
        plane: 'mesh',
        planes: ['mesh'],
        endpoints: ['headscale', 'cluster_mesh', ...meshLayout.map((m) => m.id)],
        color: p.ok,
        d: 'M 522 356 C 554 356, 558 356, 592 356',
        dur: 2.9,
        begin: 0.4,
      },
      {
        id: 'link_hs_mesh_bot',
        pathId: `${uid}_p_hmb`,
        plane: 'mesh',
        planes: ['mesh'],
        endpoints: ['headscale', 'cluster_mesh', ...meshLayout.map((m) => m.id)],
        color: p.ok,
        d: 'M 522 380 C 554 380, 558 398, 592 398',
        dur: 3.3,
        begin: 1.4,
      },
    ];

    // Render Main Links
    const mainLinksSvg = linksDef
      .map(
        (lnk) => `
        <g class="topo-el topo-link" data-link-id="${lnk.id}" data-planes="${lnk.planes.join(' ')}" data-endpoints="${lnk.endpoints.join(' ')}">
          <path d="${lnk.d}" stroke="${lnk.color}" stroke-opacity="${p.isDark ? '0.16' : '0.14'}" stroke-width="6" stroke-linecap="round" fill="none"/>
          <path id="${lnk.pathId}" class="topo-link-core" d="${lnk.d}" stroke="${lnk.color}" stroke-opacity="${p.isDark ? '0.68' : '0.58'}" stroke-width="1.9" stroke-linecap="round" fill="none"/>
          ${packetOrbMarkup(lnk.pathId, lnk.color, lnk.dur, lnk.begin, 2.7, motionPaused)}
        </g>
      `
      )
      .join('');

    // Render Cross-Plane Bridge Links
    const bridgesSvg = bridges
      .map(
        (b, idx) => `
        <g class="topo-el topo-link" data-link-id="${b.linkId}" data-planes="egress mesh" data-endpoints="${b.vpsId} ${b.meshId} cluster_vps cluster_mesh">
          <path d="${b.d}" stroke="${p.teal}" stroke-opacity="0.16" stroke-width="5" fill="none"/>
          <path id="${b.id}" class="topo-link-core topo-bridge-flow" d="${b.d}" stroke="${p.teal}" stroke-opacity="0.88" stroke-width="1.8" stroke-linecap="round" fill="none"/>
          <circle cx="${b.x1.toFixed(1)}" cy="${b.y1.toFixed(1)}" r="3.2" fill="${p.topoNodeBg}" stroke="${p.teal}" stroke-width="1.8"/>
          <circle cx="${b.x2.toFixed(1)}" cy="${b.y2.toFixed(1)}" r="3.2" fill="${p.topoNodeBg}" stroke="${p.teal}" stroke-width="1.8"/>
          ${packetOrbMarkup(b.id, p.teal, 2.8 + idx * 0.4, idx * 0.6, 2.3, motionPaused)}
        </g>
      `
      )
      .join('');

    // Render Proxy Group Capsules
    const proxyCapsulesSvg = groupsDisplay.length
      ? groupsDisplay
          .map((g, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = 604 + col * 244;
            const y = 70 + row * 41;
            return `
              <g class="topo-el topo-node" data-node-id="grp_${idx}" data-cluster="cluster_proxy" data-planes="proxy" data-view="openlucky">
                <rect class="topo-node-box" x="${x}" y="${y}" width="236" height="33" rx="10" fill="${p.topoNodeBg}" stroke="${p.border}" stroke-width="1.15"/>
                <circle cx="${x + 15}" cy="${y + 16.5}" r="3.5" fill="${p.indigo}"/>
                <text x="${x + 26}" y="${y + 20.5}" fill="${p.textPrimary}" font-size="11.5" font-weight="600" font-family="var(--font-sans)">${esc(trimLabel(g.name, 14))}</text>
                <rect x="${x + 178}" y="${y + 7}" width="48" height="19" rx="9.5" fill="${p.indigo}" fill-opacity="${p.isDark ? '0.2' : '0.11'}"/>
                <text x="${x + 202}" y="${y + 19.8}" text-anchor="middle" fill="${p.isDark ? '#A5A3FF' : '#4338CA'}" font-size="10" font-weight="600" font-family="var(--font-mono)">${Number(g.count || 0)} 服务</text>
              </g>
            `;
          })
          .join('')
      : `
        <g class="topo-el topo-node" data-node-id="grp_fallback" data-cluster="cluster_proxy" data-planes="proxy" data-view="openlucky">
          <rect class="topo-node-box" x="604" y="76" width="480" height="58" rx="12" fill="${p.topoNodeBg}" stroke="${p.border}" stroke-width="1.15"/>
          <circle cx="624" cy="105" r="4.2" fill="${p.indigo}"/>
          <text x="638" y="101" fill="${p.textPrimary}" font-size="12" font-weight="600">${proxyEnabled}/${proxyCount} 启用反代规则 · ${proxyDomains} 覆盖域名</text>
          <text x="638" y="119" fill="${p.textMuted}" font-size="10.5">当前尚未建立服务分组，点击进入 OpenLucky 管理规则与双监听配置 →</text>
        </g>
      `;

    // Render VPS Satellite Cards
    const vpsCardsSvg = vpsLayout.length
      ? vpsLayout
          .map(({ node: n, id, x, y, w, h }) => {
            const isOk = n.status === 'online';
            const rCol = regionColor(n.region, p);
            const latCol = latencyTone(n.latencyMs, n.status, p);
            const usedPct = Math.max(0, Math.min(100, Math.round(Number(n.usedPct || 0))));
            const barColor = usedPct >= 90 ? p.danger : usedPct >= 75 ? p.warn : p.accent;
            const barTrackW = w - 48;
            const barFillW = Math.max(usedPct > 0 ? 4 : 0, Math.round((barTrackW * usedPct) / 100));
            const protoLabel = `${String(n.protocol || 'PROXY').toUpperCase()}${n.port ? ` :${n.port}` : ''}`;
            const latLabel = isOk ? fmtLatency(n.latencyMs) : 'OFF';
            const nameMax = w < 130 ? 11 : 15;
            const hasBridge = Boolean(n.tailscaleIp && meshNodes.some((m) => m.ip === n.tailscaleIp));

            return `
              <g class="topo-el topo-node" data-node-id="${id}" data-cluster="cluster_vps" data-planes="egress" data-view="vps-sub">
                <rect class="topo-node-box" x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${p.topoNodeBg}" stroke="${hasBridge ? p.teal : p.border}" stroke-opacity="${hasBridge ? '0.45' : '1'}" stroke-width="1.2"/>
                <!-- Top row: Region badge + RTT capsule -->
                <rect x="${x + 10}" y="${y + 10}" width="28" height="17" rx="5.5" fill="${rCol}" fill-opacity="${p.isDark ? '0.24' : '0.13'}"/>
                <text x="${x + 24}" y="${y + 21.8}" text-anchor="middle" fill="${rCol}" font-size="9.5" font-weight="700" font-family="var(--font-mono)">${esc(String(n.region || 'ED').slice(0, 3).toUpperCase())}</text>
                <circle cx="${x + 45}" cy="${y + 18.5}" r="3" fill="${isOk ? p.ok : p.danger}"/>
                <rect x="${x + w - 58}" y="${y + 10}" width="48" height="17" rx="8.5" fill="${latCol}" fill-opacity="${p.isDark ? '0.18' : '0.12'}"/>
                <text x="${x + w - 34}" y="${y + 21.8}" text-anchor="middle" fill="${latCol}" font-size="9.2" font-weight="700" font-family="var(--font-mono)">${esc(latLabel)}</text>
                <!-- Node Name -->
                <text x="${x + 10}" y="${y + 44}" fill="${p.textPrimary}" font-size="12" font-weight="650" font-family="var(--font-sans)">${esc(trimLabel(n.name || n.domain || 'VPS Node', nameMax))}</text>
                <!-- Protocol & Port -->
                <text x="${x + 10}" y="${y + 60}" fill="${p.textSecondary}" font-size="9.5" font-weight="500" font-family="var(--font-mono)">${esc(trimLabel(protoLabel, w < 130 ? 13 : 19))}</text>
                <!-- Mini Quota Progress Bar -->
                <rect x="${x + 10}" y="${y + 72}" width="${barTrackW}" height="4.5" rx="2.25" fill="${p.topoNodeSubBg}"/>
                ${barFillW > 0 ? `<rect x="${x + 10}" y="${y + 72}" width="${barFillW}" height="4.5" rx="2.25" fill="${barColor}"/>` : ''}
                <text x="${x + w - 10}" y="${y + 77}" text-anchor="end" fill="${p.textMuted}" font-size="9" font-weight="600" font-family="var(--font-mono)">${usedPct}%</text>
              </g>
            `;
          })
          .join('')
      : `
        <g class="topo-el topo-node" data-node-id="vps_empty" data-cluster="cluster_vps" data-planes="egress" data-view="vps-sub">
          <rect class="topo-node-box" x="604" y="204" width="480" height="72" rx="12" fill="${p.topoNodeBg}" stroke="${p.border}"/>
          <text x="844" y="244" text-anchor="middle" fill="${p.textMuted}" font-size="11.5">尚未添加云端 VPS 代理节点 · 点击进入节点管理</text>
        </g>
      `;

    // Render Mesh Node Cards (adaptive 2-4 col Row 0 for bridged VPS peers + 2-col Row 1 for home peers)
    const meshCardsSvg = meshLayout.length
      ? meshLayout
          .map(({ node: n, id, x, y, w, h, bridgedVps }) => {
            const compact = w < 190;
            const approved = Array.isArray(n.routes) ? n.routes : [];
            const pending = Array.isArray(n.pendingRoutes) ? n.pendingRoutes : [];
            const hasLan = approved.length > 0;
            const hasPend = pending.length > 0;
            let badgeText = n.online ? 'ONLINE' : 'OFFLINE';
            let badgeColor = n.online ? p.ok : p.textMuted;
            let badgeBgOpacity = p.isDark ? '0.16' : '0.11';
            let badgeW = compact ? 42 : 54;

            if (hasLan) {
              const firstLan = approved.find((r) => !isExitRoute(r)) || 'Exit';
              badgeText = firstLan === 'Exit' ? 'EXIT' : compact ? 'LAN' : `LAN ${trimLabel(firstLan, 11)}`;
              badgeColor = p.ok;
              badgeW = compact ? 36 : Math.min(104, Math.max(66, badgeText.length * 6.2 + 14));
            } else if (hasPend) {
              badgeText = compact ? `待审${pending.length}` : `待审 · ${pending.length}`;
              badgeColor = p.warn;
              badgeW = compact ? 42 : 58;
            } else if (bridgedVps) {
              badgeText = compact ? '桥接' : 'VPS 桥接';
              badgeColor = p.teal;
              badgeW = compact ? 36 : 60;
            }

            const borderCol = hasLan ? p.ok : bridgedVps ? p.teal : p.border;
            const borderOp = hasLan || bridgedVps ? '0.45' : '1';
            const nameMax = w < 130 ? 8 : compact ? 11 : 15;

            return `
              <g class="topo-el topo-node" data-node-id="${id}" data-cluster="cluster_mesh" data-planes="mesh" data-view="mesh">
                <rect class="topo-node-box" x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${p.topoNodeBg}" stroke="${borderCol}" stroke-opacity="${borderOp}" stroke-width="1.15"/>
                <circle cx="${x + 12}" cy="${y + 19}" r="3.2" fill="${n.online ? p.ok : p.textMuted}"/>
                <text x="${x + 21}" y="${y + 16.5}" fill="${p.textPrimary}" font-size="${compact ? '10.5' : '11'}" font-weight="600" font-family="var(--font-sans)">${esc(trimLabel(n.name || 'peer', nameMax))}</text>
                <text x="${x + 21}" y="${y + 30.5}" fill="${p.textMuted}" font-size="9" font-family="var(--font-mono)">${esc(n.ip || '100.64.x.x')}</text>
                <rect x="${x + w - badgeW - 7}" y="${y + 9.5}" width="${badgeW}" height="19" rx="9.5" fill="${badgeColor}" fill-opacity="${badgeBgOpacity}"/>
                <text x="${x + w - badgeW / 2 - 7}" y="${y + 22}" text-anchor="middle" fill="${badgeColor}" font-size="8.8" font-weight="700" font-family="var(--font-mono)">${esc(badgeText)}</text>
              </g>
            `;
          })
          .join('')
      : `
        <g class="topo-el topo-node" data-node-id="mesh_empty" data-cluster="cluster_mesh" data-planes="mesh" data-view="mesh">
          <rect class="topo-node-box" x="604" y="346" width="480" height="74" rx="12" fill="${p.topoNodeBg}" stroke="${p.border}"/>
          <text x="844" y="387" text-anchor="middle" fill="${p.textMuted}" font-size="11.5">暂无已接入的 WireGuard Mesh 节点</text>
        </g>
      `;

    const certWarn = certMinDaysLeft !== null && certMinDaysLeft <= 14;
    const certText = certMinDaysLeft !== null ? `${certCount} 证书 · 最短 ${certMinDaysLeft}天` : `${certCount} 托管 TLS 证书`;

    const pauseIcon = motionPaused
      ? `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg><span>已暂停</span>`
      : `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.2" height="16" rx="1.2"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.2"/></svg><span>动效中</span>`;

    containerEl.innerHTML = `
      <div class="topology-stage ${motionPaused ? 'is-paused' : ''}" id="${uid}_stage" data-active-plane="${activePlane}">
        <div class="topo-toolbar">
          <div class="topo-plane-pills" role="tablist" aria-label="拓扑图层切换">
            <button type="button" class="topo-plane-btn ${activePlane === 'all' ? 'active' : ''}" data-plane="all">
              <span>全景拓扑</span>
            </button>
            <button type="button" class="topo-plane-btn ${activePlane === 'proxy' ? 'active' : ''}" data-plane="proxy">
              <span class="topo-plane-dot" style="background:var(--indigo);"></span>
              <span>公网反代流</span>
            </button>
            <button type="button" class="topo-plane-btn ${activePlane === 'egress' ? 'active' : ''}" data-plane="egress">
              <span class="topo-plane-dot" style="background:var(--accent);"></span>
              <span>代理出站流</span>
            </button>
            <button type="button" class="topo-plane-btn ${activePlane === 'mesh' ? 'active' : ''}" data-plane="mesh">
              <span class="topo-plane-dot" style="background:var(--ok);"></span>
              <span>WireGuard 组网</span>
            </button>
          </div>
          <div class="topo-toolbar-right">
            <div class="topo-legend" aria-label="链路图例">
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--indigo);"></span>HTTPS 反代</span>
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--accent);"></span>代理出站</span>
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--ok);"></span>WireGuard 组网</span>
              <span class="topo-legend-item" style="color:var(--teal-text);"><span class="topo-legend-dash" style="color:var(--teal);"></span>跨面桥接</span>
            </div>
            <button type="button" class="topo-motion-btn" data-action="toggle-motion" title="切换拓扑流光动效">
              ${pauseIcon}
            </button>
          </div>
        </div>

        <div class="topo-svg-wrap">
          <svg class="topo-svg" id="${uid}_svg" viewBox="0 0 1120 456" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="${uid}_dots" width="22" height="22" patternUnits="userSpaceOnUse">
                <circle cx="11" cy="11" r="1" fill="${p.topoGrid}" opacity="2.2"/>
              </pattern>
              <radialGradient id="${uid}_glowIndigo" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="${p.indigo}" stop-opacity="${p.isDark ? '0.16' : '0.09'}"/>
                <stop offset="100%" stop-color="${p.indigo}" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="${uid}_glowOk" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="${p.ok}" stop-opacity="${p.isDark ? '0.14' : '0.08'}"/>
                <stop offset="100%" stop-color="${p.ok}" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="${uid}_glowBlue" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="${p.accent}" stop-opacity="${p.isDark ? '0.14' : '0.08'}"/>
                <stop offset="100%" stop-color="${p.accent}" stop-opacity="0"/>
              </radialGradient>
              <filter id="${uid}_cardShadow" x="-12%" y="-14%" width="124%" height="134%">
                <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="${p.topoShadow}" flood-opacity="1"/>
              </filter>
            </defs>

            <!-- Blueprint Grid & Subtle Ambient Zone Glows -->
            <rect width="1120" height="456" fill="url(#${uid}_dots)"/>
            <ellipse cx="402" cy="126" rx="180" ry="100" fill="url(#${uid}_glowIndigo)"/>
            <ellipse cx="844" cy="232" rx="220" ry="86" fill="url(#${uid}_glowBlue)"/>
            <ellipse cx="402" cy="346" rx="180" ry="100" fill="url(#${uid}_glowOk)"/>

            <!-- Column Dividers & Layer Headers -->
            <line x1="252" y1="36" x2="252" y2="438" stroke="${p.border}" stroke-dasharray="3 6"/>
            <line x1="556" y1="36" x2="556" y2="438" stroke="${p.border}" stroke-dasharray="3 6"/>
            <text x="28" y="24" fill="${p.textMuted}" font-size="9.8" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">01 接入与客户端层 · INGRESS</text>
            <text x="282" y="24" fill="${p.textMuted}" font-size="9.8" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">02 边缘网关与控制枢纽 · EDGE &amp; CONTROL</text>
            <text x="592" y="24" fill="${p.textMuted}" font-size="9.8" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">03 分布式基础设施集群 · INFRASTRUCTURE</text>

            <!-- Main Flow Curves -->
            ${mainLinksSvg}

            <!-- Corridor Protocol Pills -->
            <g class="topo-el" data-planes="proxy">
              <rect x="232" y="92" width="44" height="17" rx="8.5" fill="${p.topoNodeBg}" stroke="${p.indigo}" stroke-opacity="0.35"/>
              <text x="254" y="103.5" text-anchor="middle" fill="${p.indigo}" font-size="8.2" font-weight="700" font-family="var(--font-mono)">HTTPS</text>
            </g>
            <g class="topo-el" data-planes="egress">
              <rect x="330" y="223" width="144" height="20" rx="10" fill="${p.topoNodeBg}" stroke="${p.accent}" stroke-opacity="0.4"/>
              <text x="402" y="236" text-anchor="middle" fill="${p.accent}" font-size="8.6" font-weight="700" font-family="var(--font-mono)">PROXY EGRESS · VLESS / HY2</text>
            </g>
            <g class="topo-el" data-planes="mesh">
              <rect x="228" y="328" width="52" height="17" rx="8.5" fill="${p.topoNodeBg}" stroke="${p.ok}" stroke-opacity="0.38"/>
              <text x="254" y="339.5" text-anchor="middle" fill="${p.ok}" font-size="8.2" font-weight="700" font-family="var(--font-mono)">TAILNET</text>
            </g>

            <!-- ============== LEFT COLUMN: INGRESS & CLIENTS ============== -->
            <!-- Top Left: External Browser -->
            <g class="topo-el topo-node" data-node-id="browser" data-planes="proxy" data-view="openlucky" filter="url(#${uid}_cardShadow)">
              <rect class="topo-node-box" x="28" y="46" width="196" height="142" rx="16" fill="${p.topoNodeBg}" stroke="${p.border}" stroke-width="1.2"/>
              <rect x="42" y="60" width="32" height="32" rx="10" fill="${p.indigo}" fill-opacity="${p.isDark ? '0.2' : '0.12'}"/>
              ${svgIconMarkup('globe', p.indigo, 50, 68, 16)}
              <text x="82" y="74" fill="${p.textPrimary}" font-size="12.5" font-weight="650">外部访问 / 浏览器</text>
              <text x="82" y="89" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">HTTPS · OIDC SSO</text>

              <rect x="42" y="106" width="168" height="32" rx="10" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <circle cx="55" cy="122" r="3.4" fill="${p.ok}"/>
              <text x="66" y="125.5" fill="${p.textSecondary}" font-size="11" font-weight="500">公网 / 内网双入口访问</text>

              <text x="42" y="168" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">TLS 1.3 · HTTP/2</text>
              <text x="210" y="168" text-anchor="end" fill="${p.indigo}" font-size="10.5" font-weight="600">反代 →</text>
            </g>

            <!-- Bottom Left: Subscription Client Cluster -->
            <g class="topo-el topo-node" data-node-id="clients" data-planes="egress mesh" data-view="vps-sub" filter="url(#${uid}_cardShadow)">
              <rect class="topo-node-box" x="28" y="250" width="196" height="168" rx="16" fill="${p.topoNodeBg}" stroke="${p.border}" stroke-width="1.2"/>
              <rect x="42" y="264" width="32" height="32" rx="10" fill="${p.accent}" fill-opacity="${p.isDark ? '0.2' : '0.12'}"/>
              ${svgIconMarkup('terminal', p.accent, 50, 272, 16)}
              <text x="82" y="278" fill="${p.textPrimary}" font-size="12.5" font-weight="650">订阅客户端集群</text>
              <text x="82" y="293" fill="${p.textMuted}" font-size="9" font-family="var(--font-mono)">SUBSCRIPTION CLIENTS</text>

              <rect x="42" y="306" width="168" height="24" rx="8" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <text x="126" y="321.5" text-anchor="middle" fill="${p.textSecondary}" font-size="10" font-weight="500" font-family="var(--font-mono)">Clash Verge / Shadowrocket</text>

              <rect x="42" y="338" width="80" height="44" rx="10" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <text x="51" y="357" fill="${p.accent}" font-size="14" font-weight="700" font-family="var(--font-mono)">${subActive}<tspan font-size="9.5" fill="${p.textMuted}">/${subTotal}</tspan></text>
              <text x="51" y="373" fill="${p.textMuted}" font-size="9.5">活跃订阅</text>

              <rect x="130" y="338" width="80" height="44" rx="10" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <text x="139" y="357" fill="${p.ok}" font-size="14" font-weight="700" font-family="var(--font-mono)">${subActiveDevices}</text>
              <text x="139" y="373" fill="${p.textMuted}" font-size="9.5">在线设备</text>

              <text x="42" y="403" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">/sub/:token 实时下发</text>
              <text x="210" y="403" text-anchor="end" fill="${p.accent}" font-size="10.5" font-weight="600">订阅 →</text>
            </g>

            <!-- ============== MIDDLE COLUMN: EDGE & CONTROL HUBS ============== -->
            <!-- Top Hub: OpenLucky Edge Gateway -->
            <g class="topo-el topo-node" data-node-id="openlucky" data-planes="proxy" data-view="openlucky" filter="url(#${uid}_cardShadow)">
              <rect class="topo-node-box" x="282" y="42" width="240" height="168" rx="17" fill="${p.topoNodeBg}" stroke="${p.indigo}" stroke-opacity="0.45" stroke-width="1.4"/>
              <circle cx="314" cy="74" r="20" stroke="${p.indigo}" stroke-opacity="0.35" stroke-width="1.4" fill="none" class="topo-pulse-ring"/>
              <rect x="298" y="58" width="32" height="32" rx="10" fill="${p.indigo}" fill-opacity="${p.isDark ? '0.24' : '0.14'}"/>
              ${svgIconMarkup('shield', p.indigo, 306, 66, 16)}
              <text x="339" y="72" fill="${p.textPrimary}" font-size="13" font-weight="700">OpenLucky 边缘反代网关</text>
              <text x="339" y="87" fill="${p.textMuted}" font-size="9.2" font-family="var(--font-mono)">EDGE REVERSE PROXY</text>

              <rect x="296" y="102" width="212" height="30" rx="9" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <text x="307" y="121" fill="${p.textPrimary}" font-size="11.2" font-weight="600" font-family="var(--font-mono)">${proxyEnabled}/${proxyCount} <tspan font-weight="500" fill="${p.textSecondary}" font-family="var(--font-sans)">规则</tspan> · ${proxyDomains} <tspan font-weight="500" fill="${p.textSecondary}" font-family="var(--font-sans)">域名</tspan></text>

              <rect x="296" y="138" width="212" height="30" rx="9" fill="${p.topoNodeSubBg}" stroke="${certWarn ? p.warn : p.border}" stroke-opacity="${certWarn ? '0.55' : '1'}"/>
              <circle cx="308" cy="153" r="3.2" fill="${certWarn ? p.warn : p.ok}"/>
              <text x="318" y="157" fill="${certWarn ? p.warn : p.textSecondary}" font-size="11" font-weight="600" font-family="var(--font-sans)">${esc(certText)}</text>

              <rect x="296" y="176" width="102" height="22" rx="11" fill="${p.indigo}" fill-opacity="${p.isDark ? '0.2' : '0.11'}"/>
              <text x="347" y="190" text-anchor="middle" fill="${p.isDark ? '#A5A3FF' : '#4338CA'}" font-size="9.5" font-weight="600" font-family="var(--font-mono)">default 公网</text>
              <rect x="406" y="176" width="102" height="22" rx="11" fill="${p.teal}" fill-opacity="${p.isDark ? '0.2' : '0.11'}"/>
              <text x="457" y="190" text-anchor="middle" fill="${p.isDark ? '#7DD3FC' : '#0369A1'}" font-size="9.5" font-weight="600" font-family="var(--font-mono)">home 内网</text>
            </g>

            <!-- Bottom Hub: Headscale Mesh Core -->
            <g class="topo-el topo-node" data-node-id="headscale" data-planes="mesh" data-view="mesh" filter="url(#${uid}_cardShadow)">
              <rect class="topo-node-box" x="282" y="258" width="240" height="172" rx="17" fill="${p.topoNodeBg}" stroke="${p.ok}" stroke-opacity="0.45" stroke-width="1.4"/>
              <circle cx="314" cy="290" r="20" stroke="${p.ok}" stroke-opacity="0.35" stroke-width="1.4" fill="none" class="topo-pulse-ring"/>
              <rect x="298" y="274" width="32" height="32" rx="10" fill="${p.ok}" fill-opacity="${p.isDark ? '0.22' : '0.14'}"/>
              ${svgIconMarkup('mesh', p.ok, 306, 282, 16)}
              <text x="339" y="288" fill="${p.textPrimary}" font-size="13" font-weight="700">Headscale 组网核心</text>
              <text x="339" y="303" fill="${p.textMuted}" font-size="9.2" font-family="var(--font-mono)">WIREGUARD CONTROL</text>

              <rect x="296" y="318" width="212" height="32" rx="9" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
              <circle cx="309" cy="334" r="3.6" fill="${onlineMesh > 0 ? p.ok : p.textMuted}"/>
              <text x="320" y="338" fill="${p.textPrimary}" font-size="11.5" font-weight="650" font-family="var(--font-mono)">${onlineMesh}/${meshNodes.length} <tspan font-weight="500" fill="${p.textSecondary}" font-family="var(--font-sans)">Tailnet 在线</tspan></text>

              <rect x="296" y="358" width="102" height="26" rx="9" fill="${p.ok}" fill-opacity="${p.isDark ? '0.18' : '0.12'}"/>
              <text x="347" y="374.5" text-anchor="middle" fill="${p.ok}" font-size="10" font-weight="650" font-family="var(--font-sans)">${totalApprovedRoutes} 已批路由</text>
              <rect x="406" y="358" width="102" height="26" rx="9" fill="${totalPendingRoutes > 0 ? p.warn : p.topoNodeSubBg}" fill-opacity="${totalPendingRoutes > 0 ? (p.isDark ? '0.2' : '0.14') : '1'}" stroke="${totalPendingRoutes > 0 ? p.warn : p.border}" stroke-opacity="${totalPendingRoutes > 0 ? '0.4' : '1'}"/>
              <text x="457" y="374.5" text-anchor="middle" fill="${totalPendingRoutes > 0 ? p.warn : p.textMuted}" font-size="10" font-weight="650" font-family="var(--font-sans)">${totalPendingRoutes} 待批路由</text>

              <text x="298" y="414" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">${esc(trimLabel(controlHost, 24))}</text>
              <text x="506" y="414" text-anchor="end" fill="${p.ok}" font-size="10.5" font-weight="600">组网 →</text>
            </g>

            <!-- ============== RIGHT COLUMN: THREE DISTRIBUTED CLUSTERS ============== -->
            <!-- Cluster 1: Home Intranet Service Groups -->
            <g class="topo-el" data-node-id="cluster_proxy" data-planes="proxy">
              <rect x="592" y="38" width="504" height="118" rx="16" fill="${p.topoNodeSubBg}" fill-opacity="${p.isDark ? '0.72' : '0.78'}" stroke="${p.indigo}" stroke-opacity="0.24" stroke-width="1.2"/>
              <text x="606" y="57" fill="${p.textSecondary}" font-size="10.5" font-weight="700" font-family="var(--font-sans)">家庭内网服务分组</text>
              <text x="1084" y="57" text-anchor="end" fill="${p.indigo}" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${proxyDomains} DOMAINS · CLICK TO MANAGE</text>
              ${proxyCapsulesSvg}
            </g>

            <!-- Cluster 2: Cloud VPS Proxy Edge Cluster -->
            <g class="topo-el" data-node-id="cluster_vps" data-planes="egress">
              <rect x="592" y="168" width="504" height="130" rx="16" fill="${p.topoNodeSubBg}" fill-opacity="${p.isDark ? '0.72' : '0.78'}" stroke="${p.accent}" stroke-opacity="0.24" stroke-width="1.2"/>
              <text x="606" y="187" fill="${p.textSecondary}" font-size="10.5" font-weight="700" font-family="var(--font-sans)">云端 VPS 代理边缘集群</text>
              <text x="1084" y="187" text-anchor="end" fill="${p.accent}" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${onlineVps}/${vpsNodes.length} ONLINE${vpsNodes.length > 4 ? ` · +${vpsNodes.length - 4}` : ''}</text>
              ${vpsCardsSvg}
            </g>

            <!-- Cluster 3: WireGuard Mesh Core Nodes & Subnets -->
            <g class="topo-el" data-node-id="cluster_mesh" data-planes="mesh">
              <rect x="592" y="312" width="504" height="126" rx="16" fill="${p.topoNodeSubBg}" fill-opacity="${p.isDark ? '0.72' : '0.78'}" stroke="${p.ok}" stroke-opacity="0.24" stroke-width="1.2"/>
              <text x="606" y="331" fill="${p.textSecondary}" font-size="10.5" font-weight="700" font-family="var(--font-sans)">WireGuard Mesh 核心节点与子网</text>
              <text x="1084" y="331" text-anchor="end" fill="${p.ok}" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${onlineMesh}/${meshNodes.length} PEERS${meshNodes.length > meshLayout.length ? ` · +${meshNodes.length - meshLayout.length}` : ''}</text>
              ${meshCardsSvg}
            </g>

            <!-- Cross-Plane Bridges rendered on top of cluster frames for crisp port alignment -->
            ${bridgesSvg}
          </svg>
          <div class="topo-tooltip" id="${uid}_tip"></div>
        </div>
      </div>
    `;

    const stage = containerEl.querySelector(`#${uid}_stage`);
    const svgEl = containerEl.querySelector(`#${uid}_svg`);
    const tip = containerEl.querySelector(`#${uid}_tip`);

    // Build Tooltip Dictionary
    const tipData = {
      browser: {
        title: '外部访问 / 浏览器入口',
        tag: 'INGRESS',
        meta: 'HTTPS · OIDC SSO · 双监听入口',
        rows: [
          ['支持协议', 'TLS 1.3 / HTTP2 / HTTP3'],
          ['覆盖服务', `${proxyDomains} 域名 (${proxyEnabled} 启用)`],
        ],
        foot: '点击进入 OpenLucky 反代管理 →',
      },
      clients: {
        title: '订阅客户端集群',
        tag: 'CLIENTS',
        meta: 'Clash Verge Rev / Mihomo / Shadowrocket',
        rows: [
          ['活跃订阅', `${subActive} / ${subTotal}`],
          ['活跃终端设备', `${subActiveDevices} 台`],
          ['动态下发', '/sub/:token + Subscription-Userinfo'],
        ],
        foot: '点击管理代理节点与订阅分发 →',
      },
      openlucky: {
        title: 'OpenLucky 边缘反代网关',
        tag: 'PROXY HUB',
        meta: `${proxyEnabled}/${proxyCount} 规则启用 · ${proxyDomains} 覆盖域名`,
        rows: [
          ['托管证书', certText],
          ['监听模式', 'default 公网 + home 内网配对'],
          ['安全策略', '写前自动快照备份 · 清洗内网绕过头'],
        ],
        foot: '点击进入反代规则与证书管理 →',
      },
      headscale: {
        title: 'Headscale 私有组网核心',
        tag: 'MESH CORE',
        meta: `${onlineMesh}/${meshNodes.length} Tailnet 节点在线`,
        rows: [
          ['已批路由', `${totalApprovedRoutes} 条`],
          ['待审路由', `${totalPendingRoutes} 条`],
          ['控制平面', controlHost],
        ],
        foot: '点击进入 Headscale 私有组网 →',
      },
    };

    groupsDisplay.forEach((g, idx) => {
      tipData[`grp_${idx}`] = {
        title: g.name,
        tag: 'UPSTREAM',
        meta: `家庭内网反代服务分组`,
        rows: [
          ['托管域名数', `${g.count} 项服务`],
          ['入口网关', 'OpenLucky default + home'],
        ],
        foot: '点击进入 OpenLucky 查看分组规则 →',
      };
    });
    tipData.grp_fallback = {
      title: 'OpenLucky 内网服务',
      tag: 'UPSTREAM',
      meta: `${proxyEnabled}/${proxyCount} 规则 · ${proxyDomains} 域名`,
      rows: [['状态', '点击进入反代网关配置服务分组']],
      foot: '点击进入模块 →',
    };

    vpsLayout.forEach(({ node: n, id }) => {
      const bridge = bridges.find((b) => b.vpsId === id);
      const rows = [
        ['协议端口', `${String(n.protocol || 'proxy').toUpperCase()} :${n.port || 443}`],
        ['探测状态', n.status === 'online' ? `在线 · ${fmtLatency(n.latencyMs)}` : '离线'],
        ['月度配额', `${Math.round(n.usedPct || 0)}%${n.monthlyQuotaGb ? ` (${n.monthlyQuotaGb} GB)` : ''}`],
      ];
      if (n.tailscaleIp) {
        rows.push(['Tailnet 桥接', bridge ? `${n.tailscaleIp} ↔ ${bridge.meshName}` : n.tailscaleIp]);
      }
      tipData[id] = {
        title: n.name || 'VPS 节点',
        tag: String(n.region || 'EDGE').toUpperCase(),
        meta: n.domain || 'Cloud Proxy Egress',
        rows,
        foot: '点击进入 VPS 节点与探针 →',
      };
    });

    meshLayout.forEach(({ node: n, id, bridgedVps }) => {
      const rows = [
        ['状态', n.online ? '在线' : '离线'],
        ['Tailscale IP', n.ip || '—'],
      ];
      if (n.routes?.length) rows.push(['已批路由', n.routes.join(', ')]);
      if (n.pendingRoutes?.length) rows.push(['待审路由', n.pendingRoutes.join(', ')]);
      if (bridgedVps) rows.push(['云边桥接', `直连 VPS ${bridgedVps.node.name}`]);
      tipData[id] = {
        title: n.name || 'Mesh 节点',
        tag: n.routes?.length ? 'SUBNET GW' : bridgedVps ? 'CLOUD MESH' : 'TAILNET',
        meta: n.user ? `用户 ${n.user}` : 'WireGuard Peer',
        rows,
        foot: '点击进入 Headscale 私有组网 →',
      };
    });

    // Apply Plane Focus
    const applyPlane = (plane) => {
      activePlane = plane;
      stage.setAttribute('data-active-plane', plane);
      stage.querySelectorAll('.topo-plane-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-plane') === plane);
      });
      svgEl.querySelectorAll('.topo-el').forEach((el) => {
        if (plane === 'all') {
          el.classList.remove('topo-dimmed');
          return;
        }
        const planes = (el.getAttribute('data-planes') || '').split(/\s+/).filter(Boolean);
        el.classList.toggle('topo-dimmed', !planes.includes(plane));
      });
    };

    applyPlane(activePlane);

    // Sync SVG SMIL pause state
    const syncMotion = () => {
      stage.classList.toggle('is-paused', motionPaused);
      if (typeof svgEl.pauseAnimations === 'function' && typeof svgEl.unpauseAnimations === 'function') {
        try {
          if (motionPaused) svgEl.pauseAnimations();
          else svgEl.unpauseAnimations();
        } catch {
          // ignore
        }
      }
    };
    syncMotion();

    stage.querySelectorAll('.topo-plane-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyPlane(btn.getAttribute('data-plane') || 'all');
      });
    });

    stage.querySelector('[data-action="toggle-motion"]')?.addEventListener('click', () => {
      motionPaused = !motionPaused;
      paint();
    });

    // Hover Path Spotlight Logic
    const clearSpotlight = () => {
      svgEl.classList.remove('is-spotlighting');
      svgEl.querySelectorAll('.is-focused').forEach((el) => el.classList.remove('is-focused'));
      tip.classList.remove('visible');
    };

    const focusNode = (nodeId, clusterId) => {
      svgEl.classList.add('is-spotlighting');
      svgEl.querySelectorAll('.is-focused').forEach((el) => el.classList.remove('is-focused'));

      const focusIds = new Set([nodeId]);
      if (clusterId) focusIds.add(clusterId);

      // Expand connected links and neighbor nodes
      const allLinkEls = Array.from(svgEl.querySelectorAll('.topo-link'));
      allLinkEls.forEach((lnk) => {
        const eps = (lnk.getAttribute('data-endpoints') || '').split(/\s+/).filter(Boolean);
        if (eps.some((ep) => focusIds.has(ep))) {
          lnk.classList.add('is-focused');
          eps.forEach((ep) => focusIds.add(ep));
        }
      });

      // Second pass to capture upstream/downstream hub links for cluster items
      if (clusterId === 'cluster_proxy') {
        focusIds.add('openlucky');
        focusIds.add('browser');
        allLinkEls.forEach((lnk) => {
          if ((lnk.getAttribute('data-planes') || '').includes('proxy')) lnk.classList.add('is-focused');
        });
      } else if (clusterId === 'cluster_vps') {
        focusIds.add('clients');
      } else if (clusterId === 'cluster_mesh') {
        focusIds.add('headscale');
        focusIds.add('clients');
      }

      svgEl.querySelectorAll('.topo-el[data-node-id]').forEach((el) => {
        const id = el.getAttribute('data-node-id');
        const cl = el.getAttribute('data-cluster');
        if (focusIds.has(id) || (nodeId === cl)) {
          el.classList.add('is-focused');
        }
      });
    };

    stage.querySelectorAll('.topo-node[data-node-id]').forEach((g) => {
      const nodeId = g.getAttribute('data-node-id');
      const clusterId = g.getAttribute('data-cluster') || '';
      const view = g.getAttribute('data-view');

      g.addEventListener('click', () => {
        if (view) onNavigate(view);
      });

      g.addEventListener('mouseenter', () => {
        focusNode(nodeId, clusterId);
      });

      g.addEventListener('mousemove', (e) => {
        const info = tipData[nodeId];
        if (!info) return;
        tip.innerHTML = buildTipHtml(info);
        positionTooltip(stage, tip, e);
      });

      g.addEventListener('mouseleave', clearSpotlight);
    });
  };

  paint();
  registerThemeRedraw(containerEl, paint);
}

/* ============================================================================
 * 4. Role-Zoned Interactive Mesh Topology SVG (Used by views/mesh.js)
 *    Ubiquiti UniFi × Tailscale · viewBox 0 0 980 430
 * ============================================================================ */
export function renderMeshTopology(containerEl, nodes = [], opts = {}) {
  if (!containerEl) return;

  let activeFilter = 'all'; // all | online | routes
  let motionPaused = prefersReducedMotion();

  const paint = () => {
    const p = readThemePalette();
    const list = Array.isArray(nodes) ? nodes : [];
    const onSelectNode = typeof opts.onSelectNode === 'function' ? opts.onSelectNode : () => {};
    const controlHost = extractHost(opts.controlUrl) || 'Tailnet DERP Core';

    const W = 980;
    const H = 430;
    const cx = 490;
    const cy = 194;
    const NW = 172;
    const NH = 56;
    const uid = `mesh_${Math.random().toString(36).slice(2, 8)}`;

    const onlineCount = list.filter((n) => n.online).length;
    const hasAnyRoute = (n) =>
      (n.approvedRoutes?.length || 0) > 0 ||
      (n.pendingRoutes?.length || 0) > 0 ||
      Boolean(n.hasExitNode);
    const routeNodeCount = list.filter(hasAnyRoute).length;

    // Smart Role Classification
    const classifyRole = (n) => {
      const hay = [n.givenName, n.name, ...(Array.isArray(n.tags) ? n.tags : [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const explicitGateway = /gateway|net-core|nas|router|openwrt|istore|pve|lan-gateway/.test(hay);
      const explicitCloud = /vps|server|beijing|hong-kong|silicon-valley|tokyo|cloud|edge-vps|tag:vps|tag:server/.test(hay);
      const isMobile = /phone|mobile|iphone|ipad|android|pixel|ios/.test(hay);

      if (explicitGateway) return { zone: 'gateway', roleLabel: '子网网关', icon: 'router', color: p.ok };
      if (explicitCloud) return { zone: 'cloud', roleLabel: '云端节点', icon: 'server', color: p.teal };
      if (hasAnyRoute(n)) return { zone: 'gateway', roleLabel: '子网网关', icon: 'router', color: p.ok };
      return {
        zone: 'client',
        roleLabel: isMobile ? '移动终端' : '工作站',
        icon: isMobile ? 'phone' : 'laptop',
        color: p.accent,
      };
    };

    const gateways = [];
    const clouds = [];
    const clients = [];

    list.forEach((node, idx) => {
      const meta = classifyRole(node);
      const item = { node, idx, ...meta, hasRoute: hasAnyRoute(node) };
      if (meta.zone === 'gateway') gateways.push(item);
      else if (meta.zone === 'cloud') clouds.push(item);
      else clients.push(item);
    });

    // Distribute positions cleanly without overlap
    const spreadY = (count, minY, maxY, centerY) => {
      if (count <= 0) return [];
      if (count === 1) return [centerY];
      if (count === 2) return [centerY - 64, centerY + 64];
      const step = (maxY - minY) / (count - 1);
      return Array.from({ length: count }, (_, i) => minY + i * step);
    };

    const gwYs = spreadY(gateways.length, 82, 294, 188);
    gateways.forEach((item, i) => {
      item.x = 258;
      item.y = gwYs[i];
    });

    const clYs = spreadY(clouds.length, 82, 294, 188);
    clouds.forEach((item, i) => {
      item.x = clouds.length === 3 && i === 1 ? 736 : 722;
      item.y = clYs[i];
    });

    const spreadClientX = (count) => {
      if (count <= 0) return [];
      if (count === 1) return [{ x: 490, y: 356 }];
      if (count === 2) return [{ x: 362, y: 356 }, { x: 618, y: 356 }];
      if (count === 3) return [{ x: 266, y: 356 }, { x: 490, y: 356 }, { x: 714, y: 356 }];
      if (count === 4) return [{ x: 192, y: 356 }, { x: 390, y: 356 }, { x: 588, y: 356 }, { x: 786, y: 356 }];
      const span = 760;
      const start = 110;
      return Array.from({ length: count }, (_, i) => ({
        x: start + (i / (count - 1)) * span,
        y: i % 2 === 0 ? 344 : 374,
      }));
    };

    const cliPos = spreadClientX(clients.length);
    clients.forEach((item, i) => {
      item.x = cliPos[i].x;
      item.y = cliPos[i].y;
    });

    const positioned = [...gateways, ...clouds, ...clients];

    // Build Spoke Tunnels from Coordinator perimeter to Node nearest anchor
    const spokesSvg = positioned
      .map((item) => {
        const { node, idx, zone, x, y, color } = item;
        const isOnline = Boolean(node.online);
        let tx = x;
        let ty = y;
        if (zone === 'gateway') tx = x + NW / 2;
        else if (zone === 'cloud') tx = x - NW / 2;
        else ty = y - NH / 2;

        const dx = tx - cx;
        const dy = ty - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const sx = cx + (dx / dist) * 48;
        const sy = cy + (dy / dist) * 48;

        const c1x = sx + dx * 0.34;
        const c1y = zone === 'client' ? sy + dy * 0.45 : sy;
        const c2x = tx - dx * 0.34;
        const c2y = zone === 'client' ? ty - dy * 0.25 : ty;
        const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`;
        const pathId = `${uid}_spoke_${idx}`;
        const strokeCol = isOnline ? color : p.topoPipe;

        return `
          <g class="topo-el topo-spoke" data-mesh-link="${idx}" data-online="${isOnline ? '1' : '0'}" data-route="${item.hasRoute ? '1' : '0'}">
            ${
              isOnline
                ? `<path d="${d}" stroke="${strokeCol}" stroke-opacity="${p.isDark ? '0.16' : '0.14'}" stroke-width="5.5" fill="none"/>`
                : ''
            }
            <path id="${pathId}" class="topo-link-core" d="${d}" stroke="${strokeCol}" stroke-opacity="${isOnline ? '0.68' : '0.45'}" stroke-width="${isOnline ? '1.8' : '1.3'}" ${isOnline ? '' : 'stroke-dasharray="4 5"'} fill="none"/>
            ${isOnline ? packetOrbMarkup(pathId, strokeCol, 2.8 + (idx % 3) * 0.45, (idx * 0.35) % 1.8, 2.4, motionPaused) : ''}
          </g>
        `;
      })
      .join('');

    // Build P2P WireGuard Arcs between Online Cloud VPS Nodes
    const onlineClouds = clouds.filter((c) => c.node.online);
    const p2pArcs = [];
    for (let i = 0; i < onlineClouds.length - 1; i++) {
      const a = onlineClouds[i];
      const b = onlineClouds[i + 1];
      const ax = a.x + 12;
      const ay = a.y + NH / 2;
      const bx = b.x + 12;
      const by = b.y - NH / 2;
      const ctrlX = Math.max(a.x, b.x) + 64;
      const midY = (ay + by) / 2;
      const d = `M ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${ctrlX.toFixed(1)} ${midY.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
      p2pArcs.push({
        id: `${uid}_p2p_${i}`,
        aIdx: a.idx,
        bIdx: b.idx,
        aRoute: a.hasRoute,
        bRoute: b.hasRoute,
        d,
        lx: ctrlX - 18,
        ly: midY,
      });
    }

    const p2pSvg = p2pArcs
      .map(
        (arc, i) => `
        <g class="topo-el topo-p2p" data-p2p-nodes="${arc.aIdx} ${arc.bIdx}" data-online="1" data-route="${arc.aRoute && arc.bRoute ? '1' : '0'}">
          <path id="${arc.id}" class="topo-link-core topo-bridge-flow" d="${arc.d}" stroke="${p.teal}" stroke-opacity="${p.isDark ? '0.62' : '0.58'}" stroke-width="1.5" fill="none"/>
          <rect x="${(arc.lx - 26).toFixed(1)}" y="${(arc.ly - 9).toFixed(1)}" width="52" height="18" rx="9" fill="${p.topoNodeBg}" stroke="${p.teal}" stroke-opacity="0.42"/>
          <text x="${arc.lx.toFixed(1)}" y="${(arc.ly + 3.2).toFixed(1)}" text-anchor="middle" fill="${p.teal}" font-size="8.2" font-weight="700" font-family="var(--font-mono)">P2P WG</text>
          ${packetOrbMarkup(arc.id, p.teal, 3.4, i * 0.7, 2.0, motionPaused)}
        </g>
      `
      )
      .join('');

    // Build Outward Subnet / Exit Satellite Bubbles for Nodes with Routes
    const satelliteBubblesSvg = positioned
      .map((item) => {
        const { node, idx, zone, x, y } = item;
        const approved = Array.isArray(node.approvedRoutes) ? node.approvedRoutes : [];
        const pending = Array.isArray(node.pendingRoutes) ? node.pendingRoutes : [];
        if (!approved.length && !pending.length && !node.hasExitNode) return '';

        const items = [];
        const approvedLan = approved.filter((r) => !isExitRoute(r));
        const approvedExit = approved.some(isExitRoute) || Boolean(node.exitNodeApproved);
        const pendingLan = pending.filter((r) => !isExitRoute(r));
        const pendingExit = pending.some(isExitRoute) || (Boolean(node.hasExitNode) && !approvedExit);

        approvedLan.forEach((r) => items.push({ text: `LAN ${r}`, approved: true }));
        if (approvedExit) items.push({ text: 'Exit Node', approved: true });
        pendingLan.forEach((r) => items.push({ text: r, approved: false }));
        if (pendingExit) items.push({ text: 'Exit Node', approved: false });

        const shown = items.slice(0, 2);
        if (!shown.length) return '';

        const isLeft = zone === 'gateway';
        const bw = 148;
        const bh = 26;
        const bx = isLeft ? 10 : 822;
        const anchorCardX = isLeft ? x - NW / 2 : x + NW / 2;
        const anchorBubbleX = isLeft ? bx + bw : bx;

        return shown
          .map((sb, sIdx) => {
            const offsetY = shown.length === 1 ? 0 : sIdx === 0 ? -18 : 18;
            const by = y + offsetY - bh / 2;
            const midX = (anchorCardX + anchorBubbleX) / 2;
            const d = `M ${anchorCardX.toFixed(1)} ${y.toFixed(1)} C ${midX.toFixed(1)} ${y.toFixed(1)}, ${midX.toFixed(1)} ${(by + bh / 2).toFixed(1)}, ${anchorBubbleX.toFixed(1)} ${(by + bh / 2).toFixed(1)}`;
            const col = sb.approved ? p.ok : p.warn;
            const labelMax = sb.approved ? 19 : 16;

            return `
              <g class="topo-el topo-satellite" data-mesh-sat="${idx}" data-online="${node.online ? '1' : '0'}" data-route="1">
                <path d="${d}" stroke="${col}" stroke-width="1.6" stroke-opacity="0.82" ${sb.approved ? '' : 'stroke-dasharray="4 3"'} fill="none"/>
                <circle cx="${anchorCardX.toFixed(1)}" cy="${y.toFixed(1)}" r="2.8" fill="${col}"/>
                <rect x="${bx}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="13" fill="${col}" fill-opacity="${p.isDark ? '0.16' : '0.11'}" stroke="${col}" stroke-opacity="${sb.approved ? '0.52' : '0.62'}" ${sb.approved ? '' : 'stroke-dasharray="4 3"'} stroke-width="1.2"/>
                ${
                  sb.approved
                    ? `<circle cx="${bx + 12}" cy="${(by + bh / 2).toFixed(1)}" r="3" fill="${col}"/>
                       <text x="${bx + 21}" y="${(by + bh / 2 + 3.4).toFixed(1)}" fill="${p.isDark ? '#6EE78F' : '#15803D'}" font-size="9.2" font-weight="650" font-family="var(--font-mono)">${esc(trimLabel(sb.text, labelMax))}</text>`
                    : `<rect x="${bx + 6}" y="${(by + 5).toFixed(1)}" width="28" height="16" rx="8" fill="${p.warn}" fill-opacity="${p.isDark ? '0.28' : '0.2'}"/>
                       <text x="${bx + 20}" y="${(by + 15.8).toFixed(1)}" text-anchor="middle" fill="${p.isDark ? '#FFD166' : '#B45309'}" font-size="8.2" font-weight="700" font-family="var(--font-sans)">待审</text>
                       <text x="${bx + 39}" y="${(by + bh / 2 + 3.2).toFixed(1)}" fill="${p.isDark ? '#FFD166' : '#B45309'}" font-size="8.8" font-weight="650" font-family="var(--font-mono)">${esc(trimLabel(sb.text, labelMax))}</text>`
                }
              </g>
            `;
          })
          .join('');
      })
      .join('');

    // Build Role-Zoned Node Cards (172 × 56 — Zero Truncation!)
    const nodeCardsSvg = positioned
      .map((item) => {
        const { node, idx, x, y, icon, color, roleLabel, hasRoute } = item;
        const isOnline = Boolean(node.online);
        const name = String(node.givenName || node.name || `node-${idx + 1}`);
        const ip = node.ipv4 || node.ip || '100.64.x.x';
        const hasPending = (node.pendingRoutes?.length || 0) > 0;
        const strokeCol = !isOnline ? p.borderStrong : hasPending ? p.warn : color;
        const iconCol = isOnline ? color : p.textMuted;

        return `
          <g class="topo-el topo-node" data-mesh-idx="${idx}" data-online="${isOnline ? '1' : '0'}" data-route="${hasRoute ? '1' : '0'}" transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})" filter="url(#${uid}_shadow)">
            <rect class="topo-node-box" x="${-NW / 2}" y="${-NH / 2}" width="${NW}" height="${NH}" rx="14" fill="${p.topoNodeBg}" stroke="${strokeCol}" stroke-opacity="${isOnline ? '0.55' : '0.65'}" stroke-width="1.3"/>
            <!-- Pastel Role Icon Tile -->
            <rect x="${-NW / 2 + 9}" y="-15" width="30" height="30" rx="9" fill="${iconCol}" fill-opacity="${isOnline ? (p.isDark ? '0.2' : '0.12') : '0.1'}"/>
            ${svgIconMarkup(icon, iconCol, -NW / 2 + 16.5, -7.5, 15)}
            <!-- Node Name & Tailscale IP (122px clear width) -->
            <text x="${-NW / 2 + 47}" y="-4" fill="${isOnline ? p.textPrimary : p.textSecondary}" font-size="11.5" font-weight="650" font-family="var(--font-sans)">${esc(trimLabel(name, 16))}</text>
            <text x="${-NW / 2 + 47}" y="13" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">${esc(ip)}</text>
            <!-- Status Dot + Role Micro-Indicator -->
            ${
              isOnline
                ? `<circle cx="${NW / 2 - 14}" cy="-13" r="6.5" fill="${p.ok}" fill-opacity="0.2" class="topo-pulse-ring"/>
                   <circle cx="${NW / 2 - 14}" cy="-13" r="3.4" fill="${p.ok}"/>`
                : `<circle cx="${NW / 2 - 14}" cy="-13" r="3.4" fill="${p.textMuted}" fill-opacity="0.55"/>`
            }
            <text x="${NW / 2 - 10}" y="13" text-anchor="end" fill="${isOnline ? iconCol : p.textMuted}" font-size="8.4" font-weight="600" font-family="var(--font-sans)" opacity="0.88">${esc(isOnline ? roleLabel : '离线')}</text>
          </g>
        `;
      })
      .join('');

    const hostPillW = Math.min(186, Math.max(108, controlHost.length * 6.4 + 22));
    const pauseIcon = motionPaused
      ? `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg><span>已暂停</span>`
      : `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.2" height="16" rx="1.2"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.2"/></svg><span>动效中</span>`;

    containerEl.innerHTML = `
      <div class="topology-stage ${motionPaused ? 'is-paused' : ''}" id="${uid}_stage" style="min-height:360px;">
        <div class="topo-toolbar">
          <div class="topo-plane-pills" role="tablist" aria-label="Mesh 节点筛选">
            <button type="button" class="topo-plane-btn ${activeFilter === 'all' ? 'active' : ''}" data-mesh-topo-filter="all">
              <span>全部节点</span>
              <span class="topo-plane-cnt">${list.length}</span>
            </button>
            <button type="button" class="topo-plane-btn ${activeFilter === 'online' ? 'active' : ''}" data-mesh-topo-filter="online">
              <span class="topo-plane-dot" style="background:var(--ok);"></span>
              <span>仅在线</span>
              <span class="topo-plane-cnt">${onlineCount}</span>
            </button>
            <button type="button" class="topo-plane-btn ${activeFilter === 'routes' ? 'active' : ''}" data-mesh-topo-filter="routes">
              <span class="topo-plane-dot" style="background:var(--warn);"></span>
              <span>含子网 / 出口路由</span>
              <span class="topo-plane-cnt">${routeNodeCount}</span>
            </button>
          </div>
          <div class="topo-toolbar-right">
            <div class="topo-legend" aria-label="节点角色图例">
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--accent);"></span>协调中心</span>
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--ok);"></span>子网网关</span>
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--teal);"></span>云端节点</span>
              <span class="topo-legend-item"><span class="topo-legend-swatch" style="background:var(--text-muted);"></span>个人终端</span>
              <span class="topo-legend-item" style="color:var(--teal-text);"><span class="topo-legend-dash" style="color:var(--teal);"></span>P2P 互联</span>
            </div>
            <button type="button" class="topo-motion-btn" data-action="toggle-mesh-motion" title="切换拓扑流光动效">
              ${pauseIcon}
            </button>
          </div>
        </div>

        <div class="topo-svg-wrap">
          <svg class="topo-svg" id="${uid}_svg" viewBox="0 0 ${W} ${H}" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="${uid}_dots" width="22" height="22" patternUnits="userSpaceOnUse">
                <circle cx="11" cy="11" r="1" fill="${p.topoGrid}" opacity="2.2"/>
              </pattern>
              <radialGradient id="${uid}_radarGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="${p.accent}" stop-opacity="${p.isDark ? '0.22' : '0.13'}"/>
                <stop offset="60%" stop-color="${p.accent}" stop-opacity="${p.isDark ? '0.06' : '0.04'}"/>
                <stop offset="100%" stop-color="${p.accent}" stop-opacity="0"/>
              </radialGradient>
              <filter id="${uid}_shadow" x="-16%" y="-18%" width="132%" height="142%">
                <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="${p.topoShadow}" flood-opacity="1"/>
              </filter>
            </defs>

            <rect width="${W}" height="${H}" fill="url(#${uid}_dots)"/>

            <!-- Concentric Soft Radar Rings -->
            <circle cx="${cx}" cy="${cy}" r="168" fill="url(#${uid}_radarGlow)"/>
            <circle cx="${cx}" cy="${cy}" r="144" stroke="${p.accent}" stroke-opacity="0.1" stroke-dasharray="3 7"/>
            <circle cx="${cx}" cy="${cy}" r="98" stroke="${p.accent}" stroke-opacity="0.14" stroke-dasharray="4 6"/>
            <circle cx="${cx}" cy="${cy}" r="66" stroke="${p.accent}" stroke-opacity="0.22"/>

            <!-- Zone Micro-Headers -->
            <text x="20" y="23" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">SUBNET GATEWAYS · 子网路由网关</text>
            <text x="${W - 20}" y="23" text-anchor="end" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">CLOUD VPS · 云端节点</text>
            <text x="${cx}" y="${H - 12}" text-anchor="middle" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" letter-spacing="0.6">PERSONAL ENDPOINTS · 个人工作站与移动终端</text>

            <!-- Tunnels, P2P Arcs & Outward Subnet Satellite Bubbles -->
            ${spokesSvg}
            ${p2pSvg}
            ${satelliteBubblesSvg}

            <!-- Center Headscale Coordinator & DERP Core -->
            <g class="topo-el is-hub" transform="translate(${cx}, ${cy})" filter="url(#${uid}_shadow)">
              <circle r="54" fill="${p.accent}" fill-opacity="${p.isDark ? '0.11' : '0.07'}" stroke="${p.accent}" stroke-opacity="0.3" stroke-width="1.3"/>
              <circle r="49" fill="none" stroke="${p.accent}" stroke-opacity="0.45" stroke-width="1.5" class="topo-pulse-ring"/>
              <circle r="44" fill="${p.topoNodeBg}" stroke="${p.accent}" stroke-width="2"/>
              ${svgIconMarkup('mesh', p.accent, -9, -31, 18)}
              <text x="0" y="6" text-anchor="middle" fill="${p.accent}" font-size="10.2" font-weight="750" font-family="var(--font-mono)" letter-spacing="0.4">HEADSCALE</text>
              <text x="0" y="20" text-anchor="middle" fill="${onlineCount > 0 ? p.ok : p.textMuted}" font-size="8.8" font-weight="700" font-family="var(--font-mono)">${onlineCount}/${list.length} ONLINE</text>
              <!-- Compact Control Domain Capsule -->
              <rect x="${(-hostPillW / 2).toFixed(1)}" y="52" width="${hostPillW.toFixed(1)}" height="21" rx="10.5" fill="${p.topoNodeBg}" stroke="${p.borderStrong}" stroke-width="1"/>
              <text x="0" y="65.8" text-anchor="middle" fill="${p.textSecondary}" font-size="9.2" font-weight="600" font-family="var(--font-mono)">${esc(trimLabel(controlHost, 24))}</text>
            </g>

            <!-- Role-Zoned Node Cards -->
            ${nodeCardsSvg}
          </svg>
          <div class="topo-tooltip" id="${uid}_tip"></div>
        </div>
      </div>
    `;

    const stage = containerEl.querySelector(`#${uid}_stage`);
    const svgEl = containerEl.querySelector(`#${uid}_svg`);
    const tip = containerEl.querySelector(`#${uid}_tip`);

    const applyFilter = (flt) => {
      activeFilter = flt;
      stage.querySelectorAll('[data-mesh-topo-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-mesh-topo-filter') === flt);
      });
      svgEl.querySelectorAll('.topo-el:not(.is-hub)').forEach((el) => {
        if (flt === 'all') {
          el.classList.remove('topo-dimmed');
          return;
        }
        const isOnline = el.getAttribute('data-online') === '1';
        const isRoute = el.getAttribute('data-route') === '1';
        const keep = flt === 'online' ? isOnline : isRoute;
        el.classList.toggle('topo-dimmed', !keep);
      });
    };

    applyFilter(activeFilter);

    const syncMotion = () => {
      stage.classList.toggle('is-paused', motionPaused);
      if (typeof svgEl.pauseAnimations === 'function' && typeof svgEl.unpauseAnimations === 'function') {
        try {
          if (motionPaused) svgEl.pauseAnimations();
          else svgEl.unpauseAnimations();
        } catch {
          // ignore
        }
      }
    };
    syncMotion();

    stage.querySelectorAll('[data-mesh-topo-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyFilter(btn.getAttribute('data-mesh-topo-filter') || 'all');
      });
    });

    stage.querySelector('[data-action="toggle-mesh-motion"]')?.addEventListener('click', () => {
      motionPaused = !motionPaused;
      paint();
    });

    const clearSpotlight = () => {
      svgEl.classList.remove('is-spotlighting');
      svgEl.querySelectorAll('.is-focused').forEach((el) => el.classList.remove('is-focused'));
      tip.classList.remove('visible');
    };

    stage.querySelectorAll('[data-mesh-idx]').forEach((el) => {
      const idx = Number(el.getAttribute('data-mesh-idx'));
      const item = positioned.find((x) => x.idx === idx);
      const node = item?.node;
      if (!node) return;

      el.addEventListener('click', () => onSelectNode(node));

      el.addEventListener('mouseenter', () => {
        svgEl.classList.add('is-spotlighting');
        svgEl.querySelectorAll('.is-focused').forEach((f) => f.classList.remove('is-focused'));
        el.classList.add('is-focused');
        svgEl.querySelector('.is-hub')?.classList.add('is-focused');
        svgEl.querySelectorAll(`[data-mesh-link="${idx}"], [data-mesh-sat="${idx}"]`).forEach((x) => x.classList.add('is-focused'));
        svgEl.querySelectorAll('[data-p2p-nodes]').forEach((arc) => {
          const peers = (arc.getAttribute('data-p2p-nodes') || '').split(/\s+/);
          if (peers.includes(String(idx))) {
            arc.classList.add('is-focused');
            peers.forEach((peerIdx) => {
              svgEl.querySelector(`[data-mesh-idx="${peerIdx}"]`)?.classList.add('is-focused');
            });
          }
        });
      });

      el.addEventListener('mousemove', (e) => {
        const approved = Array.isArray(node.approvedRoutes) ? node.approvedRoutes : [];
        const pending = Array.isArray(node.pendingRoutes) ? node.pendingRoutes : [];
        const tags = Array.isArray(node.tags) ? node.tags : [];
        const rows = [
          ['在线状态', node.online ? '在线 · WireGuard 就绪' : '离线'],
          ['所属用户', node.user || 'default'],
        ];
        if (approved.length) rows.push(['已批路由', approved.join(', ')]);
        if (pending.length) rows.push(['待审路由', pending.join(', ')]);
        if (tags.length) rows.push(['ACL 标签', tags.join(', ')]);
        tip.innerHTML = buildTipHtml({
          title: node.givenName || node.name,
          tag: item.roleLabel,
          meta: node.ipv4 || node.ip || '—',
          rows,
          foot: '点击定位设备卡片 / 管理路由 →',
        });
        positionTooltip(stage, tip, e);
      });

      el.addEventListener('mouseleave', clearSpotlight);
    });
  };

  paint();
  registerThemeRedraw(containerEl, paint);
}

/* ============================================================================
 * 5. Rolling Count-Up Numbers & Staggered Reveal (420ms Snappy Rhythm)
 * ============================================================================ */
export function animateCountUps(rootEl = document) {
  if (!rootEl) return;
  const targets = rootEl.querySelectorAll('[data-countup]');
  const reduced = prefersReducedMotion();
  const duration = 420;

  targets.forEach((el) => {
    if (el.dataset.counted === '1') return;
    const end = Number(el.getAttribute('data-countup'));
    if (!Number.isFinite(end)) return;
    el.dataset.counted = '1';

    const decimals = Number(el.getAttribute('data-decimals') || 0);
    const prefix = el.getAttribute('data-prefix') || '';
    const suffix = el.getAttribute('data-suffix') || '';
    const format = el.getAttribute('data-format') || '';

    const renderFinal = () => {
      if (format === 'bytes') {
        el.textContent = fmtBytes(end);
      } else {
        el.textContent = `${prefix}${decimals > 0 ? end.toFixed(decimals) : Math.round(end)}${suffix}`;
      }
    };

    if (reduced) {
      renderFinal();
      return;
    }

    const startTime = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = end * eased;
      if (format === 'bytes') {
        el.textContent = fmtBytes(val);
      } else {
        const formatted = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
        el.textContent = `${prefix}${formatted}${suffix}`;
      }
      if (p < 1) {
        requestAnimationFrame(step);
      } else {
        renderFinal();
      }
    };
    requestAnimationFrame(step);
  });
}

export function staggerReveal(rootEl = document) {
  if (!rootEl) return;
  const items = rootEl.querySelectorAll('.reveal-item:not(.revealed)');
  const reduced = prefersReducedMotion();

  items.forEach((el, idx) => {
    if (reduced) {
      el.classList.add('revealed');
      return;
    }
    setTimeout(() => {
      el.classList.add('revealed');
    }, Math.min(idx * 42, 260));
  });
}
