/**
 * HomeNet Hub — Proxmox VE (PVE) Virtualization & Native VNC Console View
 * Apple Porcelain (Light) × Apple Graphite (Dark) Bento Design System
 * Strictly CSP-safe (script-src 'self'), zero inline event handlers.
 */

import { apiGet, apiPost, apiPatch, apiDelete } from '../api.js';
import { store } from '../state.js';
import {
  esc,
  safeUrl,
  fmtBytes,
  fmtDate,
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
  sparklineSvg,
  bindSegmentedIndicators,
  bindPopoverMenus,
} from '../components.js';
import { animateCountUps, staggerReveal } from '../effects.js';
import { VncClient } from '../vnc-client.js';

const STORAGE_VIEW_MODE = 'homenet.pve.viewMode';
const STORAGE_ACTIVE_HOST = 'homenet.pve.activeHostId';

const PVE_ACL_EXAMPLE = [
  'pveum role add HomeNetHub -privs "Sys.Audit,VM.Audit,VM.PowerMgmt,VM.Snapshot,VM.Console,Datastore.Audit"',
  "pveum aclmod / -token 'user@pam!homenet' -role HomeNetHub",
].join('\n');

const SNAP_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;

const ICONS = {
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  extLink:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 14L20 4"/><path d="M20 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4"/></svg>',
  cpu:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/></svg>',
  memory:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10v4M10 10v4M14 10v4M18 10v4"/><path d="M6 18v2M10 18v2M14 18v2M18 18v2"/></svg>',
  vm:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2.5"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  lxc:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  storage:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  unlock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>',
  shieldAlert:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
  console:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="15" rx="2.5"/><polyline points="7 9 10.5 11.5 7 14"/><line x1="12.5" y1="14" x2="17" y2="14"/><line x1="8" y1="21" x2="16" y2="21"/></svg>',
  power:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>',
  play:
    '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  reboot:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
  more:
    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  grid:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/></svg>',
  list:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="8" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>',
  camera:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
  fullscreen:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  x:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  bolt:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  server:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="19" height="6.5" rx="2"/><rect x="2.5" y="14" width="19" height="6.5" rx="2"/><circle cx="7" cy="6.75" r="0.9" fill="currentColor"/><circle cx="7" cy="17.25" r="0.9" fill="currentColor"/></svg>',
  spinner:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" style="animation:hnhSpin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
};

const TASK_TYPE_LABELS = {
  qmstart: '启动虚拟机',
  qmshutdown: '优雅关机',
  qmstop: '强制断电',
  qmreboot: '重启虚拟机',
  qmreset: '硬件重置',
  qmsuspend: '挂起虚拟机',
  qmresume: '恢复虚拟机',
  qmsnapshot: '创建快照',
  qmrollback: '回滚快照',
  qmdelsnapshot: '删除快照',
  vzstart: '启动容器',
  vzshutdown: '关闭容器',
  vzstop: '强制停止容器',
  vzreboot: '重启容器',
  vzsnapshot: '容器快照',
  vzrollback: '容器回滚',
  vzdelsnapshot: '删除容器快照',
  vncproxy: 'VNC 控制台会话',
  termproxy: '终端会话',
  vzdump: '备份任务',
  aptupdate: '更新软件源',
  imgcopy: '磁盘镜像同步',
};

const POWER_ACTION_META = {
  start: { label: '开机', danger: false, disruptive: false },
  shutdown: { label: '优雅关机', danger: true, disruptive: true },
  reboot: { label: '重启', danger: true, disruptive: true },
  stop: { label: '强制断电 (Stop)', danger: true, disruptive: true },
  reset: { label: '硬件重置 (Reset)', danger: true, disruptive: true },
  suspend: { label: '挂起 (Suspend)', danger: true, disruptive: true },
  resume: { label: '恢复 (Resume)', danger: false, disruptive: false },
};

/* ============================================================================
 * Formatting & Normalization Helpers
 * ============================================================================ */
function fmtUptime(seconds) {
  const s = Math.floor(Number(seconds) || 0);
  if (s <= 0) return '已关机';
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分`;
  return `${Math.max(1, mins)} 分钟`;
}

function fmtPct(val, digits = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0%';
  const clamped = Math.max(0, Math.min(100, n));
  return `${clamped >= 10 || digits === 0 ? Math.round(clamped) : clamped.toFixed(digits)}%`;
}

function fmtEpoch(ts) {
  if (!ts) return '—';
  const num = Number(ts);
  if (Number.isFinite(num) && num > 0) {
    const ms = num < 1e12 ? num * 1000 : num;
    return fmtDate(new Date(ms).toISOString());
  }
  return fmtDate(ts);
}

function fmtDuration(startTs, endTs) {
  const s = Number(startTs);
  const e = Number(endTs);
  if (!Number.isFinite(s) || s <= 0) return '—';
  if (!Number.isFinite(e) || e <= 0) return '进行中';
  const sec = Math.max(0, Math.round((e < 1e12 ? e : e / 1000) - (s < 1e12 ? s : s / 1000)));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return `${m}m ${r}s`;
}

function pctTone(pct, highIsDanger = true) {
  const n = Number(pct) || 0;
  if (highIsDanger && n >= 90) return 'danger';
  if (n >= 75) return 'warn';
  return 'accent';
}

function extractHostShort(rawUrl) {
  const safe = safeUrl(rawUrl || '');
  if (!safe) return '';
  try {
    const u = new URL(safe);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return '';
  }
}

function withHostQuery(path, hostId) {
  if (!hostId) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}hostId=${encodeURIComponent(String(hostId))}`;
}

function parseProtectedVmidsInput(raw) {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,，;；]+/)
        .map((x) => x.trim())
        .filter((x) => /^\d+$/.test(x))
        .map((x) => Number(x))
    )
  );
}

function formatProtectedVmids(val) {
  if (Array.isArray(val)) return val.map((x) => String(x)).join(', ');
  return String(val || '');
}

function parseVmIpMapInput(raw) {
  const out = {};
  String(raw || '')
    .split(/[\n,，;；]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((pair) => {
      const idx = pair.indexOf('=');
      if (idx <= 0) return;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (/^\d+$/.test(k) && v) out[k] = v;
    });
  return out;
}

function formatVmIpMap(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    return Object.entries(val)
      .filter(([k, v]) => k && v)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
  }
  return '';
}

function formatPveVersion(v) {
  if (!v) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') {
    return String(v.version || v.release || '').trim();
  }
  return String(v);
}

function normalizeHost(h) {
  if (!h || typeof h !== 'object') return null;
  const id = String(h.id ?? h.hostId ?? '').trim();
  if (!id) return null;
  const rawIpHints = h.vmIpHints ?? h.vmIpMap;
  return {
    id,
    name: String(h.name || h.label || id).trim(),
    apiUrl: String(h.url || h.apiUrl || h.baseUrl || '').trim(),
    tokenMasked: String(h.tokenMasked || h.maskedToken || h.tokenId || '').trim(),
    hasToken: Boolean(h.hasToken ?? (h.tokenMasked || h.maskedToken || h.tokenId)),
    tlsInsecure: Boolean(h.tlsInsecure),
    publicUrl: String(h.publicUrl || '').trim(),
    protectedVmids: Array.isArray(h.protectedVmids)
      ? h.protectedVmids.map((x) => Number(x)).filter(Number.isFinite)
      : parseProtectedVmidsInput(h.protectedVmids),
    vmIpMap: typeof rawIpHints === 'object' && rawIpHints !== null
      ? rawIpHints
      : parseVmIpMapInput(rawIpHints),
    status: String(h.status || 'configured'),
    source: String(h.source || 'db'),
    readOnly: Boolean(h.readOnly),
  };
}

function modeBadge(mode, status) {
  if (status === 'error') return badgeHtml('连接异常', 'danger');
  if (mode === 'demo' || status === 'demo') return badgeHtml('DEMO 演示模式', 'warn');
  return badgeHtml('LIVE 实时直连', 'ok');
}

function guestStatusMeta(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'running') return { label: '运行中', dot: 'ok ping', badge: 'ok' };
  if (s === 'paused' || s === 'suspended') return { label: '已挂起', dot: 'warn', badge: 'warn' };
  return { label: '已关机', dot: 'muted', badge: 'neutral' };
}

/* ============================================================================
 * Theme-Adaptive RRD Smooth Area Chart (0% - 100% CPU / Memory)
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

function renderRrdChart(hostEl, rrd, fieldKey, { colorVar = '--accent', label = '使用率' } = {}) {
  if (!hostEl) return;
  const data = Array.isArray(rrd) ? rrd : [];
  if (!data.length) {
    hostEl.innerHTML = `<div class="empty-state" style="padding:44px 16px;"><div class="empty-state-desc">暂无近 1 小时 RRD 采样数据</div></div>`;
    return;
  }

  const cs = getComputedStyle(document.documentElement);
  const getV = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  const isDark = document.documentElement.dataset.theme === 'dark';
  const strokeColor = getV(colorVar, isDark ? '#0A84FF' : '#007AFF');
  const gridColor = getV('--chart-grid', isDark ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.075)');
  const axisColor = getV('--chart-axis', '#64748B');
  const dotFill = getV('--chart-dot-fill', isDark ? '#181A20' : '#FFFFFF');

  const W = 560;
  const H = 200;
  const pad = { top: 16, right: 14, bottom: 26, left: 42 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const vals = data.map((d) => Math.max(0, Math.min(100, Number(d?.[fieldKey]) || 0)));
  const xAt = (i) => pad.left + (vals.length === 1 ? plotW / 2 : (i / (vals.length - 1)) * plotW);
  const yAt = (v) => pad.top + plotH - (v / 100) * plotH;

  const pts = vals.map((v, i) => ({ x: xAt(i), y: yAt(v), v, label: data[i]?.label || '' }));
  const linePath = buildSmoothPath(pts);
  const baseY = (pad.top + plotH).toFixed(1);
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;

  const yTicks = [0, 25, 50, 75, 100];
  const gridSvg = yTicks
    .map((tick) => {
      const y = yAt(tick);
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="${gridColor}" stroke-dasharray="${tick === 0 ? 'none' : '3 5'}"/>
        <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${axisColor}" font-size="10" font-family="var(--font-mono)">${tick}%</text>
      `;
    })
    .join('');

  const step = Math.max(1, Math.ceil(data.length / 6));
  const xLabels = data
    .map((d, i) => {
      if (i % step !== 0 && i !== data.length - 1) return '';
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="${axisColor}" font-size="10" font-family="var(--font-mono)">${esc(d.label || '')}</text>`;
    })
    .join('');

  const uid = `pveRrd_${fieldKey}_${Math.random().toString(36).slice(2, 7)}`;

  hostEl.innerHTML = `
    <div class="pve-rrd-stage">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${strokeColor}" stop-opacity="${isDark ? '0.32' : '0.24'}"/>
            <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${gridSvg}
        ${xLabels}
        <path d="${areaPath}" fill="url(#${uid})"/>
        <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <line id="${uid}_cross" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="${strokeColor}" stroke-opacity="0.45" stroke-width="1.2" stroke-dasharray="3 3" opacity="0"/>
        <circle id="${uid}_dot" cx="0" cy="0" r="4.2" fill="${dotFill}" stroke="${strokeColor}" stroke-width="2.2" opacity="0"/>
        <rect id="${uid}_hit" x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>
      </svg>
      <div class="pve-rrd-tip mono" id="${uid}_tip" style="display:none;"></div>
    </div>
  `;

  const hit = hostEl.querySelector(`#${uid}_hit`);
  const cross = hostEl.querySelector(`#${uid}_cross`);
  const dot = hostEl.querySelector(`#${uid}_dot`);
  const tip = hostEl.querySelector(`#${uid}_tip`);

  hit?.addEventListener('mousemove', (e) => {
    const rect = hit.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (pts.length - 1));
    const pt = pts[idx];
    if (!pt) return;
    cross?.setAttribute('x1', pt.x.toFixed(1));
    cross?.setAttribute('x2', pt.x.toFixed(1));
    cross?.setAttribute('opacity', '1');
    dot?.setAttribute('cx', pt.x.toFixed(1));
    dot?.setAttribute('cy', pt.y.toFixed(1));
    dot?.setAttribute('opacity', '1');
    if (tip) {
      tip.style.display = 'block';
      tip.textContent = `${pt.label ? `${pt.label} · ` : ''}${label} ${pt.v.toFixed(1)}%`;
      const leftPct = Math.max(12, Math.min(88, (pt.x / W) * 100));
      tip.style.left = `${leftPct}%`;
    }
  });

  hit?.addEventListener('mouseleave', () => {
    cross?.setAttribute('opacity', '0');
    dot?.setAttribute('opacity', '0');
    if (tip) tip.style.display = 'none';
  });
}

/* ============================================================================
 * Main PVE View Entry Point
 * ============================================================================ */
