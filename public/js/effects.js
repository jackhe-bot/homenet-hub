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
 * 3. Dual-Theme Apple Bento Architecture Topology SVG (Overview)
 * ============================================================================ */
export function renderArchitectureTopology(containerEl, topology = {}, opts = {}) {
  if (!containerEl) return;

  const paint = () => {
    const p = readThemePalette();
    const reduced = prefersReducedMotion();
    const vpsNodes = Array.isArray(topology?.vpsNodes) ? topology.vpsNodes : [];
    const meshNodes = Array.isArray(topology?.meshNodes) ? topology.meshNodes : [];
    const proxyCount = Number(topology?.proxyCount || 0);
    const certCount = Number(topology?.certCount || 0);
    const onlineVps = vpsNodes.filter((n) => n.status === 'online').length;
    const onlineMesh = meshNodes.filter((n) => n.online).length;
    const onNavigate = typeof opts.onNavigate === 'function' ? opts.onNavigate : () => {};

    const vpsPreview = vpsNodes.slice(0, 3);
    const meshPreview = meshNodes.slice(0, 3);
    const uid = `arch_${Math.random().toString(36).slice(2, 8)}`;

    const vpsChipsSvg = vpsPreview.map((n, idx) => {
      const y = 132 + idx * 34;
      const isOk = n.status === 'online';
      const color = isOk ? p.ok : p.danger;
      return `
        <g>
          <rect x="572" y="${y}" width="184" height="27" rx="9" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
          <circle cx="585" cy="${y + 13.5}" r="3.4" fill="${color}"/>
          <text x="596" y="${y + 17}" fill="${p.textPrimary}" font-size="10.5" font-weight="500" font-family="var(--font-sans)">${esc((n.name || n.region || 'Node').slice(0, 14))}</text>
          <text x="746" y="${y + 17}" text-anchor="end" fill="${p.accent}" font-size="10" font-weight="600" font-family="var(--font-mono)">${esc(fmtLatency(n.latencyMs))}</text>
        </g>
      `;
    }).join('');

    const meshChipsSvg = meshPreview.map((n, idx) => {
      const y = 132 + idx * 34;
      const color = n.online ? p.ok : p.textMuted;
      return `
        <g>
          <rect x="852" y="${y}" width="184" height="27" rx="9" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
          <circle cx="865" cy="${y + 13.5}" r="3.4" fill="${color}"/>
          <text x="876" y="${y + 17}" fill="${p.textPrimary}" font-size="10.5" font-weight="500" font-family="var(--font-sans)">${esc((n.name || 'peer').slice(0, 13))}</text>
          <text x="1026" y="${y + 17}" text-anchor="end" fill="${p.textSecondary}" font-size="9.5" font-family="var(--font-mono)">${esc(n.ip || '100.64.x.x')}</text>
        </g>
      `;
    }).join('');

    const pulseAnim = reduced ? '' : `<animate attributeName="opacity" values="1;0.35;1" dur="2.2s" repeatCount="indefinite"/>`;
    const rPulseAnim = reduced ? '' : `<animate attributeName="r" values="4.2;5.3;4.2" dur="2.4s" repeatCount="indefinite"/>`;

    containerEl.innerHTML = `
      <div class="topology-stage" id="${uid}_stage">
        <svg viewBox="0 0 1080 308" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="${uid}_dots" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="12" cy="12" r="1" fill="${p.topoGrid}" opacity="2.2"/>
            </pattern>
            <linearGradient id="${uid}_beamBlue" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="${p.accent}" stop-opacity="0.22"/>
              <stop offset="50%" stop-color="${p.accent}" stop-opacity="0.95"/>
              <stop offset="100%" stop-color="${p.teal}" stop-opacity="0.25"/>
            </linearGradient>
            <linearGradient id="${uid}_beamOk" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="${p.ok}" stop-opacity="0.25"/>
              <stop offset="50%" stop-color="${p.ok}" stop-opacity="0.95"/>
              <stop offset="100%" stop-color="${p.teal}" stop-opacity="0.25"/>
            </linearGradient>
            <filter id="${uid}_cardShadow" x="-12%" y="-12%" width="124%" height="132%">
              <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="${p.topoShadow}" flood-opacity="1"/>
            </filter>
          </defs>

          <rect width="1080" height="308" fill="url(#${uid}_dots)"/>

          <!-- Subtle Top Telemetry Header -->
          <text x="28" y="31" fill="${p.textMuted}" font-size="10.5" font-weight="500" font-family="var(--font-mono)" letter-spacing="0.8">LIVE ARCHITECTURE DATAFLOW · 点击任意节点进入模块</text>
          <g transform="translate(886, 15)">
            <rect x="0" y="0" width="168" height="24" rx="12" fill="${p.topoNodeBg}" stroke="${p.border}"/>
            <circle cx="14" cy="12" r="3.4" fill="${p.ok}">${pulseAnim}</circle>
            <text x="26" y="15.5" fill="${p.textSecondary}" font-size="10" font-weight="600" font-family="var(--font-mono)">MESH &amp; EDGE SYNCED</text>
          </g>

          <!-- Smooth Bezier Connectors -->
          <path d="M 208 158 C 232 158, 250 158, 274 158" stroke="${p.topoPipe}" stroke-width="2.2"/>
          <path d="M 488 158 C 512 158, 530 158, 554 158" stroke="${p.topoPipe}" stroke-width="2.2"/>
          <path d="M 772 154 C 796 154, 812 154, 836 154" stroke="${p.topoPipe}" stroke-width="2.2"/>
          <path d="M 772 174 C 796 174, 812 174, 836 174" stroke="${p.topoPipe}" stroke-width="1.6" stroke-opacity="0.7"/>

          <!-- Animated Data Flow Beams -->
          <path d="M 208 158 C 232 158, 250 158, 274 158" stroke="url(#${uid}_beamBlue)" stroke-width="2.6" stroke-linecap="round" class="topo-beam"/>
          <path d="M 488 158 C 512 158, 530 158, 554 158" stroke="url(#${uid}_beamBlue)" stroke-width="2.6" stroke-linecap="round" class="topo-beam"/>
          <path d="M 772 154 C 796 154, 812 154, 836 154" stroke="url(#${uid}_beamBlue)" stroke-width="2.6" stroke-linecap="round" class="topo-beam"/>
          <path d="M 836 174 C 812 174, 796 174, 772 174" stroke="url(#${uid}_beamOk)" stroke-width="2" stroke-linecap="round" class="topo-beam-slow"/>

          <!-- Link Protocol Pill Captions -->
          <g transform="translate(211, 134)">
            <rect x="0" y="0" width="60" height="17" rx="8.5" fill="${p.topoNodeBg}" stroke="${p.border}"/>
            <text x="30" y="11.5" text-anchor="middle" fill="${p.textMuted}" font-size="8.5" font-weight="600" font-family="var(--font-mono)">HTTPS</text>
          </g>
          <g transform="translate(491, 134)">
            <rect x="0" y="0" width="60" height="17" rx="8.5" fill="${p.topoNodeBg}" stroke="${p.border}"/>
            <text x="30" y="11.5" text-anchor="middle" fill="${p.textMuted}" font-size="8.5" font-weight="600" font-family="var(--font-mono)">PROXY</text>
          </g>
          <g transform="translate(774, 130)">
            <rect x="0" y="0" width="60" height="17" rx="8.5" fill="${p.topoNodeBg}" stroke="${p.border}"/>
            <text x="30" y="11.5" text-anchor="middle" fill="${p.textMuted}" font-size="8.5" font-weight="600" font-family="var(--font-mono)">WG MESH</text>
          </g>

          <!-- STAGE 1: Public / Endpoints -->
          <g class="topo-node" data-node="clients" data-view="vps-sub" filter="url(#${uid}_cardShadow)">
            <rect class="topo-node-box" x="26" y="68" width="182" height="186" rx="16" fill="${p.topoNodeBg}" stroke="${p.border}" stroke-width="1.2"/>
            <rect x="42" y="84" width="28" height="28" rx="9" fill="${p.accent}" fill-opacity="0.14"/>
            <circle cx="56" cy="98" r="4.5" fill="${p.accent}"/>
            <text x="79" y="96" fill="${p.textPrimary}" font-size="12.5" font-weight="600">公网 / 终端</text>
            <text x="79" y="110" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">ENDPOINTS</text>

            <rect x="40" y="128" width="154" height="36" rx="10" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
            <text x="51" y="150" fill="${p.textSecondary}" font-size="11" font-weight="500">Clash / Mihomo 订阅</text>

            <rect x="40" y="172" width="154" height="36" rx="10" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
            <text x="51" y="194" fill="${p.textSecondary}" font-size="11" font-weight="500">HTTPS 服务访问入口</text>

            <text x="42" y="236" fill="${p.accent}" font-size="10.5" font-weight="600" font-family="var(--font-sans)">管理订阅分发 →</text>
          </g>

          <!-- STAGE 2: OpenLucky Gateway & Certificates -->
          <g class="topo-node" data-node="openlucky" data-view="openlucky" filter="url(#${uid}_cardShadow)">
            <rect class="topo-node-box" x="274" y="60" width="214" height="202" rx="16" fill="${p.topoNodeBg}" stroke="${p.indigo}" stroke-opacity="0.32" stroke-width="1.3"/>
            <rect x="290" y="78" width="30" height="30" rx="10" fill="${p.indigo}" fill-opacity="0.14"/>
            <circle cx="305" cy="93" r="4.5" fill="${p.indigo}">${rPulseAnim}</circle>
            <text x="329" y="91" fill="${p.textPrimary}" font-size="13" font-weight="600">OpenLucky 网关</text>
            <text x="329" y="106" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">DUAL REVERSE PROXY</text>

            <rect x="290" y="124" width="182" height="46" rx="12" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
            <text x="303" y="142" fill="${p.textMuted}" font-size="10">活跃反代规则</text>
            <text x="303" y="161" fill="${p.textPrimary}" font-size="15.5" font-weight="700" font-family="var(--font-mono)">${proxyCount} <tspan font-size="10" font-weight="500" fill="${p.textMuted}">RULES</tspan></text>

            <rect x="290" y="178" width="182" height="46" rx="12" fill="${p.topoNodeSubBg}" stroke="${p.border}"/>
            <text x="303" y="196" fill="${p.textMuted}" font-size="10">托管 TLS 证书</text>
            <text x="303" y="215" fill="${p.indigo}" font-size="15.5" font-weight="700" font-family="var(--font-mono)">${certCount} <tspan font-size="10" font-weight="500" fill="${p.textMuted}">CERTS</tspan></text>

            <text x="292" y="246" fill="${p.indigo}" font-size="10.5" font-weight="600" font-family="var(--font-sans)">进入反代与证书 →</text>
          </g>

          <!-- STAGE 3: VPS Proxy Node Cluster -->
          <g class="topo-node" data-node="vps" data-view="vps-sub" filter="url(#${uid}_cardShadow)">
            <rect class="topo-node-box" x="554" y="60" width="218" height="202" rx="16" fill="${p.topoNodeBg}" stroke="${p.accent}" stroke-opacity="0.32" stroke-width="1.3"/>
            <rect x="572" y="78" width="30" height="30" rx="10" fill="${p.accent}" fill-opacity="0.14"/>
            <circle cx="587" cy="93" r="4.5" fill="${onlineVps > 0 ? p.ok : p.warn}"/>
            <text x="611" y="91" fill="${p.textPrimary}" font-size="13" font-weight="600">VPS 代理集群</text>
            <text x="611" y="106" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">${onlineVps}/${vpsNodes.length} ONLINE</text>
            ${vpsChipsSvg || `<text x="574" y="168" fill="${p.textMuted}" font-size="11">尚未添加 VPS 节点</text>`}
            <text x="574" y="246" fill="${p.accent}" font-size="10.5" font-weight="600" font-family="var(--font-sans)">管理节点与探针 →</text>
          </g>

          <!-- STAGE 4: Headscale Mesh -->
          <g class="topo-node" data-node="mesh" data-view="mesh" filter="url(#${uid}_cardShadow)">
            <rect class="topo-node-box" x="836" y="60" width="218" height="202" rx="16" fill="${p.topoNodeBg}" stroke="${p.ok}" stroke-opacity="0.34" stroke-width="1.3"/>
            <rect x="852" y="78" width="30" height="30" rx="10" fill="${p.ok}" fill-opacity="0.15"/>
            <circle cx="867" cy="93" r="4.5" fill="${onlineMesh > 0 ? p.ok : p.textMuted}">${rPulseAnim}</circle>
            <text x="891" y="91" fill="${p.textPrimary}" font-size="13" font-weight="600">Headscale 组网</text>
            <text x="891" y="106" fill="${p.textMuted}" font-size="9.5" font-family="var(--font-mono)">${onlineMesh}/${meshNodes.length} TAILNET</text>
            ${meshChipsSvg || `<text x="854" y="168" fill="${p.textMuted}" font-size="11">暂无在线 Mesh 设备</text>`}
            <text x="854" y="246" fill="${p.ok}" font-size="10.5" font-weight="600" font-family="var(--font-sans)">进入私有组网 →</text>
          </g>

          <!-- Subtle Layer Captions -->
          <text x="28" y="290" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" opacity="0.72">01 INGRESS</text>
          <text x="276" y="290" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" opacity="0.72">02 EDGE GATEWAY</text>
          <text x="556" y="290" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" opacity="0.72">03 EGRESS CLUSTER</text>
          <text x="838" y="290" fill="${p.textMuted}" font-size="9.5" font-weight="600" font-family="var(--font-mono)" opacity="0.72">04 PRIVATE MESH</text>
        </svg>
        <div class="topo-tooltip" id="${uid}_tip"></div>
      </div>
    `;

    const stage = containerEl.querySelector(`#${uid}_stage`);
    const tip = containerEl.querySelector(`#${uid}_tip`);

    const detailsMap = {
      clients: {
        title: '公网终端与订阅客户端',
        meta: 'Clash Verge Rev / Mihomo / HTTPS 浏览器',
        lines: [
          '通过独立分享页 /sub/:token 获取权威 YAML 配置',
          '支持 Subscription-Userinfo 实时剩余流量响应头',
        ],
      },
      openlucky: {
        title: 'OpenLucky 反向代理网关',
        meta: `${proxyCount} 条活跃规则 · ${certCount} 张托管证书`,
        lines: [
          '支持默认公网与内网 Home 双监听配对同步',
          '每次写操作自动生成配置备份快照',
        ],
      },
      vps: {
        title: 'VPS 代理节点集群',
        meta: `${onlineVps}/${vpsNodes.length} 节点在线`,
        lines: vpsNodes.slice(0, 3).map((n) => `${n.name} (${n.region || 'EDGE'}) · ${fmtLatency(n.latencyMs)} · 配额 ${Math.round(n.usedPct || 0)}%`),
      },
      mesh: {
        title: 'Headscale / Tailscale 私有组网',
        meta: `${onlineMesh}/${meshNodes.length} 设备在线`,
        lines: meshNodes.slice(0, 3).map((n) => `${n.name} · ${n.ip || '100.64.x.x'} · ${n.online ? '在线' : '离线'}`),
      },
    };

    stage.querySelectorAll('.topo-node').forEach((g) => {
      const key = g.getAttribute('data-node');
      const view = g.getAttribute('data-view');

      g.addEventListener('click', () => {
        if (view) onNavigate(view);
      });

      g.addEventListener('mousemove', (e) => {
        const info = detailsMap[key];
        if (!info) return;
        tip.innerHTML = `
          <div style="font-weight:600;font-size:12.5px;color:var(--text-primary);">${esc(info.title)}</div>
          <div class="mono" style="font-size:10.5px;color:var(--accent);margin-top:2px;">${esc(info.meta)}</div>
          <div style="margin-top:8px;padding-top:7px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:4px;">
            ${(info.lines.length ? info.lines : ['点击跳转至模块详情']).map((l) => `<div style="font-size:11.5px;color:var(--text-secondary);">· ${esc(l)}</div>`).join('')}
          </div>
        `;
        const rect = stage.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const left = x > rect.width * 0.65 ? Math.max(10, x - 264) : Math.min(rect.width - 264, x + 16);
        const top = Math.max(10, Math.min(rect.height - 130, y - 20));
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
        tip.classList.add('visible');
      });

      g.addEventListener('mouseleave', () => {
        tip.classList.remove('visible');
      });
    });
  };

  paint();
  registerThemeRedraw(containerEl, paint);
}