export async function renderView(containerEl, ctx = {}) {
  let destroyed = false;
  let shellMounted = false;
  let segCleanup = null;
  let searchTimer = null;
  let isComposing = false;
  let activeVncClient = null;
  let activeVncCleanup = null;

  const state = {
    data: null,
    hosts: [],
    activeHostId: localStorage.getItem(STORAGE_ACTIVE_HOST) || '',
    mainTab: 'guests', // guests | storage | tasks
    search: '',
    filter: 'all', // all | running | stopped | protected | qemu | lxc
    taskFilter: 'all', // all | ok | failed | running
    viewMode: localStorage.getItem(STORAGE_VIEW_MODE) === 'table' ? 'table' : 'card',
    loading: true,
    refreshing: false,
    error: null,
    busyGuests: new Set(),
    didInitialAnimate: false,
  };

  containerEl.innerHTML = `${skeletonCardsHtml(4, 'kpi')}${skeletonCardsHtml(6, 'card')}`;

  function rebindSegments(root = containerEl) {
    if (root === containerEl && typeof segCleanup === 'function') {
      segCleanup();
      segCleanup = null;
    }
    const clean = bindSegmentedIndicators(root);
    if (root === containerEl) segCleanup = clean;
  }

  function closeActiveVnc() {
    if (typeof activeVncCleanup === 'function') {
      try {
        activeVncCleanup();
      } catch {
        // ignore
      }
      activeVncCleanup = null;
    }
    if (activeVncClient) {
      try {
        activeVncClient.disconnect();
      } catch {
        // ignore
      }
      activeVncClient = null;
    }
  }

  function syncStoreSummary(data) {
    const s = data?.summary || null;
    const nextApp = { ...(store.get().app || {}) };
    if (data?.publicUrl) nextApp.pvePublicUrl = data.publicUrl;
    store.set({ pveSummary: s, app: nextApp });
  }

  async function fetchHostsSilent() {
    try {
      const res = await apiGet('/api/pve/hosts');
      const rawList = Array.isArray(res) ? res : Array.isArray(res?.hosts) ? res.hosts : [];
      const normalized = rawList.map(normalizeHost).filter(Boolean);
      if (normalized.length > 0 || Array.isArray(res?.hosts) || Array.isArray(res)) {
        state.hosts = normalized;
      }
      return state.hosts;
    } catch {
      return state.hosts;
    }
  }

  async function fetchOverview({ silent = false, showToast = false } = {}) {
    if (!silent) {
      state.loading = true;
      state.error = null;
    }
    state.refreshing = true;
    updateRefreshBtn();

    try {
      const [, overviewRes] = await Promise.all([
        fetchHostsSilent(),
        apiGet(withHostQuery('/api/pve/overview', state.activeHostId)),
      ]);
      if (destroyed) return;

      const data = overviewRes || {
        mode: 'demo',
        status: 'demo',
        publicUrl: '',
        version: '',
        capabilities: { canAudit: true, canPower: false, canSnapshot: false, canConsole: false },
        nodes: [],
        vms: [],
        storages: [],
        rrd: [],
        tasks: [],
        protectedVmids: [],
        summary: {
          nodesTotal: 0,
          nodesOnline: 0,
          vmsTotal: 0,
          vmsRunning: 0,
          lxcTotal: 0,
          lxcRunning: 0,
          cpuPct: 0,
          memUsedBytes: 0,
          memTotalBytes: 0,
          memPct: 0,
          storageTotal: 0,
          storageOffline: 0,
          tasksFailed: 0,
        },
      };

      // Merge hosts if backend also embeds hosts list in overview
      if (Array.isArray(data.hosts) && data.hosts.length > 0 && state.hosts.length === 0) {
        state.hosts = data.hosts.map(normalizeHost).filter(Boolean);
      }
      if (data.activeHostId || data.hostId) {
        const resolved = String(data.activeHostId || data.hostId);
        state.activeHostId = resolved;
        localStorage.setItem(STORAGE_ACTIVE_HOST, resolved);
      } else if (state.hosts.length > 0 && !state.hosts.some((h) => h.id === state.activeHostId)) {
        state.activeHostId = state.hosts[0].id;
        localStorage.setItem(STORAGE_ACTIVE_HOST, state.activeHostId);
      }

      state.data = data;
      state.loading = false;
      state.refreshing = false;
      syncStoreSummary(data);
      renderAll();

      if (showToast) toast('PVE 集群与虚拟机状态已刷新', 'ok');
    } catch (err) {
      if (destroyed) return;
      state.loading = false;
      state.refreshing = false;
      state.error = err?.message || '获取 PVE 集群状态失败';
      shellMounted = false;
      renderError();
    }
  }

  function updateRefreshBtn() {
    const btn = containerEl.querySelector('#btn-pve-refresh');
    if (!btn) return;
    btn.disabled = state.refreshing;
    btn.innerHTML = `${state.refreshing ? ICONS.spinner : ICONS.refresh}<span>${state.refreshing ? '刷新中…' : '刷新状态'}</span>`;
  }

  function renderError() {
    containerEl.innerHTML = `
      <section class="bento-card">
        ${emptyStateHtml({
          title: 'Proxmox VE 数据加载失败',
          desc: state.error,
          actionHtml: `
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="btn-pve-retry">重试连接</button>
              <button type="button" class="btn btn-tonal" id="btn-pve-err-config">配置 PVE 节点</button>
            </div>
          `,
        })}
      </section>
    `;
    containerEl.querySelector('#btn-pve-retry')?.addEventListener('click', () => fetchOverview({ silent: false }));
    containerEl.querySelector('#btn-pve-err-config')?.addEventListener('click', () => openHostConfigDrawer());
  }

  function getCaps() {
    const c = state.data?.capabilities || {};
    return {
      canAudit: c.canAudit !== false,
      canPower: Boolean(c.canPower),
      canSnapshot: Boolean(c.canSnapshot),
      canConsole: Boolean(c.canConsole),
    };
  }

  function getVms() {
    const list = Array.isArray(state.data?.vms) ? state.data.vms : [];
    const protSet = new Set((state.data?.protectedVmids || []).map((x) => Number(x)));
    return list.map((vm) => ({
      ...vm,
      protected: Boolean(vm.protected || protSet.has(Number(vm.vmid))),
    }));
  }

  function getFilteredVms() {
    const vms = getVms();
    const q = state.search.trim().toLowerCase();
    return vms.filter((vm) => {
      const isRunning = String(vm.status || '').toLowerCase() === 'running';
      const type = String(vm.type || 'qemu').toLowerCase();
      if (state.filter === 'running' && !isRunning) return false;
      if (state.filter === 'stopped' && isRunning) return false;
      if (state.filter === 'protected' && !vm.protected) return false;
      if (state.filter === 'qemu' && type !== 'qemu') return false;
      if (state.filter === 'lxc' && type !== 'lxc') return false;

      if (!q) return true;
      const hay = [
        vm.vmid,
        `#${vm.vmid}`,
        vm.name,
        vm.node,
        vm.type,
        vm.ipHint,
        Array.isArray(vm.tags) ? vm.tags.join(' ') : vm.tags,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  /* ==========================================================================
   * Shell Mount & Partial Stage Rendering (Zero IME Disruption)
   * ========================================================================== */
  function mountShell() {
    containerEl.innerHTML = `
      <section class="bento-card" id="pve-header-host"></section>

      <div id="pve-hosts-strip"></div>

      <div id="pve-perm-host"></div>

      <section class="bento-grid-4" id="pve-kpi-host"></section>

      <div class="pve-tabs-bar">
        <div class="seg-control" id="pve-main-tabs" role="tablist" aria-label="PVE 功能视图切换">
          <button type="button" role="tab" class="${state.mainTab === 'guests' ? 'active' : ''}" data-pve-tab="guests" id="pve-tab-btn-guests">虚拟机与容器 (0)</button>
          <button type="button" role="tab" class="${state.mainTab === 'storage' ? 'active' : ''}" data-pve-tab="storage" id="pve-tab-btn-storage">存储池与性能趋势</button>
          <button type="button" role="tab" class="${state.mainTab === 'tasks' ? 'active' : ''}" data-pve-tab="tasks" id="pve-tab-btn-tasks">任务日志 (0)</button>
        </div>
      </div>

      <section id="pve-guests-pane" style="${state.mainTab === 'guests' ? '' : 'display:none;'}">
        <section class="bento-card" style="padding:14px 18px;margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div class="toolbar-group" style="flex:1;min-width:240px;">
              <div class="search-box">
                ${ICONS.search}
                <input id="pve-search" type="search" autocomplete="off" placeholder="搜索 VMID、名称、节点、IP 或标签…" value="${esc(state.search)}" />
              </div>
              <div class="filter-pills">
                ${[
                  ['all', '全部'],
                  ['running', '运行中'],
                  ['stopped', '已关机'],
                  ['protected', '核心保护'],
                  ['qemu', 'QEMU'],
                  ['lxc', 'LXC'],
                ]
                  .map(
                    ([val, label]) =>
                      `<button type="button" class="pill ${state.filter === val ? 'active' : ''}" data-pve-filter="${val}">${esc(label)} <span class="count" data-pf-cnt="${val}">0</span></button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="seg-control" id="pve-view-seg">
              <button type="button" class="${state.viewMode === 'card' ? 'active' : ''}" data-pve-view="card" style="display:inline-flex;align-items:center;gap:5px;">
                ${ICONS.grid} <span>卡片</span>
              </button>
              <button type="button" class="${state.viewMode === 'table' ? 'active' : ''}" data-pve-view="table" style="display:inline-flex;align-items:center;gap:5px;">
                ${ICONS.list} <span>紧凑表</span>
              </button>
            </div>
          </div>
        </section>
        <div id="pve-stage"></div>
      </section>

      <section id="pve-storage-pane" style="${state.mainTab === 'storage' ? '' : 'display:none;'}"></section>

      <section id="pve-tasks-pane" style="${state.mainTab === 'tasks' ? '' : 'display:none;'}"></section>
    `;

    shellMounted = true;
    bindShellEvents();
    rebindSegments(containerEl);
  }

  function bindShellEvents() {
    // Main 3-tab spring switcher
    containerEl.querySelectorAll('[data-pve-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-pve-tab') || 'guests';
        switchMainTab(nextTab);
      });
    });

    // Zero-IME-break search input
    const searchEl = containerEl.querySelector('#pve-search');
    searchEl?.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    searchEl?.addEventListener('compositionend', (e) => {
      isComposing = false;
      state.search = e.target.value;
      clearTimeout(searchTimer);
      renderGuestsStage();
    });
    searchEl?.addEventListener('input', (e) => {
      state.search = e.target.value;
      if (isComposing) return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (!destroyed) renderGuestsStage();
      }, 130);
    });

    // Guest filter pills
    containerEl.querySelectorAll('[data-pve-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.getAttribute('data-pve-filter') || 'all';
        containerEl.querySelectorAll('[data-pve-filter]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-pve-filter') === state.filter);
        });
        renderGuestsStage();
      });
    });

    // Card / Table view mode switcher
    containerEl.querySelectorAll('[data-pve-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-pve-view') || 'card';
        if (mode === state.viewMode) return;
        state.viewMode = mode;
        localStorage.setItem(STORAGE_VIEW_MODE, mode);
        containerEl.querySelectorAll('[data-pve-view]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-pve-view') === mode);
        });
        rebindSegments(containerEl);
        renderGuestsStage();
      });
    });
  }

  function switchMainTab(nextTab) {
    state.mainTab = ['guests', 'storage', 'tasks'].includes(nextTab) ? nextTab : 'guests';
    containerEl.querySelectorAll('[data-pve-tab]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-pve-tab') === state.mainTab);
    });
    const gPane = containerEl.querySelector('#pve-guests-pane');
    const sPane = containerEl.querySelector('#pve-storage-pane');
    const tPane = containerEl.querySelector('#pve-tasks-pane');
    if (gPane) gPane.style.display = state.mainTab === 'guests' ? '' : 'none';
    if (sPane) sPane.style.display = state.mainTab === 'storage' ? '' : 'none';
    if (tPane) tPane.style.display = state.mainTab === 'tasks' ? '' : 'none';

    rebindSegments(containerEl);
    if (state.mainTab === 'storage') {
      renderStoragePane();
    } else if (state.mainTab === 'tasks') {
      renderTasksPane();
    } else {
      renderGuestsStage();
    }
  }

  function renderAll() {
    if (!shellMounted) mountShell();
    renderHeader();
    renderHostsStrip();
    renderPermBanner();
    renderKpis();
    updateTabLabels();

    if (state.mainTab === 'guests') {
      renderGuestsStage();
    } else if (state.mainTab === 'storage') {
      renderStoragePane();
    } else {
      renderTasksPane();
    }

    rebindSegments(containerEl);
    if (!state.didInitialAnimate) {
      state.didInitialAnimate = true;
      staggerReveal(containerEl);
      animateCountUps(containerEl);
    }
  }

  function updateTabLabels() {
    const vms = getVms();
    const tasks = Array.isArray(state.data?.tasks) ? state.data.tasks : [];
    const gBtn = containerEl.querySelector('#pve-tab-btn-guests');
    const tBtn = containerEl.querySelector('#pve-tab-btn-tasks');
    if (gBtn) gBtn.textContent = `虚拟机与容器 (${vms.length})`;
    if (tBtn) tBtn.textContent = `任务日志 (${tasks.length})`;
  }

  /* ==========================================================================
   * 1. Header & Multi-Host Switcher Strip
   * ========================================================================== */
  function renderHeader() {
    const hostEl = containerEl.querySelector('#pve-header-host');
    if (!hostEl) return;

    const d = state.data || {};
    const nodes = Array.isArray(d.nodes) ? d.nodes : [];
    const primaryNode = nodes[0] || null;
    const publicHref = safeUrl(d.publicUrl || '');
    const activeHost = state.hosts.find((h) => h.id === state.activeHostId);
    const hasHosts = state.hosts.length > 0;

    const uptimeText = primaryNode?.uptime ? `已运行 ${fmtUptime(primaryNode.uptime)}` : '';
    const subParts = [];
    if (primaryNode?.node) subParts.push(`宿主机 ${primaryNode.node}`);
    if (primaryNode?.cpuModel) subParts.push(primaryNode.cpuModel);
    if (primaryNode?.kernel) subParts.push(`Kernel ${primaryNode.kernel}`);

    const pveVerStr = formatPveVersion(d.version);
    hostEl.innerHTML = `
      <div class="pve-header-row">
        <div class="pve-header-left">
          <div class="pve-title-line">
            <h1 class="pve-page-title">虚拟机与宿主机 (PVE)</h1>
            ${modeBadge(d.mode, d.status)}
            ${pveVerStr ? `<span class="badge badge-indigo mono">PVE ${esc(pveVerStr)}</span>` : ''}
            ${uptimeText ? `<span class="badge badge-neutral mono">${esc(uptimeText)}</span>` : ''}
          </div>
          <div class="section-sub" style="margin-top:4px;">
            ${subParts.length ? esc(subParts.join(' · ')) : '支持多台 Proxmox VE 宿主机遥测、核心防误关机锁、快照管理与零依赖原生 VNC 控制台'}
            ${activeHost ? ` · 当前主机：<strong>${esc(activeHost.name)}</strong>` : ''}
          </div>
        </div>
        <div class="section-actions">
          <button type="button" class="btn ${hasHosts ? 'btn-tonal' : 'btn-primary'}" id="btn-pve-manage-hosts">
            ${hasHosts ? ICONS.settings : ICONS.plus}
            <span>${hasHosts ? '管理 PVE 节点' : '添加 PVE 主机'}</span>
          </button>
          <button type="button" class="btn btn-tonal" id="btn-pve-refresh" ${state.refreshing ? 'disabled' : ''}>
            ${state.refreshing ? ICONS.spinner : ICONS.refresh}
            <span>${state.refreshing ? '刷新中…' : '刷新状态'}</span>
          </button>
          ${
            publicHref
              ? `<a class="btn btn-accent-outline" href="${esc(publicHref)}" target="_blank" rel="noopener noreferrer">${ICONS.extLink}<span>PVE 原生面板 ↗</span></a>`
              : ''
          }
        </div>
      </div>
    `;

    hostEl.querySelector('#btn-pve-manage-hosts')?.addEventListener('click', () => {
      openHostConfigDrawer(hasHosts ? null : '__new__');
    });
    hostEl.querySelector('#btn-pve-refresh')?.addEventListener('click', () => {
      fetchOverview({ silent: true, showToast: true });
    });
  }

  function renderHostsStrip() {
    const stripEl = containerEl.querySelector('#pve-hosts-strip');
    if (!stripEl) return;

    if (!state.hosts.length) {
      stripEl.innerHTML = '';
      return;
    }

    stripEl.innerHTML = `
      <div class="pve-host-bar" role="region" aria-label="PVE 主机切换">
        <span class="pve-host-bar-label mono">PVE HOSTS</span>
        <div class="pve-host-pills">
          ${state.hosts
            .map((h) => {
              const isActive = h.id === state.activeHostId;
              const shortAddr = extractHostShort(h.apiUrl);
              const dotCls = h.status === 'error' ? 'danger' : isActive ? 'ok ping' : 'ok';
              return `
                <button type="button" class="pve-host-pill ${isActive ? 'active' : ''}" data-pve-switch-host="${esc(h.id)}">
                  <span class="pulse-dot ${dotCls}"></span>
                  <span class="pve-host-pill-name">${esc(h.name)}</span>
                  ${shortAddr ? `<span class="pve-host-pill-addr mono">${esc(shortAddr)}</span>` : ''}
                </button>
              `;
            })
            .join('')}
          <button type="button" class="pve-host-pill pve-host-pill-add" id="btn-pve-strip-add">
            ${ICONS.plus}
            <span>添加 PVE 主机</span>
          </button>
        </div>
      </div>
    `;

    stripEl.querySelectorAll('[data-pve-switch-host]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = btn.getAttribute('data-pve-switch-host') || '';
        if (!nextId || nextId === state.activeHostId) return;
        state.activeHostId = nextId;
        localStorage.setItem(STORAGE_ACTIVE_HOST, nextId);
        renderHostsStrip();
        fetchOverview({ silent: true, showToast: true });
      });
    });

    stripEl.querySelector('#btn-pve-strip-add')?.addEventListener('click', () => {
      openHostConfigDrawer('__new__');
    });
  }

  /* ==========================================================================
   * 2. Permission Guidance Banner
   * ========================================================================== */
  function renderPermBanner() {
    const hostEl = containerEl.querySelector('#pve-perm-host');
    if (!hostEl) return;

    const caps = getCaps();
    const noHosts = state.hosts.length === 0 && (state.data?.mode === 'demo' || state.data?.status === 'demo');
    const missingPower = !caps.canPower;
    const missingConsole = !caps.canConsole;
    const missingSnap = !caps.canSnapshot;

    if (!noHosts && !missingPower && !missingConsole) {
      hostEl.innerHTML = '';
      return;
    }

    const enabledList = [
      '实时监控 (Sys.Audit)',
      '配置与状态查看 (VM.Audit)',
      '快照查看与任务日志',
      ...(caps.canPower ? ['电源控制 (VM.PowerMgmt)'] : []),
      ...(caps.canSnapshot ? ['快照管理 (VM.Snapshot)'] : []),
      ...(caps.canConsole ? ['VNC 控制台 (VM.Console)'] : []),
    ];

    const missingList = [
      ...(missingPower ? ['VM.PowerMgmt（开/关机与重启）'] : []),
      ...(missingSnap ? ['VM.Snapshot（创建/回滚/删除快照）'] : []),
      ...(missingConsole ? ['VM.Console（内置 VNC 控制台）'] : []),
    ];

    hostEl.innerHTML = `
      <section class="pve-perm-banner">
        <div class="pve-perm-top">
          <div style="display:flex;align-items:flex-start;gap:12px;min-width:0;">
            <span class="icon-tile sm tone-warn" aria-hidden="true">${ICONS.shieldAlert}</span>
            <div style="min-width:0;">
              <div class="pve-perm-title">
                ${noHosts ? '当前处于演示模式 — 尚未配置真实 PVE 管理主机' : '当前 API Token 处于受限只读模式，部分控制能力待授权'}
              </div>
              <div class="pve-perm-sub">
                ${
                  noHosts
                    ? '可立即添加一台或多台 Proxmox VE 主机并配置最小权限 API Token，实时管理所有虚拟机与容器。'
                    : '只读监控与配置审计已就绪；为 API Token 补齐下方权限后即可直接在控制平面执行电源操作、快照与 VNC 控制台。'
                }
              </div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0;">
            <button type="button" class="btn btn-primary btn-sm" id="btn-pve-perm-config">
              ${ICONS.settings}<span>更新 Token / 添加节点</span>
            </button>
            <button type="button" class="btn btn-tonal btn-sm" id="btn-pve-perm-copy">
              ${ICONS.copy}<span>复制授权命令</span>
            </button>
          </div>
        </div>

        <div class="pve-perm-matrix">
          <div class="pve-perm-col">
            <span class="pve-perm-col-label">已开启能力</span>
            <div class="chip-row">
              ${enabledList.map((t) => `<span class="badge badge-ok">${esc(t)}</span>`).join('')}
            </div>
          </div>
          ${
            missingList.length
              ? `
                <div class="pve-perm-col">
                  <span class="pve-perm-col-label">待授权权限</span>
                  <div class="chip-row">
                    ${missingList.map((t) => `<span class="badge badge-warn">${esc(t)}</span>`).join('')}
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <details class="details-fold" style="margin-top:10px;background:var(--bg-card);">
          <summary>
            <span>查看 Proxmox VE 最小权限角色授权示例（pveum 命令）</span>
            <span class="muted" style="font-size:11.5px;">展开 / 收起</span>
          </summary>
          <div>
            <div class="code-block" style="font-size:11.5px;">${esc(PVE_ACL_EXAMPLE)}</div>
          </div>
        </details>
      </section>
    `;

    hostEl.querySelector('#btn-pve-perm-config')?.addEventListener('click', () => {
      openHostConfigDrawer(state.hosts.length ? state.activeHostId : '__new__');
    });
    hostEl.querySelector('#btn-pve-perm-copy')?.addEventListener('click', () => {
      copyText(PVE_ACL_EXAMPLE, '已复制 PVE 最小权限授权命令示例');
    });
  }

  /* ==========================================================================
   * 3. Four Bento Hero KPI Cards
   * ========================================================================== */
  function renderKpis() {
    const hostEl = containerEl.querySelector('#pve-kpi-host');
    if (!hostEl) return;

    const d = state.data || {};
    const s = d.summary || {};
    const nodes = Array.isArray(d.nodes) ? d.nodes : [];
    const storages = Array.isArray(d.storages) ? d.storages : [];
    const rrd = Array.isArray(d.rrd) ? d.rrd : [];
    const primaryNode = nodes[0] || {};

    const cpuPct = Math.max(0, Math.min(100, Number(s.cpuPct ?? primaryNode.cpuPct ?? 0)));
    const memPct = Math.max(0, Math.min(100, Number(s.memPct ?? primaryNode.memPct ?? 0)));
    const memUsed = Number(s.memUsedBytes ?? primaryNode.mem ?? 0);
    const memTotal = Number(s.memTotalBytes ?? primaryNode.maxmem ?? 0);

    const vmsTotal = Number(s.vmsTotal ?? 0);
    const vmsRunning = Number(s.vmsRunning ?? 0);
    const lxcTotal = Number(s.lxcTotal ?? 0);
    const lxcRunning = Number(s.lxcRunning ?? 0);
    const guestsTotal = vmsTotal + lxcTotal;
    const guestsRunning = vmsRunning + lxcRunning;
    const guestRunPct = guestsTotal > 0 ? Math.round((guestsRunning / guestsTotal) * 100) : 0;

    const storageTotal = Number(s.storageTotal ?? storages.length);
    const storageOffline = Number(s.storageOffline ?? storages.filter((st) => !st.active).length);
    const storageOnline = Math.max(0, storageTotal - storageOffline);
    const topStorage = storages
      .slice()
      .sort((a, b) => Number(b.usedPct || 0) - Number(a.usedPct || 0))[0];
    const maxStoragePct = Math.round(Number(topStorage?.usedPct || 0));

    const rrdCpuVals = rrd.map((pt) => Number(pt.cpuPct || 0));
    const cpuSpark = rrdCpuVals.length >= 2 ? rrdCpuVals.slice(-16) : [cpuPct, cpuPct];
    const loadArr = Array.isArray(primaryNode.loadavg) ? primaryNode.loadavg : [];
    const loadText = loadArr.length ? loadArr.slice(0, 3).map((x) => Number(x).toFixed(2)).join(' / ') : '—';
    const totalCores = nodes.reduce((acc, n) => acc + (Number(n.maxcpu) || 0), 0) || Number(primaryNode.maxcpu || 0);

    const memTone = pctTone(memPct, true);
    const cpuTone = pctTone(cpuPct, true);
    const storageTone = storageOffline > 0 ? 'danger' : pctTone(maxStoragePct, true);

    hostEl.innerHTML = `
      <article class="bento-card bento-kpi reveal-item">
        <div class="bento-kpi-top">
          <span class="icon-tile tone-blue" aria-hidden="true">${ICONS.cpu}</span>
          ${badgeHtml(`负载 ${loadText}`, cpuTone === 'danger' ? 'danger' : 'accent')}
        </div>
        <div class="bento-kpi-mid">
          <div style="min-width:0;">
            <div class="muted" style="font-size:12px;font-weight:500;">宿主机 CPU & 负载</div>
            <div class="kpi-value" style="margin-top:4px;">
              <span data-countup="${Math.round(cpuPct)}">${Math.round(cpuPct)}</span>
              <span class="kpi-unit">% · ${totalCores || '—'} 核</span>
            </div>
          </div>
          ${sparklineSvg(cpuSpark, { width: 82, height: 34, tone: cpuTone })}
        </div>
        <div class="bento-kpi-foot">
          <span class="truncate">${esc(primaryNode.cpuModel || 'Proxmox VE 宿主机')}</span>
          <span class="mono" style="font-weight:600;flex-shrink:0;">${nodes.length || 1} 节点</span>
        </div>
      </article>

      <article class="bento-card bento-kpi reveal-item ${memPct >= 90 ? 'pve-kpi-alert' : ''}">
        <div class="bento-kpi-top">
          <span class="icon-tile tone-${memTone === 'danger' ? 'danger' : memTone === 'warn' ? 'warn' : 'indigo'}" aria-hidden="true">${ICONS.memory}</span>
          ${
            memPct >= 90
              ? badgeHtml('高水位告警 ≥90%', 'danger')
              : memPct >= 75
                ? badgeHtml('水位偏高', 'warn')
                : badgeHtml('内存充裕', 'ok')
          }
        </div>
        <div class="bento-kpi-mid">
          <div style="min-width:0;">
            <div class="muted" style="font-size:12px;font-weight:500;">宿主机内存水位</div>
            <div class="kpi-value" style="margin-top:4px;">
              <span>${esc(fmtBytes(memUsed))}</span>
            </div>
          </div>
          ${ringGaugeSvg(memPct, { size: 58, stroke: 5.5, tone: memTone })}
        </div>
        <div class="bento-kpi-foot">
          <span class="mono truncate">总内存 ${esc(fmtBytes(memTotal))}</span>
          <span class="mono ${memPct >= 90 ? 'text-danger' : memPct >= 75 ? 'text-warn' : ''}" style="font-weight:650;">${fmtPct(memPct)}</span>
        </div>
      </article>

      <article class="bento-card bento-kpi reveal-item">
        <div class="bento-kpi-top">
          <span class="icon-tile tone-ok" aria-hidden="true">${ICONS.vm}</span>
          ${badgeHtml(`${Number(s.nodesOnline ?? nodes.length)}/${Number(s.nodesTotal ?? nodes.length)} 宿主机在线`, 'ok')}
        </div>
        <div class="bento-kpi-mid">
          <div style="min-width:0;">
            <div class="muted" style="font-size:12px;font-weight:500;">虚拟机 & LXC 在线比</div>
            <div class="kpi-value" style="margin-top:4px;">
              <span data-countup="${guestsRunning}">${guestsRunning}</span>
              <span class="kpi-unit">/ ${guestsTotal} 运行中</span>
            </div>
          </div>
          ${ringGaugeSvg(guestRunPct, { size: 58, stroke: 5.5, tone: 'ok' })}
        </div>
        <div class="bento-kpi-foot">
          <span class="mono">QEMU ${vmsRunning}/${vmsTotal}</span>
          <span class="mono">LXC ${lxcRunning}/${lxcTotal}</span>
        </div>
      </article>

      <article class="bento-card bento-kpi interactive reveal-item" id="pve-kpi-storage-jump" title="点击直跳「存储池与性能趋势」">
        <div class="bento-kpi-top">
          <span class="icon-tile tone-${storageOffline > 0 ? 'danger' : 'teal'}" aria-hidden="true">${ICONS.storage}</span>
          ${
            storageOffline > 0
              ? badgeHtml(`${storageOffline} 池离线告警`, 'danger')
              : badgeHtml('存储池健康', 'ok')
          }
        </div>
        <div class="bento-kpi-mid">
          <div style="min-width:0;">
            <div class="muted" style="font-size:12px;font-weight:500;">存储池健康度</div>
            <div class="kpi-value" style="margin-top:4px;">
              <span data-countup="${storageOnline}">${storageOnline}</span>
              <span class="kpi-unit">/ ${storageTotal} 在线</span>
            </div>
          </div>
          ${ringGaugeSvg(maxStoragePct, { size: 58, stroke: 5.5, tone: storageTone })}
        </div>
        <div class="bento-kpi-foot">
          <span class="truncate">${topStorage ? `最高 ${esc(topStorage.storage)} (${maxStoragePct}%)` : '查看存储池明细'}</span>
          <span class="text-accent" style="font-weight:600;flex-shrink:0;">趋势 →</span>
        </div>
      </article>
    `;

    hostEl.querySelector('#pve-kpi-storage-jump')?.addEventListener('click', () => {
      switchMainTab('storage');
    });
  }

  /* ==========================================================================
   * 4. Tab 1 — Guests (VM & LXC) Cards & Compact Table
   * ========================================================================== */
  function updateGuestFilterCounts() {
    const vms = getVms();
    const counts = {
      all: vms.length,
      running: vms.filter((v) => String(v.status || '').toLowerCase() === 'running').length,
      stopped: vms.filter((v) => String(v.status || '').toLowerCase() !== 'running').length,
      protected: vms.filter((v) => v.protected).length,
      qemu: vms.filter((v) => String(v.type || 'qemu').toLowerCase() === 'qemu').length,
      lxc: vms.filter((v) => String(v.type || '').toLowerCase() === 'lxc').length,
    };
    for (const [k, cnt] of Object.entries(counts)) {
      const el = containerEl.querySelector(`[data-pf-cnt="${k}"]`);
      if (el) el.textContent = String(cnt);
    }
  }

  function renderGuestsStage() {
    updateGuestFilterCounts();
    const stageEl = containerEl.querySelector('#pve-stage');
    if (!stageEl) return;

    const list = getFilteredVms();
    if (!list.length) {
      stageEl.innerHTML = `
        <section class="bento-card">
          ${emptyStateHtml({
            title: getVms().length ? '没有匹配的虚拟机或容器' : '暂无虚拟机或 LXC 容器',
            desc: getVms().length
              ? '请调整搜索关键字或筛选条件重试'
              : '请检查 PVE 节点连接状态或 API Token 是否具有 VM.Audit 权限',
            actionHtml: getVms().length
              ? '<button type="button" class="btn btn-tonal btn-sm" id="btn-pve-reset-filter">重置筛选</button>'
              : '<button type="button" class="btn btn-primary btn-sm" id="btn-pve-empty-config">配置 PVE 节点</button>',
          })}
        </section>
      `;
      stageEl.querySelector('#btn-pve-reset-filter')?.addEventListener('click', () => {
        state.search = '';
        state.filter = 'all';
        const inp = containerEl.querySelector('#pve-search');
        if (inp) inp.value = '';
        containerEl.querySelectorAll('[data-pve-filter]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-pve-filter') === 'all');
        });
        renderGuestsStage();
      });
      stageEl.querySelector('#btn-pve-empty-config')?.addEventListener('click', () => openHostConfigDrawer());
      return;
    }

    if (state.viewMode === 'table') {
      renderGuestsTable(stageEl, list);
    } else {
      renderGuestsCards(stageEl, list);
    }

    bindGuestStageActions(stageEl, list);
    bindPopoverMenus(stageEl);
  }

  function renderGuestPopoverHtml(vm, caps, publicHref) {
    const isRunning = String(vm.status || '').toLowerCase() === 'running';
    const isPaused = ['paused', 'suspended'].includes(String(vm.status || '').toLowerCase());
    const isQemu = String(vm.type || 'qemu').toLowerCase() === 'qemu';
    const key = `${vm.node}:${vm.type}:${vm.vmid}`;
    const disabledPower = !caps.canPower ? 'disabled title="需要 VM.PowerMgmt 权限"' : '';
    const disabledSnap = !caps.canSnapshot ? 'disabled title="需要 VM.Snapshot 权限"' : '';

    return `
      <div class="popover-wrap">
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-popover-trigger aria-label="更多操作">
          ${ICONS.more}
        </button>
        <div class="popover-menu" role="menu">
          ${
            isRunning || isPaused
              ? `<button type="button" class="popover-item danger" data-pve-power="stop" data-guest-key="${esc(key)}" ${disabledPower}>${ICONS.power}<span>强制断电 (Stop)</span></button>`
              : `<button type="button" class="popover-item" data-pve-power="start" data-guest-key="${esc(key)}" ${disabledPower}>${ICONS.play}<span>开机 (Start)</span></button>`
          }
          ${
            isQemu && isRunning
              ? `<button type="button" class="popover-item danger" data-pve-power="reset" data-guest-key="${esc(key)}" ${disabledPower}>${ICONS.reboot}<span>硬件重置 (Reset)</span></button>`
              : ''
          }
          ${
            isQemu && isRunning
              ? `<button type="button" class="popover-item" data-pve-power="suspend" data-guest-key="${esc(key)}" ${disabledPower}><span>挂起 (Suspend)</span></button>`
              : ''
          }
          ${
            isQemu && isPaused
              ? `<button type="button" class="popover-item" data-pve-power="resume" data-guest-key="${esc(key)}" ${disabledPower}><span>恢复运行 (Resume)</span></button>`
              : ''
          }
          <div class="popover-sep"></div>
          <button type="button" class="popover-item ${vm.protected ? 'danger' : ''}" data-pve-toggle-protect="${esc(key)}">
            ${vm.protected ? ICONS.unlock : ICONS.shield}<span>${vm.protected ? '取消核心保护' : '设为核心保护'}</span>
          </button>
          <button type="button" class="popover-item" data-pve-open-snap="${esc(key)}" ${disabledSnap}>
            ${ICONS.camera}<span>创建快照</span>
          </button>
          <button type="button" class="popover-item" data-pve-open-detail="${esc(key)}">
            ${ICONS.cpu}<span>硬件与网络详情</span>
          </button>
          ${
            publicHref
              ? `<div class="popover-sep"></div><a class="popover-item" href="${esc(publicHref)}" target="_blank" rel="noopener noreferrer">${ICONS.extLink}<span>在 PVE 原生打开 ↗</span></a>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderGuestsCards(stageEl, list) {
    const caps = getCaps();
    const publicHref = safeUrl(state.data?.publicUrl || '');

    stageEl.innerHTML = `
      <div class="bento-grid-3">
        ${list
          .map((vm) => {
            const key = `${vm.node}:${vm.type}:${vm.vmid}`;
            const isQemu = String(vm.type || 'qemu').toLowerCase() === 'qemu';
            const isRunning = String(vm.status || '').toLowerCase() === 'running';
            const st = guestStatusMeta(vm.status);
            const cpuPct = Math.max(0, Math.min(100, Number(vm.cpuPct) || 0));
            const memPct = Math.max(0, Math.min(100, Number(vm.memPct) || (vm.maxmem ? (vm.mem / vm.maxmem) * 100 : 0)));
            const cpuBarCls = cpuPct >= 90 ? 'danger' : cpuPct >= 75 ? 'warn' : '';
            const memBarCls = memPct >= 90 ? 'danger' : memPct >= 75 ? 'warn' : 'ok';
            const isBusy = state.busyGuests.has(key);
            const tags = Array.isArray(vm.tags)
              ? vm.tags.filter(Boolean)
              : typeof vm.tags === 'string'
                ? vm.tags.split(/[;,]+/).map((t) => t.trim()).filter(Boolean)
                : [];

            return `
              <article class="bento-card pve-vm-card ${vm.protected ? 'is-protected' : ''} ${!isRunning ? 'is-stopped' : ''}" data-card-key="${esc(key)}">
                <div class="pve-vm-head">
                  <div class="pve-vm-title-wrap">
                    <span class="icon-tile sm ${isQemu ? 'tone-blue' : 'tone-teal'}" aria-hidden="true">
                      ${isQemu ? ICONS.vm : ICONS.lxc}
                    </span>
                    <div style="min-width:0;">
                      <div class="pve-vm-name-row">
                        <span class="pve-vmid-tag mono">#${esc(vm.vmid)}</span>
                        <span class="pve-vm-name truncate" title="${esc(vm.name)}">${esc(vm.name || `VM ${vm.vmid}`)}</span>
                      </div>
                      <div class="pve-vm-sub-row">
                        <span class="badge ${isQemu ? 'badge-accent' : 'badge-teal'}" style="padding:1px 7px;font-size:10.5px;">${isQemu ? 'QEMU' : 'LXC'}</span>
                        <span class="muted mono" style="font-size:11px;">${esc(vm.node)}</span>
                        ${
                          vm.protected
                            ? `<span class="pve-protected-badge" title="核心网络基础设施保护锁：执行关机/重启/回滚需手动输入 VM 名称确认">${ICONS.shield}<span>核心保护</span></span>`
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                  <span class="badge badge-${st.badge}" style="flex-shrink:0;">
                    <span class="pulse-dot ${st.dot}"></span>
                    <span>${esc(st.label)}</span>
                  </span>
                </div>

                <div class="tonal-panel pve-vm-telemetry">
                  <div class="pve-metric-row">
                    <div class="pve-metric-head">
                      <span>CPU</span>
                      <span class="mono">${fmtPct(cpuPct)} · ${esc(vm.cpus || 1)} vCPU</span>
                    </div>
                    <div class="progress-bar">
                      <div class="progress-fill ${cpuBarCls}" style="width:${Math.round(cpuPct)}%;"></div>
                    </div>
                  </div>

                  <div class="pve-metric-row">
                    <div class="pve-metric-head">
                      <span>内存</span>
                      <span class="mono">${esc(fmtBytes(vm.mem))} / ${esc(fmtBytes(vm.maxmem))} (${Math.round(memPct)}%)</span>
                    </div>
                    <div class="progress-bar">
                      <div class="progress-fill ${memBarCls}" style="width:${Math.round(memPct)}%;"></div>
                    </div>
                  </div>

                  <div class="pve-meta-chips">
                    <span class="pve-meta-chip mono" title="分配磁盘上限">磁盘 ${esc(fmtBytes(vm.maxdisk))}</span>
                    <span class="pve-meta-chip mono" title="运行时长">${esc(isRunning ? fmtUptime(vm.uptime) : '已关机')}</span>
                    ${
                      vm.ipHint
                        ? `<button type="button" class="pve-ip-chip mono" data-pve-copy-ip="${esc(vm.ipHint)}" title="点击复制 IP 地址">${esc(vm.ipHint)} ${ICONS.copy}</button>`
                        : ''
                    }
                    ${tags.slice(0, 3).map((t) => `<span class="badge badge-neutral" style="padding:1px 7px;font-size:10.5px;">${esc(t)}</span>`).join('')}
                  </div>
                </div>

                <div class="pve-card-footer">
                  <div class="pve-card-actions-left">
                    <button
                      type="button"
                      class="btn btn-primary btn-sm"
                      data-pve-vnc="${esc(key)}"
                      ${!caps.canConsole ? 'disabled title="当前 API Token 缺少 VM.Console 权限，请授权后使用"' : !isRunning ? 'disabled title="虚拟机未运行"' : ''}
                    >
                      ${ICONS.console}<span>VNC 控制台</span>
                    </button>
                    ${
                      !caps.canConsole && publicHref
                        ? `<a class="btn btn-tonal btn-sm" href="${esc(publicHref)}" target="_blank" rel="noopener noreferrer" title="在 PVE 原生界面打开控制台">原生打开 ↗</a>`
                        : ''
                    }
                  </div>

                  <div class="pve-card-actions-right">
                    ${
                      isRunning
                        ? `
                          <button type="button" class="btn btn-tonal btn-sm" data-pve-power="shutdown" data-guest-key="${esc(key)}" ${!caps.canPower || isBusy ? 'disabled' : ''} title="${caps.canPower ? '发送 ACPI 优雅关机信号' : '需要 VM.PowerMgmt 权限'}">
                            ${isBusy ? ICONS.spinner : '优雅关机'}
                          </button>
                          <button type="button" class="btn btn-tonal btn-icon btn-sm" data-pve-power="reboot" data-guest-key="${esc(key)}" ${!caps.canPower || isBusy ? 'disabled' : ''} title="${caps.canPower ? '重启' : '需要 VM.PowerMgmt 权限'}" aria-label="重启">
                            ${ICONS.reboot}
                          </button>
                        `
                        : `
                          <button type="button" class="btn btn-accent-outline btn-sm" data-pve-power="start" data-guest-key="${esc(key)}" ${!caps.canPower || isBusy ? 'disabled' : ''} title="${caps.canPower ? '启动虚拟机' : '需要 VM.PowerMgmt 权限'}">
                            ${isBusy ? ICONS.spinner : ICONS.play}<span>开机</span>
                          </button>
                        `
                    }
                    <button type="button" class="btn btn-ghost btn-sm" data-pve-open-detail="${esc(key)}">详情与快照</button>
                    ${renderGuestPopoverHtml(vm, caps, publicHref)}
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderGuestsTable(stageEl, list) {
    const caps = getCaps();
    const publicHref = safeUrl(state.data?.publicUrl || '');

    stageEl.innerHTML = `
      <section class="band-flush">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>VMID / 名称</th>
                <th>状态</th>
                <th>CPU</th>
                <th>内存</th>
                <th>磁盘 / 运行时长</th>
                <th>IP 地址</th>
                <th style="text-align:right;">操作</th>
              </tr>
            </thead>
            <tbody>
              ${list
                .map((vm) => {
                  const key = `${vm.node}:${vm.type}:${vm.vmid}`;
                  const isQemu = String(vm.type || 'qemu').toLowerCase() === 'qemu';
                  const isRunning = String(vm.status || '').toLowerCase() === 'running';
                  const st = guestStatusMeta(vm.status);
                  const cpuPct = Math.max(0, Math.min(100, Number(vm.cpuPct) || 0));
                  const memPct = Math.max(0, Math.min(100, Number(vm.memPct) || (vm.maxmem ? (vm.mem / vm.maxmem) * 100 : 0)));
                  const isBusy = state.busyGuests.has(key);

                  return `
                    <tr>
                      <td>
                        <div style="display:flex;align-items:center;gap:9px;min-width:160px;">
                          <span class="pve-vmid-tag mono">#${esc(vm.vmid)}</span>
                          <div style="min-width:0;">
                            <div style="font-weight:650;color:var(--text-primary);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                              <span>${esc(vm.name || `VM ${vm.vmid}`)}</span>
                              <span class="badge ${isQemu ? 'badge-accent' : 'badge-teal'}" style="padding:1px 6px;font-size:10px;">${isQemu ? 'QEMU' : 'LXC'}</span>
                              ${vm.protected ? `<span class="pve-protected-badge">${ICONS.shield}<span>保护</span></span>` : ''}
                            </div>
                            <div class="muted mono" style="font-size:11px;">${esc(vm.node)}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span class="badge badge-${st.badge}">
                          <span class="pulse-dot ${st.dot}"></span>
                          <span>${esc(st.label)}</span>
                        </span>
                      </td>
                      <td>
                        <div class="mono" style="font-size:12px;">${fmtPct(cpuPct)} <span class="muted">/ ${esc(vm.cpus || 1)}C</span></div>
                        <div class="progress-bar" style="width:76px;margin-top:4px;">
                          <div class="progress-fill ${cpuPct >= 90 ? 'danger' : cpuPct >= 75 ? 'warn' : ''}" style="width:${Math.round(cpuPct)}%;"></div>
                        </div>
                      </td>
                      <td>
                        <div class="mono" style="font-size:12px;">${esc(fmtBytes(vm.mem))} <span class="muted">/ ${esc(fmtBytes(vm.maxmem))}</span></div>
                        <div class="progress-bar" style="width:92px;margin-top:4px;">
                          <div class="progress-fill ${memPct >= 90 ? 'danger' : memPct >= 75 ? 'warn' : 'ok'}" style="width:${Math.round(memPct)}%;"></div>
                        </div>
                      </td>
                      <td>
                        <div class="mono" style="font-size:12px;">${esc(fmtBytes(vm.maxdisk))}</div>
                        <div class="muted mono" style="font-size:11px;">${esc(isRunning ? fmtUptime(vm.uptime) : '—')}</div>
                      </td>
                      <td>
                        ${
                          vm.ipHint
                            ? `<button type="button" class="pve-ip-chip mono" data-pve-copy-ip="${esc(vm.ipHint)}">${esc(vm.ipHint)} ${ICONS.copy}</button>`
                            : '<span class="muted">—</span>'
                        }
                      </td>
                      <td style="text-align:right;">
                        <div class="table-actions">
                          <button
                            type="button"
                            class="btn btn-primary btn-sm"
                            data-pve-vnc="${esc(key)}"
                            ${!caps.canConsole ? 'disabled title="需要 VM.Console 权限"' : !isRunning ? 'disabled title="未运行"' : ''}
                          >VNC</button>
                          ${
                            isRunning
                              ? `<button type="button" class="btn btn-tonal btn-sm" data-pve-power="shutdown" data-guest-key="${esc(key)}" ${!caps.canPower || isBusy ? 'disabled' : ''}>关机</button>`
                              : `<button type="button" class="btn btn-accent-outline btn-sm" data-pve-power="start" data-guest-key="${esc(key)}" ${!caps.canPower || isBusy ? 'disabled' : ''}>开机</button>`
                          }
                          <button
                            type="button"
                            class="btn ${vm.protected ? 'btn-danger' : 'btn-tonal'} btn-sm"
                            data-pve-toggle-protect="${esc(key)}"
                            title="${vm.protected ? '点击取消核心保护锁' : '设为核心保护节点，防误关机'}"
                          >${vm.protected ? ICONS.unlock : ICONS.shield}<span>${vm.protected ? '取消保护' : '设为保护'}</span></button>
                          <button type="button" class="btn btn-ghost btn-sm" data-pve-open-detail="${esc(key)}">详情</button>
                          ${renderGuestPopoverHtml(vm, caps, publicHref)}
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function bindGuestStageActions(stageEl, list) {
    const byKey = new Map(list.map((vm) => [`${vm.node}:${vm.type}:${vm.vmid}`, vm]));

    stageEl.querySelectorAll('[data-pve-copy-ip]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ip = btn.getAttribute('data-pve-copy-ip') || '';
        if (ip) copyText(ip, `已复制 IP ${ip}`);
      });
    });

    stageEl.querySelectorAll('[data-pve-vnc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vm = byKey.get(btn.getAttribute('data-pve-vnc') || '');
        if (vm) openVncConsoleModal(vm);
      });
    });

    stageEl.querySelectorAll('[data-pve-power]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-pve-power') || '';
        const vm = byKey.get(btn.getAttribute('data-guest-key') || '');
        if (vm && action) handlePowerAction(vm, action);
      });
    });

    stageEl.querySelectorAll('[data-pve-open-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vm = byKey.get(btn.getAttribute('data-pve-open-detail') || '');
        if (vm) openGuestDetailDrawer(vm, 'hardware');
      });
    });

    stageEl.querySelectorAll('[data-pve-open-snap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vm = byKey.get(btn.getAttribute('data-pve-open-snap') || '');
        if (vm) openGuestDetailDrawer(vm, 'snapshots');
      });
    });

    stageEl.querySelectorAll('[data-pve-toggle-protect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vm = byKey.get(btn.getAttribute('data-pve-toggle-protect') || '');
        if (vm) toggleGuestProtection(vm);
      });
    });
  }

  async function toggleGuestProtection(vm, { onUpdated } = {}) {
    const vmidNum = Number(vm.vmid);
    if (!Number.isFinite(vmidNum)) return false;

    const currentlyProtected = Boolean(vm.protected);
    const nextProtected = !currentlyProtected;
    const vmTitle = `#${vm.vmid} (${vm.name || `VM ${vm.vmid}`})`;

    if (currentlyProtected) {
      const ok = await confirmAction({
        title: `取消核心保护 · ${vmTitle}？`,
        message: '取消核心保护后，对该节点执行关机、重启、强制断电或快照回滚将不再要求手工输入虚拟机名称进行二次确认。确定继续吗？',
        confirmLabel: '确认取消保护',
        danger: true,
      });
      if (!ok) return false;
    }

    const hostId = String(vm.hostId || state.activeHostId || state.hosts[0]?.id || '').trim();
    const host = state.hosts.find((h) => h.id === hostId) || null;
    const baseList = Array.isArray(host?.protectedVmids)
      ? host.protectedVmids
      : Array.isArray(state.data?.protectedVmids)
        ? state.data.protectedVmids
        : [];
    const nextSet = new Set(baseList.map((x) => Number(x)).filter(Number.isFinite));
    if (nextProtected) nextSet.add(vmidNum);
    else nextSet.delete(vmidNum);
    const nextList = Array.from(nextSet).sort((a, b) => a - b);

    if (!hostId || host?.readOnly) {
      toast('当前为只读/演示节点，请先在「管理 PVE 节点」中保存为持久化主机后再调整核心保护锁', 'warn');
      openHostConfigDrawer(hostId || '__new__');
      return false;
    }

    const key = `${vm.node}:${vm.type}:${vm.vmid}`;
    state.busyGuests.add(key);
    if (state.mainTab === 'guests') renderGuestsStage();

    try {
      await apiPatch(`/api/pve/hosts/${encodeURIComponent(hostId)}`, {
        protectedVmids: nextList,
      });

      // Immediate local state sync so badge & filter counts update instantly
      if (host) host.protectedVmids = nextList;
      if (state.data) {
        state.data.protectedVmids = nextList;
        if (Array.isArray(state.data.vms)) {
          state.data.vms = state.data.vms.map((item) =>
            Number(item.vmid) === vmidNum ? { ...item, protected: nextProtected } : item
          );
        }
      }
      vm.protected = nextProtected;

      toast(
        nextProtected
          ? `已将 ${vmTitle} 设为核心保护节点`
          : `已取消 ${vmTitle} 的核心保护标记`,
        'ok'
      );
      if (typeof onUpdated === 'function') onUpdated(nextProtected);
      if (!destroyed && state.mainTab === 'guests') renderGuestsStage();
      fetchOverview({ silent: true });
      return true;
    } catch (err) {
      const msg = err?.message || '更新核心保护标记失败';
      if (hostId === 'env_default' || /env|只读|read.?only|未找到|not found/i.test(msg)) {
        toast('当前主机来自环境变量默认配置，请先在配置抽屉中保存为持久化主机以自定义核心保护锁', 'warn');
      } else {
        toast(msg, 'danger');
      }
      return false;
    } finally {
      state.busyGuests.delete(key);
      if (!destroyed && state.mainTab === 'guests') renderGuestsStage();
    }
  }

  /* ==========================================================================
   * 5. Power Control & Core Infrastructure Protection Lock Modal
   * ========================================================================== */
  function openProtectedLockModal({ vm, actionLabel, actionDesc = '' }) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        closeModal(false);
        resolve(val);
      };

      const targetName = String(vm.name || `VM ${vm.vmid}`).trim();

      openModal({
        title: '核心保护锁二次验证',
        subtitle: `节点 #${vm.vmid} (${targetName}) · 操作：${actionLabel}`,
        width: 470,
        contentHtml: `
          <div class="pve-lock-banner">
            <div class="pve-lock-banner-icon">${ICONS.shieldAlert}</div>
            <div>
              <div class="pve-lock-banner-title">高危防断网保护拦截</div>
              <div class="pve-lock-banner-desc">
                该节点属于核心网络基础设施，误关机、重启或快照回滚可能导致 <strong>HomeNet Hub 与家庭网络断连</strong>。
                ${actionDesc ? `<div style="margin-top:4px;">${esc(actionDesc)}</div>` : ''}
              </div>
            </div>
          </div>

          <div class="field" style="margin-top:16px;">
            <label for="pveProtectedConfirmInput">
              <span>请手工准确输入虚拟机名称以解锁</span>
              <span class="mono text-danger" style="font-size:11.5px;">${esc(targetName)}</span>
            </label>
            <input
              id="pveProtectedConfirmInput"
              type="text"
              autocomplete="off"
              spellcheck="false"
              placeholder="请输入 ${esc(targetName)}"
            />
          </div>

          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;">
            <button type="button" class="btn btn-tonal" id="pveLockCancelBtn">取消</button>
            <button type="button" class="btn btn-danger" id="pveLockConfirmBtn" disabled>
              ${ICONS.shieldAlert}<span>确认执行「${esc(actionLabel)}」</span>
            </button>
          </div>
        `,
        onMount(bodyEl) {
          const inputEl = bodyEl.querySelector('#pveProtectedConfirmInput');
          const confirmBtn = bodyEl.querySelector('#pveLockConfirmBtn');
          const cancelBtn = bodyEl.querySelector('#pveLockCancelBtn');
          const backdrop = document.getElementById('activeModalBackdrop');
          const closeBtn = document.getElementById('activeModalClose');

          inputEl?.addEventListener('input', () => {
            const matched = inputEl.value.trim() === targetName;
            if (confirmBtn) confirmBtn.disabled = !matched;
          });

          inputEl?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && inputEl.value.trim() === targetName) {
              finish({ confirmed: true, forceProtected: true, confirmVmName: targetName });
            }
          });

          confirmBtn?.addEventListener('click', () => {
            if (inputEl?.value.trim() !== targetName) return;
            finish({ confirmed: true, forceProtected: true, confirmVmName: targetName });
          });
          cancelBtn?.addEventListener('click', () => finish({ confirmed: false }));
          closeBtn?.addEventListener('click', () => finish({ confirmed: false }));
          backdrop?.addEventListener('click', (e) => {
            if (e.target === backdrop) finish({ confirmed: false });
          });

          setTimeout(() => inputEl?.focus(), 60);
        },
      });
    });
  }

  async function handlePowerAction(vm, action) {
    const caps = getCaps();
    if (!caps.canPower) {
      toast('当前 API Token 缺少 VM.PowerMgmt 权限，请先授权', 'warn');
      return;
    }

    const meta = POWER_ACTION_META[action] || { label: action, danger: true, disruptive: true };
    let payload = { action };

    if (vm.protected && meta.disruptive) {
      const check = await openProtectedLockModal({
        vm,
        actionLabel: meta.label,
      });
      if (!check?.confirmed) return;
      payload.forceProtected = true;
      payload.confirmVmName = check.confirmVmName;
    } else if (meta.disruptive) {
      const ok = await confirmAction({
        title: `确认${meta.label} #${vm.vmid} (${vm.name})？`,
        message:
          action === 'stop' || action === 'reset'
            ? '强制断电或硬件重置等同于直接拔掉电源，可能导致未保存数据丢失或文件系统损坏。'
            : `即将向 #${vm.vmid} (${vm.name}) 发送「${meta.label}」指令，确定继续吗？`,
        confirmLabel: `确认${meta.label}`,
        danger: meta.danger,
      });
      if (!ok) return;
    }

    const hostId = vm.hostId || state.activeHostId;
    if (hostId) payload.hostId = hostId;
    const key = `${vm.node}:${vm.type}:${vm.vmid}`;
    state.busyGuests.add(key);
    renderGuestsStage();

    try {
      const url = withHostQuery(
        `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/power`,
        hostId
      );
      await apiPost(url, payload);
      toast(`已向 #${vm.vmid} (${vm.name}) 下发「${meta.label}」指令`, 'ok');
      setTimeout(() => {
        if (!destroyed) fetchOverview({ silent: true });
      }, 900);
    } catch (err) {
      toast(err?.message || `${meta.label} 失败`, 'danger');
    } finally {
      state.busyGuests.delete(key);
      if (!destroyed && state.mainTab === 'guests') renderGuestsStage();
    }
  }

  /* ==========================================================================
   * 6. Apple Glass Native Canvas VNC Console Modal
   * ========================================================================== */
  async function openVncConsoleModal(vm) {
    const caps = getCaps();
    if (!caps.canConsole) {
      toast('当前 API Token 缺少 VM.Console 权限，请先在 PVE 授权', 'warn');
      return;
    }

    closeActiveVnc();
    closeModal(true);

    let host = document.getElementById('modalHost');
    if (!host) {
      host = document.createElement('div');
      host.id = 'modalHost';
      document.body.appendChild(host);
    }

    const vmLabel = `#${vm.vmid} ${vm.name || ''}`.trim();
    const fallbackExtUrl = safeUrl(state.data?.publicUrl || '');

    host.innerHTML = `
      <div class="vnc-modal-backdrop" id="pveVncBackdrop">
        <div class="vnc-modal" id="pveVncModal" role="dialog" aria-modal="true" aria-label="VNC 控制台 ${esc(vmLabel)}">
          <div class="vnc-toolbar">
            <div class="vnc-toolbar-left">
              <span class="pulse-dot warn ping" id="pveVncDot"></span>
              <span class="vnc-title truncate">${esc(vm.name || `VM ${vm.vmid}`)}</span>
              <span class="badge badge-neutral mono">#${esc(vm.vmid)} · ${esc(String(vm.type || 'qemu').toUpperCase())}</span>
              <span class="badge badge-accent mono" id="pveVncStatusPill">正在请求会话…</span>
              <span class="badge badge-neutral mono" id="pveVncResPill" style="display:none;"></span>
            </div>
            <div class="vnc-toolbar-right">
              <button type="button" class="btn btn-tonal btn-sm" id="btnVncCad" title="向远程虚拟机发送 Ctrl+Alt+Del 组合键">
                <span>Ctrl+Alt+Del</span>
              </button>
              <button type="button" class="btn btn-tonal btn-sm" id="btnVncFullscreen" title="切换全屏显示">
                ${ICONS.fullscreen}<span>全屏</span>
              </button>
              <button type="button" class="btn btn-tonal btn-sm" id="btnVncReconnect" title="重新建立 VNC 会话">
                ${ICONS.refresh}<span>重连</span>
              </button>
              <a
                class="btn btn-accent-outline btn-sm"
                id="btnVncNativeExt"
                href="${esc(fallbackExtUrl || '#')}"
                target="_blank"
                rel="noopener noreferrer"
                style="${fallbackExtUrl ? '' : 'display:none;'}"
              >${ICONS.extLink}<span>PVE 原生 ↗</span></a>
              <button type="button" class="btn btn-danger btn-sm" id="btnVncClose">
                ${ICONS.x}<span>断开</span>
              </button>
            </div>
          </div>

          <div class="vnc-stage" id="pveVncStage">
            <canvas id="pveVncCanvas" class="vnc-canvas" tabindex="0"></canvas>
            <div class="vnc-overlay" id="pveVncOverlay">
              <div class="vnc-overlay-card">
                <div class="vnc-overlay-spin">${ICONS.spinner}</div>
                <div class="vnc-overlay-title" id="pveVncOverlayTitle">正在申请 Proxmox VNC Ticket…</div>
                <div class="vnc-overlay-sub" id="pveVncOverlaySub">通过安全加密 WebSocket 代理直连 RFB 3.8 桌面</div>
                <button type="button" class="btn btn-primary btn-sm" id="btnVncOverlayRetry" style="display:none;margin-top:10px;">重新连接</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const backdrop = document.getElementById('pveVncBackdrop');
    const modalEl = document.getElementById('pveVncModal');
    const canvas = document.getElementById('pveVncCanvas');
    const dotEl = document.getElementById('pveVncDot');
    const statusPill = document.getElementById('pveVncStatusPill');
    const resPill = document.getElementById('pveVncResPill');
    const overlay = document.getElementById('pveVncOverlay');
    const overlayTitle = document.getElementById('pveVncOverlayTitle');
    const overlaySub = document.getElementById('pveVncOverlaySub');
    const overlayRetry = document.getElementById('btnVncOverlayRetry');
    const nativeExtEl = document.getElementById('btnVncNativeExt');

    let modalClosed = false;

    const setStatusUi = (st, detail = '') => {
      if (modalClosed) return;
      if (st === 'connected') {
        if (dotEl) dotEl.className = 'pulse-dot ok ping';
        if (statusPill) {
          statusPill.className = 'badge badge-ok mono';
          statusPill.textContent = detail === '演示模式' ? 'DEMO 演示' : '已连接';
        }
        if (overlay) overlay.style.display = 'none';
        canvas?.focus({ preventScroll: true });
      } else if (st === 'connecting') {
        if (dotEl) dotEl.className = 'pulse-dot warn ping';
        if (statusPill) {
          statusPill.className = 'badge badge-warn mono';
          statusPill.textContent = '连接中…';
        }
        if (overlay) overlay.style.display = 'flex';
        if (overlayTitle) overlayTitle.textContent = detail || '正在建立 VNC 连接…';
        if (overlaySub) overlaySub.textContent = 'RFB 3.8 握手与帧缓冲初始化';
        if (overlayRetry) overlayRetry.style.display = 'none';
      } else if (st === 'error') {
        if (dotEl) dotEl.className = 'pulse-dot danger';
        if (statusPill) {
          statusPill.className = 'badge badge-danger mono';
          statusPill.textContent = '连接异常';
        }
        if (overlay) overlay.style.display = 'flex';
        if (overlayTitle) overlayTitle.textContent = 'VNC 控制台连接失败';
        if (overlaySub) overlaySub.textContent = detail || '请检查 PVE 主机可达性、VM 运行状态或 VM.Console 权限';
        if (overlayRetry) overlayRetry.style.display = 'inline-flex';
      } else {
        if (dotEl) dotEl.className = 'pulse-dot muted';
        if (statusPill) {
          statusPill.className = 'badge badge-neutral mono';
          statusPill.textContent = '已断开';
        }
        if (overlay) overlay.style.display = 'flex';
        if (overlayTitle) overlayTitle.textContent = 'VNC 会话已断开';
        if (overlaySub) overlaySub.textContent = detail || '可点击重连重新接入控制台';
        if (overlayRetry) overlayRetry.style.display = 'inline-flex';
      }
    };

    const startSession = async () => {
      if (modalClosed) return;
      if (activeVncClient) {
        activeVncClient.disconnect();
        activeVncClient = null;
      }
      setStatusUi('connecting', '正在向后端申请 VNC Ticket…');

      const hostId = vm.hostId || state.activeHostId;
      try {
        const sessionUrl = withHostQuery(
          `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/vnc-session`,
          hostId
        );
        const session = await apiPost(sessionUrl, hostId ? { hostId } : {});
        if (modalClosed) return;

        const safeNative = safeUrl(session?.nativeConsoleUrl || state.data?.publicUrl || '');
        if (nativeExtEl) {
          if (safeNative) {
            nativeExtEl.href = safeNative;
            nativeExtEl.style.display = '';
          } else {
            nativeExtEl.style.display = 'none';
          }
        }

        const isDemo = Boolean(session?.isDemo || session?.demoMode || state.data?.mode === 'demo');
        const wsPath = safeUrl(session?.wsPath || '', { allowRelative: true }) || (String(session?.wsPath || '').startsWith('/') ? session.wsPath : '');

        activeVncClient = new VncClient(canvas, {
          wsUrl: wsPath,
          password: session?.vncTicket || '',
          demoMode: isDemo,
          vmLabel,
          onStateChange: (st, detail) => setStatusUi(st, detail),
          onResize: ({ width, height }) => {
            if (resPill && !modalClosed) {
              resPill.textContent = `${width}×${height}`;
              resPill.style.display = '';
            }
          },
        });
        activeVncClient.connect();
      } catch (err) {
        setStatusUi('error', err?.message || '申请 VNC 会话失败');
      }
    };

    const teardown = () => {
      if (modalClosed) return;
      modalClosed = true;
      if (document.fullscreenElement === modalEl && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      if (activeVncClient) {
        activeVncClient.disconnect();
        activeVncClient = null;
      }
      activeVncCleanup = null;
      if (host.contains(backdrop)) {
        host.innerHTML = '';
      }
    };

    activeVncCleanup = teardown;

    document.getElementById('btnVncClose')?.addEventListener('click', teardown);
    backdrop?.addEventListener('click', (e) => {
      if (e.target === backdrop) teardown();
    });

    document.getElementById('btnVncCad')?.addEventListener('click', () => {
      if (activeVncClient?.sendCtrlAltDel()) {
        toast('已发送 Ctrl+Alt+Del 到远程虚拟机', 'info');
      } else {
        toast('当前会话未处于实时连接状态', 'warn');
      }
    });

    document.getElementById('btnVncFullscreen')?.addEventListener('click', () => {
      if (!modalEl) return;
      if (document.fullscreenElement === modalEl) {
        document.exitFullscreen?.().catch(() => {});
      } else if (modalEl.requestFullscreen) {
        modalEl.requestFullscreen().catch(() => toast('当前浏览器阻止了全屏切换', 'warn'));
      }
    });

    document.getElementById('btnVncReconnect')?.addEventListener('click', () => startSession());
    overlayRetry?.addEventListener('click', () => startSession());

    await startSession();
  }

  /* ==========================================================================
   * 7. Right Drawer 1 — Hardware Config & Snapshots (Dual Tab)
   * ========================================================================== */
  async function openGuestDetailDrawer(vm, initialTab = 'hardware') {
    let activeTab = initialTab === 'snapshots' ? 'snapshots' : 'hardware';
    let detailData = null;
    let drawerClosed = false;
    const hostId = vm.hostId || state.activeHostId;
    const caps = getCaps();

    const renderDrawerProtectBtn = (el) => {
      const btn = el?.querySelector('#btn-pve-drawer-protect');
      if (!btn) return;
      const isProt = Boolean(vm.protected);
      btn.className = `btn ${isProt ? 'btn-danger' : 'btn-tonal'} btn-sm`;
      btn.innerHTML = `${isProt ? ICONS.unlock : ICONS.shield}<span>${isProt ? '取消核心保护' : '设为核心保护'}</span>`;
      btn.title = isProt ? '点击取消核心保护锁' : '设为核心保护节点，防止误关机或误回滚';
    };

    const bodyEl = openDrawer({
      title: `${vm.name || `VM ${vm.vmid}`}`,
      subtitle: `#${vm.vmid} · ${String(vm.type || 'qemu').toUpperCase()} · 宿主机 ${vm.node}`,
      width: 600,
      contentHtml: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:16px;flex-wrap:wrap;">
          <div class="seg-control" id="pve-drawer-tabs">
            <button type="button" class="${activeTab === 'hardware' ? 'active' : ''}" data-drawer-tab="hardware">硬件与网络</button>
            <button type="button" class="${activeTab === 'snapshots' ? 'active' : ''}" data-drawer-tab="snapshots">快照管理</button>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn ${vm.protected ? 'btn-danger' : 'btn-tonal'} btn-sm" id="btn-pve-drawer-protect">
              ${vm.protected ? ICONS.unlock : ICONS.shield}<span>${vm.protected ? '取消核心保护' : '设为核心保护'}</span>
            </button>
            <button type="button" class="btn btn-tonal btn-sm" id="btn-pve-drawer-refresh">${ICONS.refresh}<span>刷新</span></button>
          </div>
        </div>
        <div id="pve-drawer-stage">${skeletonCardsHtml(3, 'list')}</div>
      `,
      onMount(el) {
        bindSegmentedIndicators(el);
        el.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeTab = btn.getAttribute('data-drawer-tab') || 'hardware';
            el.querySelectorAll('[data-drawer-tab]').forEach((b) => {
              b.classList.toggle('active', b.getAttribute('data-drawer-tab') === activeTab);
            });
            bindSegmentedIndicators(el);
            renderDrawerStage(el);
          });
        });
        el.querySelector('#btn-pve-drawer-protect')?.addEventListener('click', async () => {
          await toggleGuestProtection(vm, {
            onUpdated: () => {
              renderDrawerProtectBtn(el);
              if (detailData) renderDrawerStage(el);
            },
          });
        });
        el.querySelector('#btn-pve-drawer-refresh')?.addEventListener('click', () => loadDetail(el));
      },
    });

    async function loadDetail(el) {
      const stage = el?.querySelector('#pve-drawer-stage');
      if (!stage) return;
      stage.innerHTML = skeletonCardsHtml(3, 'list');
      try {
        const url = withHostQuery(
          `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/detail`,
          hostId
        );
        detailData = await apiGet(url);
        if (drawerClosed || !document.body.contains(el)) return;
        renderDrawerStage(el);
      } catch (err) {
        if (drawerClosed || !document.body.contains(el)) return;
        stage.innerHTML = emptyStateHtml({
          title: '详情加载失败',
          desc: err?.message || '无法读取虚拟机配置与快照',
        });
      }
    }

    function renderDrawerStage(el) {
      const stage = el?.querySelector('#pve-drawer-stage');
      if (!stage || !detailData) return;

      const guest = detailData.guest || vm;
      const cfg = detailData.config || {};
      const snapshots = Array.isArray(detailData.snapshots) ? detailData.snapshots : [];

      if (activeTab === 'hardware') {
        const disks = Array.isArray(cfg.disks) ? cfg.disks : [];
        const nics = Array.isArray(cfg.nics) ? cfg.nics : [];
        const hostpci = Array.isArray(cfg.hostpci) ? cfg.hostpci : [];
        const ips = Array.from(
          new Set([
            ...(Array.isArray(cfg.ips) ? cfg.ips : []),
            ...(guest.ipHint ? [guest.ipHint] : []),
          ].filter(Boolean))
        );
        const hasGpuPci = hostpci.some((p) => /gpu|amd|vga|radeon|nvidia|0300|pcie/i.test(String(typeof p === 'string' ? p : JSON.stringify(p))));

        stage.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:16px;">
            <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">
              <div class="stat-mini">
                <span class="stat-mini-label">处理器拓扑</span>
                <span class="stat-mini-value">${esc(cfg.sockets || 1)} × ${esc(cfg.cores || guest.cpus || 1)} 核</span>
              </div>
              <div class="stat-mini">
                <span class="stat-mini-label">分配内存</span>
                <span class="stat-mini-value">${cfg.memoryMb ? `${esc(cfg.memoryMb)} MB` : esc(fmtBytes(guest.maxmem))}</span>
              </div>
              <div class="stat-mini">
                <span class="stat-mini-label">开机自启 / 保护</span>
                <span class="stat-mini-value" style="font-size:14px;">
                  ${cfg.onboot ? '开机自启' : '手动启动'} · ${cfg.protection || vm.protected ? '已保护' : '标准'}
                </span>
              </div>
              <div class="stat-mini">
                <span class="stat-mini-label">系统类型 (OS Type)</span>
                <span class="stat-mini-value" style="font-size:14px;">${esc(cfg.ostype || (vm.type === 'lxc' ? 'Linux Container' : 'l26'))}</span>
              </div>
            </div>

            ${
              hostpci.length
                ? `
                  <div class="pve-pci-warn">
                    <div style="display:flex;align-items:center;gap:8px;font-weight:700;color:var(--warn-text);">
                      ${ICONS.shieldAlert}
                      <span>检测到 PCI / 硬件直通设备 (${hostpci.length})</span>
                    </div>
                    <p style="font-size:12px;color:var(--text-secondary);margin-top:5px;line-height:1.55;">
                      ${
                        hasGpuPci
                          ? '包含 GPU / AMD 显卡直通设备：关机或重启请务必优先使用「优雅关机」，避免强制断电或硬件重置引发宿主机 PCI Reset Bug。'
                          : '挂载了物理 PCI 直通设备：请优先执行优雅关机，并注意直通虚拟机通常不支持带内存状态快照。'
                      }
                    </p>
                    <div class="pve-pci-list">
                      ${hostpci
                        .map((item) => {
                          const label = typeof item === 'string' ? item : `${item.key || item.id || 'hostpci'}: ${item.value || item.device || JSON.stringify(item)}`;
                          return `<div class="mono pve-pci-item">${esc(label)}</div>`;
                        })
                        .join('')}
                    </div>
                  </div>
                `
                : ''
            }

            <div class="mesh-inset-group">
              <div class="mesh-inset-header">
                <span class="mesh-inset-title">关联 IP 清单 (${ips.length})</span>
              </div>
              <div class="mesh-inset-card">
                ${
                  ips.length
                    ? ips
                        .map(
                          (ip) => `
                            <div class="mesh-ip-list-row">
                              <span class="mesh-ip-list-val">${esc(ip)}</span>
                              <button type="button" class="btn btn-tonal btn-sm" data-drawer-copy="${esc(ip)}">${ICONS.copy}<span>复制</span></button>
                            </div>
                          `
                        )
                        .join('')
                    : `<div class="mesh-inset-row"><span class="muted">未检测到 IP（可安装 QEMU Guest Agent 或在 PVE 主机配置中补充静态 IP 映射）</span></div>`
                }
              </div>
            </div>

            <div class="mesh-inset-group">
              <div class="mesh-inset-header">
                <span class="mesh-inset-title">磁盘存储清单 (${disks.length})</span>
              </div>
              <div class="mesh-inset-card">
                ${
                  disks.length
                    ? disks
                        .map((d) => {
                          const k = typeof d === 'string' ? d.split(':')[0] : d.key || d.bus || 'disk';
                          const v = typeof d === 'string' ? d.slice(k.length + 1).trim() || d : d.value || d.spec || d.volume || '';
                          return `
                            <div class="mesh-inset-row">
                              <span class="mesh-inset-key mono">${esc(k)}</span>
                              <span class="mesh-inset-val mono" style="word-break:break-all;font-size:11.5px;">${esc(v)}</span>
                            </div>
                          `;
                        })
                        .join('')
                    : `<div class="mesh-inset-row"><span class="muted">无磁盘明细信息</span></div>`
                }
              </div>
            </div>

            <div class="mesh-inset-group">
              <div class="mesh-inset-header">
                <span class="mesh-inset-title">网卡与 MAC (${nics.length})</span>
              </div>
              <div class="mesh-inset-card">
                ${
                  nics.length
                    ? nics
                        .map((n) => {
                          const k = typeof n === 'string' ? n.split(':')[0] : n.key || n.name || 'net';
                          const v = typeof n === 'string' ? n.slice(k.length + 1).trim() || n : n.value || n.spec || [n.model, n.mac, n.bridge].filter(Boolean).join(', ');
                          return `
                            <div class="mesh-inset-row">
                              <span class="mesh-inset-key mono">${esc(k)}</span>
                              <span class="mesh-inset-val mono" style="word-break:break-all;font-size:11.5px;">${esc(v)}</span>
                            </div>
                          `;
                        })
                        .join('')
                    : `<div class="mesh-inset-row"><span class="muted">无网卡明细信息</span></div>`
                }
              </div>
            </div>
          </div>
        `;

        stage.querySelectorAll('[data-drawer-copy]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const val = btn.getAttribute('data-drawer-copy') || '';
            if (val) copyText(val, `已复制 ${val}`);
          });
        });
      } else {
        // Snapshots Tab
        const isQemu = String(vm.type || 'qemu').toLowerCase() === 'qemu';
        const filteredSnaps = snapshots.filter((s) => s.name !== 'current');

        stage.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:18px;">
            <div class="tonal-panel">
              <div style="font-size:13.5px;font-weight:700;margin-bottom:12px;">新建快照</div>
              <form id="pveCreateSnapForm" style="display:flex;flex-direction:column;gap:12px;">
                <div class="field">
                  <label for="pveSnapName">
                    <span>快照名称</span>
                    <span class="hint">字母开头，仅含字母/数字/_/-</span>
                  </label>
                  <input id="pveSnapName" type="text" autocomplete="off" placeholder="例如：before_upgrade_2026" maxlength="40" ${!caps.canSnapshot ? 'disabled' : ''} />
                  <div id="pveSnapNameHint" class="mesh-rename-rule-hint" style="display:none;"></div>
                </div>
                <div class="field">
                  <label for="pveSnapDesc"><span>备注说明（可选）</span></label>
                  <input id="pveSnapDesc" type="text" autocomplete="off" placeholder="记录此次变更背景" ${!caps.canSnapshot ? 'disabled' : ''} />
                </div>
                ${
                  isQemu
                    ? `
                      <div class="field-inline" style="background:var(--bg-card);">
                        <div>
                          <div style="font-size:12.5px;font-weight:600;">同时保存内存状态 (VM State)</div>
                          <div class="muted" style="font-size:11.5px;">开启后可热回滚至当前运行瞬间（直通 PCI 设备建议关闭）</div>
                        </div>
                        <label class="switch">
                          <input type="checkbox" id="pveSnapVmstate" ${!caps.canSnapshot ? 'disabled' : ''} />
                          <span class="switch-thumb"></span>
                        </label>
                      </div>
                    `
                    : ''
                }
                <div style="display:flex;justify-content:flex-end;gap:8px;align-items:center;">
                  ${!caps.canSnapshot ? `<span class="muted" style="font-size:11.5px;margin-right:auto;">缺少 VM.Snapshot 权限</span>` : ''}
                  <button type="submit" class="btn btn-primary btn-sm" id="btnPveSnapSubmit" ${!caps.canSnapshot ? 'disabled' : ''}>
                    ${ICONS.camera}<span>创建快照</span>
                  </button>
                </div>
              </form>
            </div>

            <div>
              <div class="mesh-inset-header" style="margin-bottom:8px;">
                <span class="mesh-inset-title">快照时间线 (${filteredSnaps.length})</span>
              </div>
              ${
                filteredSnaps.length
                  ? `
                    <div class="pve-snap-timeline">
                      ${filteredSnaps
                        .map(
                          (sn) => `
                            <div class="pve-snap-item">
                              <div class="pve-snap-dot"></div>
                              <div class="pve-snap-card">
                                <div class="pve-snap-head">
                                  <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0;">
                                    <span class="mono" style="font-weight:700;font-size:13px;color:var(--text-primary);">${esc(sn.name)}</span>
                                    ${sn.vmstate ? badgeHtml('含内存状态', 'indigo') : badgeHtml('仅磁盘', 'neutral')}
                                    ${sn.parent ? `<span class="muted mono" style="font-size:11px;">父级: ${esc(sn.parent)}</span>` : ''}
                                  </div>
                                  <span class="muted mono" style="font-size:11px;flex-shrink:0;">${esc(fmtEpoch(sn.snaptime))}</span>
                                </div>
                                ${sn.description ? `<div class="pve-snap-desc">${esc(sn.description)}</div>` : ''}
                                <div class="pve-snap-actions">
                                  <button type="button" class="btn btn-tonal btn-sm" data-snap-rollback="${esc(sn.name)}" ${!caps.canSnapshot ? 'disabled title="需要 VM.Snapshot 权限"' : ''}>回滚到此快照</button>
                                  <button type="button" class="btn btn-danger btn-sm" data-snap-delete="${esc(sn.name)}" ${!caps.canSnapshot ? 'disabled title="需要 VM.Snapshot 权限"' : ''}>删除</button>
                                </div>
                              </div>
                            </div>
                          `
                        )
                        .join('')}
                    </div>
                  `
                  : emptyStateHtml({
                      title: '暂无快照记录',
                      desc: '可在上方创建变更前快照以便随时快速回滚',
                    })
              }
            </div>
          </div>
        `;

        const nameInput = stage.querySelector('#pveSnapName');
        const nameHint = stage.querySelector('#pveSnapNameHint');
        const submitBtn = stage.querySelector('#btnPveSnapSubmit');

        const validateSnapName = () => {
          const val = (nameInput?.value || '').trim();
          if (!val) {
            if (nameHint) nameHint.style.display = 'none';
            if (submitBtn) submitBtn.disabled = !caps.canSnapshot || true;
            return false;
          }
          const ok = SNAP_NAME_REGEX.test(val);
          if (nameHint) {
            nameHint.style.display = 'flex';
            nameHint.className = `mesh-rename-rule-hint ${ok ? 'is-valid' : 'is-invalid'}`;
            nameHint.textContent = ok
              ? '快照名称符合 PVE 规范 [a-zA-Z][a-zA-Z0-9_-]'
              : '必须以英文字母开头，且仅允许英文字母、数字、下划线 _ 和连字符 -';
          }
          if (submitBtn) submitBtn.disabled = !caps.canSnapshot || !ok;
          return ok;
        };

        if (submitBtn) submitBtn.disabled = true;
        nameInput?.addEventListener('input', validateSnapName);

        stage.querySelector('#pveCreateSnapForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!caps.canSnapshot || !validateSnapName()) return;
          const snapname = nameInput.value.trim();
          const description = (stage.querySelector('#pveSnapDesc')?.value || '').trim();
          const vmstate = Boolean(stage.querySelector('#pveSnapVmstate')?.checked);

          submitBtn.disabled = true;
          submitBtn.innerHTML = `${ICONS.spinner}<span>创建中…</span>`;
          try {
            const url = withHostQuery(
              `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/snapshots`,
              hostId
            );
            await apiPost(url, { snapname, description, vmstate, ...(hostId ? { hostId } : {}) });
            toast(`已提交快照「${snapname}」创建任务`, 'ok');
            await loadDetail(el);
          } catch (err) {
            toast(err?.message || '创建快照失败', 'danger');
            submitBtn.disabled = false;
            submitBtn.innerHTML = `${ICONS.camera}<span>创建快照</span>`;
          }
        });

        stage.querySelectorAll('[data-snap-rollback]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const snapname = btn.getAttribute('data-snap-rollback') || '';
            if (!snapname || !caps.canSnapshot) return;
            const body = { ...(hostId ? { hostId } : {}) };

            if (vm.protected) {
              const check = await openProtectedLockModal({
                vm,
                actionLabel: `回滚快照 ${snapname}`,
                actionDesc: '回滚快照将覆盖当前虚拟机磁盘与运行状态。',
              });
              if (!check?.confirmed) return;
              body.forceProtected = true;
              body.confirmVmName = check.confirmVmName;
            } else {
              const ok = await confirmAction({
                title: `确认回滚至快照「${snapname}」？`,
                message: `节点 #${vm.vmid} (${vm.name}) 当前未保存的数据将被该快照状态覆盖。`,
                confirmLabel: '确认回滚',
                danger: true,
              });
              if (!ok) return;
            }

            try {
              const url = withHostQuery(
                `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/snapshots/${encodeURIComponent(snapname)}/rollback`,
                hostId
              );
              await apiPost(url, body);
              toast(`已下发回滚至快照「${snapname}」任务`, 'ok');
              await loadDetail(el);
              fetchOverview({ silent: true });
            } catch (err) {
              toast(err?.message || '快照回滚失败', 'danger');
            }
          });
        });

        stage.querySelectorAll('[data-snap-delete]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const snapname = btn.getAttribute('data-snap-delete') || '';
            if (!snapname || !caps.canSnapshot) return;
            const ok = await confirmAction({
              title: `删除快照「${snapname}」？`,
              message: '快照删除后无法恢复，但不会影响虚拟机当前运行状态。',
              confirmLabel: '确认删除',
              danger: true,
            });
            if (!ok) return;

            try {
              const url = withHostQuery(
                `/api/pve/nodes/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.type)}/${encodeURIComponent(vm.vmid)}/snapshots/${encodeURIComponent(snapname)}`,
                hostId
              );
              await apiDelete(url);
              toast(`快照「${snapname}」已删除`, 'ok');
              await loadDetail(el);
            } catch (err) {
              toast(err?.message || '删除快照失败', 'danger');
            }
          });
        });
      }
    }

    await loadDetail(bodyEl);
  }

  /* ==========================================================================
   * 8. Right Drawer 2 — Multi-PVE Host Connection & API Token Config Drawer
   * ========================================================================== */
  async function openHostConfigDrawer(initialEditId = null) {
    await fetchHostsSilent();

    let editingId = initialEditId && initialEditId !== '__new__'
      ? String(initialEditId)
      : null;
    let testResult = null;
    let testing = false;
    let saving = false;

    const getEditingHost = () => (editingId ? state.hosts.find((h) => h.id === editingId) || null : null);

    const bodyEl = openDrawer({
      title: 'PVE 节点连接配置',
      subtitle: '添加、编辑或测试多台 Proxmox VE 管理节点（独立证书策略与保护锁）',
      width: 630,
      contentHtml: `<div id="pve-host-drawer-root"></div>`,
    });

    function renderDrawerContent() {
      const root = bodyEl?.querySelector('#pve-host-drawer-root');
      if (!root) return;

      const curEdit = getEditingHost();
      const isEditMode = Boolean(curEdit);

      root.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:20px;">
          <!-- Upper Section: Configured Hosts List -->
          <div class="mesh-inset-group">
            <div class="mesh-inset-header">
              <span class="mesh-inset-title">已配置的 PVE 主机 (${state.hosts.length})</span>
              ${
                isEditMode
                  ? `<button type="button" class="btn btn-tonal btn-sm" id="btnPveHostNewMode">${ICONS.plus}<span>切换为新增主机</span></button>`
                  : ''
              }
            </div>

            ${
              state.hosts.length
                ? `
                  <div class="pve-host-list">
                    ${state.hosts
                      .map((h) => {
                        const isActive = h.id === state.activeHostId;
                        const isEditing = h.id === editingId;
                        return `
                          <div class="pve-host-list-card ${isActive ? 'is-active' : ''} ${isEditing ? 'is-editing' : ''}">
                            <div class="pve-host-card-top">
                              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
                                <span class="pulse-dot ${h.status === 'error' ? 'danger' : 'ok'}"></span>
                                <span style="font-weight:700;font-size:13.5px;color:var(--text-primary);">${esc(h.name)}</span>
                                ${isActive ? badgeHtml('当前使用', 'accent') : ''}
                                ${h.tlsInsecure ? badgeHtml('允许自签证书', 'warn') : badgeHtml('严格 TLS', 'ok')}
                                ${h.source === 'env' ? badgeHtml('环境变量', 'neutral') : ''}
                              </div>
                              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                                ${
                                  !isActive
                                    ? `<button type="button" class="btn btn-tonal btn-sm" data-host-use="${esc(h.id)}">切换</button>`
                                    : ''
                                }
                                <button type="button" class="btn btn-tonal btn-sm" data-host-test="${esc(h.id)}">测试</button>
                                ${
                                  !h.readOnly
                                    ? `<button type="button" class="btn btn-tonal btn-sm" data-host-edit="${esc(h.id)}">编辑</button>
                                       <button type="button" class="btn btn-danger btn-sm" data-host-del="${esc(h.id)}">删除</button>`
                                    : ''
                                }
                              </div>
                            </div>
                            <div class="pve-host-card-meta mono">
                              <span>API: ${esc(h.apiUrl || '—')}</span>
                              <span>Token: ${esc(h.tokenMasked || (h.hasToken ? '已配置（已脱敏）' : '未配置'))}</span>
                            </div>
                            ${
                              h.protectedVmids.length
                                ? `<div class="chip-row" style="margin-top:6px;">
                                     <span class="muted" style="font-size:11px;">核心保护锁：</span>
                                     ${h.protectedVmids.map((id) => `<span class="badge badge-danger mono" style="padding:1px 7px;font-size:10.5px;">#${esc(id)}</span>`).join('')}
                                   </div>`
                                : ''
                            }
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
                : `
                  <div class="tonal-panel" style="text-align:center;padding:18px;">
                    <div style="font-weight:600;color:var(--text-primary);font-size:13px;">尚未添加 PVE 管理主机</div>
                    <div class="muted" style="font-size:12px;margin-top:4px;">请在下方填写您的 Proxmox VE API 地址与 API Token 并测试连接</div>
                  </div>
                `
            }
          </div>

          <!-- Lower Section: Add / Edit Host Form -->
          <div class="bento-card" style="padding:18px;border-radius:18px;box-shadow:var(--shadow-xs);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
              <div>
                <div style="font-size:14.5px;font-weight:700;color:var(--text-primary);">
                  ${isEditMode ? `编辑 PVE 主机 · ${esc(curEdit.name)}` : '新增 PVE 主机'}
                </div>
                <div class="muted" style="font-size:11.5px;margin-top:2px;">
                  ${isEditMode ? '修改连接参数后可先测试权限再保存' : '支持添加多台独立或集群 PVE 节点'}
                </div>
              </div>
              ${
                isEditMode
                  ? `<button type="button" class="btn btn-ghost btn-sm" id="btnPveCancelEdit">取消编辑</button>`
                  : ''
              }
            </div>

            <form id="pveHostForm" class="form-grid">
              <div class="field">
                <label for="pveFormName"><span>节点显示名称 *</span></label>
                <input id="pveFormName" type="text" required placeholder="例如：主力 PVE / 实验室 PVE" value="${esc(curEdit?.name || '')}" />
              </div>

              <div class="field">
                <label for="pveFormApiUrl"><span>PVE API 地址 *</span></label>
                <input id="pveFormApiUrl" type="url" required placeholder="https://10.0.0.10:8006" value="${esc(curEdit?.apiUrl || '')}" />
              </div>

              <div class="field field-full">
                <label for="pveFormToken">
                  <span>API Token 授权密钥 ${isEditMode ? '（留空保持不变）' : '*'}</span>
                  <span class="hint mono">USER@REALM!TOKENID=SECRET</span>
                </label>
                <input
                  id="pveFormToken"
                  type="password"
                  autocomplete="new-password"
                  ${isEditMode ? '' : 'required'}
                  placeholder="${isEditMode ? '留空表示保持当前已保存的密钥不变' : 'user@pam!homenet=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'}"
                />
              </div>

              <div class="field field-full">
                <details class="details-fold">
                  <summary>
                    <span>Proxmox VE 最小权限 API Token 授权指引</span>
                    <span class="muted" style="font-size:11px;">点击展开</span>
                  </summary>
                  <div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;line-height:1.55;">
                      建议取消勾选「Privilege Separation」或为独立 Token 创建最小权限角色，按需授予审计、电源、快照与 VNC 控制台权限：
                    </div>
                    <div class="code-block" style="font-size:11.5px;">${esc(PVE_ACL_EXAMPLE)}</div>
                    <div style="margin-top:8px;display:flex;justify-content:flex-end;">
                      <button type="button" class="btn btn-tonal btn-sm" id="btnPveFormCopyAcl">${ICONS.copy}<span>复制命令</span></button>
                    </div>
                  </div>
                </details>
              </div>

              <div class="field field-full">
                <div class="field-inline">
                  <div>
                    <div style="font-size:12.5px;font-weight:600;color:var(--text-primary);">允许自签 / 不安全 TLS 证书</div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">仅作用于此 PVE 主机 API 与 VNC 代理连接，不影响系统全局 TLS 安全校验</div>
                  </div>
                  <label class="switch">
                    <input type="checkbox" id="pveFormTlsInsecure" ${curEdit ? (curEdit.tlsInsecure ? 'checked' : '') : 'checked'} />
                    <span class="switch-thumb"></span>
                  </label>
                </div>
              </div>

              <div class="field field-full">
                <label for="pveFormPublicUrl">
                  <span>原生 PVE Web 入口（可选）</span>
                  <span class="hint">用于顶部「PVE 原生面板 ↗」外链</span>
                </label>
                <input id="pveFormPublicUrl" type="url" placeholder="https://pve.example.com:8006" value="${esc(curEdit?.publicUrl || '')}" />
              </div>

              <div class="field">
                <label for="pveFormProtected">
                  <span>核心保护 VMIDs</span>
                  <span class="hint">逗号分隔，防误关机</span>
                </label>
                <input id="pveFormProtected" type="text" placeholder="100, 101" value="${esc(formatProtectedVmids(curEdit?.protectedVmids))}" />
              </div>

              <div class="field">
                <label for="pveFormIpMap">
                  <span>VM IP 静态映射（可选）</span>
                  <span class="hint">无 Guest Agent 时展示</span>
                </label>
                <input id="pveFormIpMap" type="text" placeholder="100=10.0.0.2, 101=10.0.0.11" value="${esc(formatVmIpMap(curEdit?.vmIpMap))}" />
              </div>

              <div class="field field-full" id="pveHostTestResultHost"></div>

              <div class="field field-full" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:4px;">
                <button type="button" class="btn btn-accent-outline" id="btnPveTestConn" ${testing ? 'disabled' : ''}>
                  ${testing ? ICONS.spinner : ICONS.bolt}
                  <span>${testing ? '正在检测连接与权限…' : '测试连接并检测权限'}</span>
                </button>
                <button type="submit" class="btn btn-primary" id="btnPveSaveHost" ${saving ? 'disabled' : ''}>
                  ${saving ? ICONS.spinner : ICONS.check}
                  <span>${saving ? '保存中…' : isEditMode ? '更新配置' : '保存配置'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      renderTestResultPanel(root);
      bindHostDrawerEvents(root);
    }

    function renderTestResultPanel(root) {
      const host = root.querySelector('#pveHostTestResultHost');
      if (!host) return;
      if (!testResult) {
        host.innerHTML = '';
        return;
      }

      if (!testResult.ok) {
        host.innerHTML = `
          <div class="pve-test-card is-error">
            <div style="display:flex;align-items:center;gap:8px;font-weight:700;color:var(--danger-text);">
              ${ICONS.x}<span>连接测试失败</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">${esc(testResult.error || '无法连接到目标 PVE API')}</div>
          </div>
        `;
        return;
      }

      const caps = testResult.capabilities || {};
      const capItems = [
        { key: 'canAudit', label: 'VM.Audit', desc: '监控与审计', ok: caps.canAudit !== false },
        { key: 'canPower', label: 'VM.PowerMgmt', desc: '电源控制', ok: Boolean(caps.canPower) },
        { key: 'canSnapshot', label: 'VM.Snapshot', desc: '快照管理', ok: Boolean(caps.canSnapshot) },
        { key: 'canConsole', label: 'VM.Console', desc: 'VNC 控制台', ok: Boolean(caps.canConsole) },
      ];

      host.innerHTML = `
        <div class="pve-test-card is-ok">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;font-weight:700;color:var(--ok-text);">
              ${ICONS.check}
              <span>连接成功${testResult.version ? ` · PVE ${esc(testResult.version)}` : ''}</span>
            </div>
            <div class="mono muted" style="font-size:11px;">
              ${testResult.nodeCount ? `${esc(testResult.nodeCount)} 节点` : ''}${testResult.latencyMs ? ` · ${esc(testResult.latencyMs)} ms` : ''}
            </div>
          </div>
          <div class="pve-cap-grid">
            ${capItems
              .map(
                (c) => `
                  <div class="pve-cap-cell ${c.ok ? 'is-ok' : 'is-miss'}">
                    <span class="pve-cap-icon">${c.ok ? ICONS.check : ICONS.x}</span>
                    <div>
                      <div class="mono" style="font-size:11.5px;font-weight:700;">${esc(c.label)}</div>
                      <div style="font-size:10.5px;opacity:0.85;">${esc(c.desc)}</div>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    function readFormPayload(root) {
      const name = (root.querySelector('#pveFormName')?.value || '').trim();
      const url = (root.querySelector('#pveFormApiUrl')?.value || '').trim();
      const apiToken = (root.querySelector('#pveFormToken')?.value || '').trim();
      const tlsInsecure = Boolean(root.querySelector('#pveFormTlsInsecure')?.checked);
      const publicUrl = (root.querySelector('#pveFormPublicUrl')?.value || '').trim();
      const protectedVmids = parseProtectedVmidsInput(root.querySelector('#pveFormProtected')?.value || '');
      const vmIpHints = parseVmIpMapInput(root.querySelector('#pveFormIpMap')?.value || '');

      return {
        name,
        url,
        ...(apiToken ? { apiToken } : {}),
        tlsInsecure,
        publicUrl,
        protectedVmids,
        vmIpHints,
        ...(editingId ? { id: editingId } : {}),
      };
    }

    async function runHostTest(payload, root) {
      testing = true;
      const btn = root.querySelector('#btnPveTestConn');
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `${ICONS.spinner}<span>正在检测连接与权限…</span>`;
      }
      try {
        const res = await apiPost('/api/pve/hosts/test', {
          id: payload.id || '',
          url: payload.url || '',
          apiToken: payload.apiToken || '',
          tlsInsecure: payload.tlsInsecure,
        });
        testResult = {
          ok: res?.ok !== false,
          version: formatPveVersion(res?.version),
          nodeCount: res?.nodeCount ?? (Array.isArray(res?.nodes) ? res.nodes.length : 0),
          latencyMs: res?.latencyMs || null,
          capabilities: res?.capabilities || {},
          error: res?.error || res?.message || '',
        };
        toast(testResult.ok ? 'PVE 连接与权限矩阵检测完成' : testResult.error || '连接失败', testResult.ok ? 'ok' : 'danger');
      } catch (err) {
        testResult = { ok: false, error: err?.message || '连接测试失败' };
        toast(testResult.error, 'danger');
      } finally {
        testing = false;
        renderTestResultPanel(root);
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = `${ICONS.bolt}<span>测试连接并检测权限</span>`;
        }
      }
    }

    function bindHostDrawerEvents(root) {
      root.querySelector('#btnPveHostNewMode')?.addEventListener('click', () => {
        editingId = null;
        testResult = null;
        renderDrawerContent();
      });

      root.querySelector('#btnPveCancelEdit')?.addEventListener('click', () => {
        editingId = null;
        testResult = null;
        renderDrawerContent();
      });

      root.querySelector('#btnPveFormCopyAcl')?.addEventListener('click', () => {
        copyText(PVE_ACL_EXAMPLE, '已复制 PVE 最小权限授权命令');
      });

      root.querySelectorAll('[data-host-use]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-host-use') || '';
          if (!id) return;
          state.activeHostId = id;
          localStorage.setItem(STORAGE_ACTIVE_HOST, id);
          closeDrawer(false);
          await fetchOverview({ silent: true, showToast: true });
        });
      });

      root.querySelectorAll('[data-host-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          editingId = btn.getAttribute('data-host-edit') || null;
          testResult = null;
          renderDrawerContent();
        });
      });

      root.querySelectorAll('[data-host-test]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-host-test') || '';
          const h = state.hosts.find((item) => item.id === id);
          if (!h) return;
          editingId = h.id;
          testResult = null;
          renderDrawerContent();
          const freshRoot = bodyEl?.querySelector('#pve-host-drawer-root');
          if (freshRoot) {
            await runHostTest({ id: h.id, url: h.apiUrl, tlsInsecure: h.tlsInsecure }, freshRoot);
          }
        });
      });

      root.querySelectorAll('[data-host-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-host-del') || '';
          const h = state.hosts.find((item) => item.id === id);
          if (!h) return;
          const ok = await confirmAction({
            title: `移除 PVE 主机「${h.name}」？`,
            message: '仅从 HomeNet Hub 移除该连接配置与密钥，不会影响 Proxmox VE 宿主机上的任何虚拟机。',
            confirmLabel: '确认移除',
            danger: true,
          });
          if (!ok) return;
          try {
            await apiDelete(`/api/pve/hosts/${encodeURIComponent(id)}`);
            toast(`已移除 PVE 主机「${h.name}」`, 'ok');
            if (editingId === id) editingId = null;
            if (state.activeHostId === id) {
              state.activeHostId = '';
              localStorage.removeItem(STORAGE_ACTIVE_HOST);
            }
            await fetchHostsSilent();
            renderDrawerContent();
            fetchOverview({ silent: true });
          } catch (err) {
            toast(err?.message || '删除 PVE 主机失败', 'danger');
          }
        });
      });

      root.querySelector('#btnPveTestConn')?.addEventListener('click', async () => {
        const payload = readFormPayload(root);
        if (!payload.url) {
          toast('请先填写 PVE API 地址', 'warn');
          return;
        }
        if (!editingId && !payload.apiToken) {
          toast('请先填写 API Token 授权密钥', 'warn');
          return;
        }
        await runHostTest(payload, root);
      });

      root.querySelector('#pveHostForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = readFormPayload(root);
        if (!payload.name || !payload.url) {
          toast('请填写节点显示名称和 PVE API 地址', 'warn');
          return;
        }
        if (!safeUrl(payload.url)) {
          toast('PVE API 地址格式无效，需以 http:// 或 https:// 开头', 'warn');
          return;
        }
        if (payload.publicUrl && !safeUrl(payload.publicUrl)) {
          toast('原生 PVE Web 入口格式无效，需以 http:// 或 https:// 开头', 'warn');
          return;
        }
        if (!editingId && !payload.apiToken) {
          toast('新增 PVE 主机时必须填写 API Token 授权密钥', 'warn');
          return;
        }

        saving = true;
        const saveBtn = root.querySelector('#btnPveSaveHost');
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.innerHTML = `${ICONS.spinner}<span>保存中…</span>`;
        }

        try {
          let saved;
          if (editingId) {
            saved = await apiPatch(`/api/pve/hosts/${encodeURIComponent(editingId)}`, payload);
            toast(`已更新 PVE 主机「${payload.name}」配置`, 'ok');
          } else {
            saved = await apiPost('/api/pve/hosts', payload);
            const newId = saved?.host?.id || saved?.id || '';
            if (newId) {
              state.activeHostId = String(newId);
              localStorage.setItem(STORAGE_ACTIVE_HOST, state.activeHostId);
            }
            toast(`已添加 PVE 主机「${payload.name}」`, 'ok');
          }
          editingId = null;
          testResult = null;
          await fetchHostsSilent();
          renderDrawerContent();
          await fetchOverview({ silent: true });
        } catch (err) {
          toast(err?.message || '保存 PVE 主机配置失败', 'danger');
        } finally {
          saving = false;
          if (saveBtn && document.body.contains(saveBtn)) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = `${ICONS.check}<span>${editingId ? '更新配置' : '保存配置'}</span>`;
          }
        }
      });
    }

    renderDrawerContent();
  }

  /* ==========================================================================
   * 9. Tab 2 — Storage Pools & 1-Hour RRD Performance Trends
   * ========================================================================== */
  function renderStoragePane() {
    const pane = containerEl.querySelector('#pve-storage-pane');
    if (!pane) return;

    const storages = Array.isArray(state.data?.storages) ? state.data.storages : [];
    const rrd = Array.isArray(state.data?.rrd) ? state.data.rrd : [];

    pane.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:18px;">
        <section>
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">
                <span>存储池状态墙</span>
                <span class="badge badge-teal mono">${storages.length} 个存储池</span>
              </div>
              <div class="section-sub">实时容量水位、支持内容类型与离线池即时告警</div>
            </div>
          </div>

          ${
            storages.length
              ? `
                <div class="bento-grid-3">
                  ${storages
                    .map((st) => {
                      const active = st.active !== false;
                      const usedPct = Math.max(0, Math.min(100, Number(st.usedPct) || (st.total ? (st.used / st.total) * 100 : 0)));
                      const tone = !active ? 'danger' : pctTone(usedPct, true);
                      const contentTags = Array.isArray(st.content)
                        ? st.content
                        : String(st.content || '')
                            .split(/[,\s]+/)
                            .map((s) => s.trim())
                            .filter(Boolean);

                      return `
                        <article class="bento-card pve-storage-card ${active ? '' : 'is-offline'}">
                          <div class="pve-storage-top">
                            <div style="min-width:0;">
                              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <span style="font-size:15px;font-weight:700;color:var(--text-primary);">${esc(st.storage)}</span>
                                <span class="badge badge-neutral mono">${esc(st.type || 'storage')}</span>
                                ${!active ? badgeHtml('离线告警', 'danger') : badgeHtml('在线', 'ok')}
                              </div>
                              <div class="muted mono" style="font-size:11.5px;margin-top:3px;">宿主机 ${esc(st.node || '—')}</div>
                            </div>
                            ${ringGaugeSvg(active ? usedPct : 0, {
                              size: 64,
                              stroke: 6,
                              tone,
                              label: active ? `${Math.round(usedPct)}%` : 'OFF',
                            })}
                          </div>

                          <div class="tonal-panel" style="padding:11px 13px;">
                            <div style="display:flex;justify-content:space-between;font-size:12px;">
                              <span class="muted">已用 / 总计</span>
                              <span class="mono" style="font-weight:600;">${esc(fmtBytes(st.used))} / ${esc(fmtBytes(st.total))}</span>
                            </div>
                            <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:5px;">
                              <span class="muted">剩余可用</span>
                              <span class="mono">${esc(fmtBytes(st.avail))}</span>
                            </div>
                          </div>

                          ${
                            contentTags.length
                              ? `<div class="chip-row">${contentTags.map((tag) => `<span class="badge badge-neutral mono" style="padding:2px 8px;font-size:10.5px;">${esc(tag)}</span>`).join('')}</div>`
                              : ''
                          }
                        </article>
                      `;
                    })
                    .join('')}
                </div>
              `
              : `<section class="bento-card">${emptyStateHtml({ title: '暂无存储池信息', desc: '请确认 API Token 具备 Datastore.Audit 权限' })}</section>`
          }
        </section>

        <section>
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">
                <span>宿主机近 1 小时性能趋势 (RRD)</span>
                <span class="badge badge-accent mono">${rrd.length} 采样点</span>
              </div>
              <div class="section-sub">移动鼠标至曲线上方查看对应时刻的 CPU 与内存精确水位</div>
            </div>
          </div>

          <div class="split-grid">
            <div class="split-pane">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
                <span style="font-weight:700;font-size:14px;">CPU 使用率趋势</span>
                <span class="badge badge-accent mono">近 1 小时</span>
              </div>
              <div id="pve-rrd-cpu-chart"></div>
            </div>

            <div class="split-pane">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
                <span style="font-weight:700;font-size:14px;">内存水位趋势</span>
                <span class="badge badge-indigo mono">近 1 小时</span>
              </div>
              <div id="pve-rrd-mem-chart"></div>
            </div>
          </div>
        </section>
      </div>
    `;

    renderRrdChart(pane.querySelector('#pve-rrd-cpu-chart'), rrd, 'cpuPct', { colorVar: '--accent', label: 'CPU' });
    renderRrdChart(pane.querySelector('#pve-rrd-mem-chart'), rrd, 'memPct', { colorVar: '--indigo', label: '内存' });
  }

  /* ==========================================================================
   * 10. Tab 3 — High-Density Task Log Table
   * ========================================================================== */
  function renderTasksPane() {
    const pane = containerEl.querySelector('#pve-tasks-pane');
    if (!pane) return;

    const allTasks = Array.isArray(state.data?.tasks) ? state.data.tasks : [];
    const isTaskRunning = (t) => !t.endtime && (!t.status || String(t.status).toLowerCase() === 'running');
    const isTaskOk = (t) => !isTaskRunning(t) && (t.ok === true || String(t.status || '').toUpperCase() === 'OK');
    const isTaskFailed = (t) => !isTaskRunning(t) && !isTaskOk(t);

    const counts = {
      all: allTasks.length,
      ok: allTasks.filter(isTaskOk).length,
      failed: allTasks.filter(isTaskFailed).length,
      running: allTasks.filter(isTaskRunning).length,
    };

    const filtered = allTasks.filter((t) => {
      if (state.taskFilter === 'ok') return isTaskOk(t);
      if (state.taskFilter === 'failed') return isTaskFailed(t);
      if (state.taskFilter === 'running') return isTaskRunning(t);
      return true;
    });

    pane.innerHTML = `
      <section class="band-flush">
        <div class="toolbar">
          <div class="toolbar-group">
            <span style="font-weight:700;font-size:14px;">宿主机任务日志</span>
            <div class="filter-pills">
              ${[
                ['all', '全部'],
                ['ok', '成功'],
                ['failed', '失败'],
                ['running', '进行中'],
              ]
                .map(
                  ([k, lbl]) =>
                    `<button type="button" class="pill ${state.taskFilter === k ? 'active' : ''}" data-pve-task-filter="${k}">${esc(lbl)} <span class="count">${counts[k]}</span></button>`
                )
                .join('')}
            </div>
          </div>
          <span class="muted mono" style="font-size:11.5px;">共 ${filtered.length} 条记录</span>
        </div>

        ${
          filtered.length
            ? `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>开始时间 / 耗时</th>
                      <th>任务类型</th>
                      <th>目标节点 / VMID</th>
                      <th>操作者</th>
                      <th>执行状态与详情</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filtered
                      .map((t) => {
                        const running = isTaskRunning(t);
                        const ok = isTaskOk(t);
                        const failed = isTaskFailed(t);
                        const typeCode = String(t.type || 'task');
                        const typeLabel = TASK_TYPE_LABELS[typeCode] || typeCode;
                        const statusText = running ? '进行中' : ok ? 'OK' : String(t.status || 'ERROR');

                        return `
                          <tr class="${failed ? 'row-danger' : ''}">
                            <td>
                              <div class="mono" style="font-size:12px;">${esc(fmtEpoch(t.starttime))}</div>
                              <div class="muted mono" style="font-size:11px;">耗时 ${esc(fmtDuration(t.starttime, t.endtime))}</div>
                            </td>
                            <td>
                              <div style="font-weight:600;color:var(--text-primary);">${esc(typeLabel)}</div>
                              <div class="muted mono" style="font-size:11px;">${esc(typeCode)}</div>
                            </td>
                            <td>
                              <div class="mono" style="font-size:12px;">
                                ${t.id ? `<span class="pve-vmid-tag">#${esc(t.id)}</span>` : '<span class="muted">宿主机</span>'}
                                <span class="muted" style="margin-left:5px;">${esc(t.node || '')}</span>
                              </div>
                            </td>
                            <td class="mono" style="font-size:12px;color:var(--text-secondary);">${esc(t.user || '—')}</td>
                            <td>
                              ${
                                running
                                  ? `<span class="badge badge-accent"><span class="pulse-dot ping"></span><span>进行中</span></span>`
                                  : ok
                                    ? badgeHtml('成功 · OK', 'ok')
                                    : `
                                      <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
                                        ${badgeHtml('执行失败', 'danger')}
                                        <span class="mono text-danger" style="font-size:11.5px;word-break:break-word;">${esc(statusText)}</span>
                                      </div>
                                    `
                              }
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            : emptyStateHtml({
                title: '暂无匹配的任务日志',
                desc: '宿主机与虚拟机电源、快照、备份与控制台操作日志将汇总于此',
              })
        }
      </section>
    `;

    pane.querySelectorAll('[data-pve-task-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.taskFilter = btn.getAttribute('data-pve-task-filter') || 'all';
        renderTasksPane();
      });
    });
  }

  /* ==========================================================================
   * Global Listeners & View Cleanup
   * ========================================================================== */
  const onThemeChange = () => {
    if (destroyed || !shellMounted) return;
    if (state.mainTab === 'storage') {
      const rrd = Array.isArray(state.data?.rrd) ? state.data.rrd : [];
      renderRrdChart(containerEl.querySelector('#pve-rrd-cpu-chart'), rrd, 'cpuPct', { colorVar: '--accent', label: 'CPU' });
      renderRrdChart(containerEl.querySelector('#pve-rrd-mem-chart'), rrd, 'memPct', { colorVar: '--indigo', label: '内存' });
    }
  };
  const onOpenHostsEvent = () => {
    if (!destroyed) openHostConfigDrawer();
  };

  window.addEventListener('homenet:theme-change', onThemeChange);
  window.addEventListener('homenet:pve-open-hosts', onOpenHostsEvent);

  await fetchOverview({ silent: false });

  return () => {
    destroyed = true;
    clearTimeout(searchTimer);
    closeActiveVnc();
    window.removeEventListener('homenet:theme-change', onThemeChange);
    window.removeEventListener('homenet:pve-open-hosts', onOpenHostsEvent);
    if (typeof segCleanup === 'function') {
      segCleanup();
      segCleanup = null;
    }
  };
}