/* ============================================================================
 * 4. Interactive Radial Mesh Topology SVG (Used by views/mesh.js)
 * ============================================================================ */
export function renderMeshTopology(containerEl, nodes = [], opts = {}) {
  if (!containerEl) return;

  const paint = () => {
    const p = readThemePalette();
    const reduced = prefersReducedMotion();
    const list = Array.isArray(nodes) ? nodes : [];
    const onSelectNode = typeof opts.onSelectNode === 'function' ? opts.onSelectNode : () => {};
    const W = 900;
    const H = 350;
    const cx = W / 2;
    const cy = H / 2;
    const rx = Math.min(320, Math.max(210, 178 + list.length * 16));
    const ry = 122;
    const uid = `mesh_${Math.random().toString(36).slice(2, 8)}`;

    const positioned = list.map((node, i) => {
      const angle = (i / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
      return {
        node,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      };
    });

    const spokes = positioned.map(({ node, x, y }) => {
      const mx = (cx + x) / 2;
      const my = (cy + y) / 2 - 12;
      const pathD = `M ${cx} ${cy} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
      return `
        <path d="${pathD}" stroke="${node.online ? p.accent : p.topoPipe}" stroke-opacity="${node.online ? '0.24' : '0.45'}" stroke-width="1.6" fill="none"/>
        ${node.online ? `<path d="${pathD}" stroke="${p.accent}" stroke-width="1.9" stroke-linecap="round" fill="none" class="topo-beam-slow" opacity="0.82"/>` : ''}
      `;
    }).join('');

    const nodeEls = positioned.map(({ node, x, y }, idx) => {
      const isOnline = Boolean(node.online);
      const hasRoute = (node.approvedRoutes?.length || 0) > 0 || node.exitNodeApproved;
      const stroke = isOnline ? (hasRoute ? p.accent : p.ok) : p.borderStrong;
      const label = String(node.givenName || node.name || `node-${idx + 1}`).slice(0, 14);
      const ip = node.ipv4 || node.ip || '';
      return `
        <g class="topo-node" data-mesh-idx="${idx}" transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})" filter="url(#${uid}_shadow)">
          <rect class="topo-node-box" x="-68" y="-25" width="136" height="50" rx="14" fill="${p.topoNodeBg}" stroke="${stroke}" stroke-opacity="${isOnline ? '0.6' : '0.9'}" stroke-width="1.3"/>
          <circle cx="-51" cy="-5" r="3.6" fill="${isOnline ? p.ok : p.textMuted}"/>
          <text x="-40" y="-1.5" fill="${p.textPrimary}" font-size="11.5" font-weight="600">${esc(label)}</text>
          <text x="-51" y="14" fill="${p.textSecondary}" font-size="9.5" font-family="var(--font-mono)">${esc(ip)}</text>
          ${hasRoute ? `<circle cx="54" cy="-11" r="3.8" fill="${p.accent}"/>` : ''}
        </g>
      `;
    }).join('');

    const hubAnim = reduced ? '' : `<animate attributeName="stroke-opacity" values="0.45;1;0.45" dur="2.6s" repeatCount="indefinite"/>`;

    containerEl.innerHTML = `
      <div class="topology-stage" id="${uid}_stage" style="min-height:330px;">
        <svg viewBox="0 0 ${W} ${H}" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <filter id="${uid}_shadow" x="-16%" y="-16%" width="132%" height="140%">
              <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="${p.topoShadow}" flood-opacity="1"/>
            </filter>
          </defs>
          <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" stroke="${p.accent}" stroke-opacity="0.16" stroke-dasharray="4 7"/>
          ${spokes}
          <!-- Center Headscale Coordinator -->
          <g transform="translate(${cx}, ${cy})" filter="url(#${uid}_shadow)">
            <circle r="48" fill="${p.accent}" fill-opacity="0.08" stroke="${p.accent}" stroke-opacity="0.28" stroke-width="1.4"/>
            <circle r="34" fill="${p.topoNodeBg}" stroke="${p.accent}" stroke-width="2">
              ${hubAnim}
            </circle>
            <text x="0" y="-2" text-anchor="middle" fill="${p.accent}" font-size="10.5" font-weight="700" font-family="var(--font-mono)">HEADSCALE</text>
            <text x="0" y="13" text-anchor="middle" fill="${p.textSecondary}" font-size="9" font-weight="600" font-family="var(--font-mono)">${list.filter((n) => n.online).length}/${list.length} ONLINE</text>
          </g>
          ${nodeEls}
        </svg>
        <div class="topo-tooltip" id="${uid}_tip"></div>
      </div>
    `;

    const stage = containerEl.querySelector(`#${uid}_stage`);
    const tip = containerEl.querySelector(`#${uid}_tip`);

    stage.querySelectorAll('[data-mesh-idx]').forEach((el) => {
      const idx = Number(el.getAttribute('data-mesh-idx'));
      const node = list[idx];
      if (!node) return;
      el.addEventListener('click', () => onSelectNode(node));
      el.addEventListener('mousemove', (e) => {
        const routes = [...(node.approvedRoutes || []), ...(node.pendingRoutes || [])];
        tip.innerHTML = `
          <div style="font-weight:600;color:var(--text-primary);">${esc(node.givenName || node.name)}</div>
          <div class="mono" style="font-size:11px;color:var(--accent);margin-top:2px;">${esc(node.ipv4 || node.ip || '—')}</div>
          <div style="font-size:11.5px;color:var(--text-secondary);margin-top:6px;">状态：${node.online ? '在线' : '离线'}${node.user ? ` · 用户 ${esc(node.user)}` : ''}</div>
          ${routes.length ? `<div class="mono" style="font-size:10.5px;color:var(--text-muted);margin-top:4px;">路由：${esc(routes.join(', '))}</div>` : ''}
        `;
        const rect = stage.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        tip.style.left = `${Math.min(rect.width - 236, Math.max(10, x + 14))}px`;
        tip.style.top = `${Math.max(10, y - 16)}px`;
        tip.classList.add('visible');
      });
      el.addEventListener('mouseleave', () => tip.classList.remove('visible'));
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
