/**
 * HomeNet Hub — 首页 (Approved Scheme B v2 Zero-Stretch iPadOS Bento)
 * Left Column (328px): 3 independent natural-height cards (Mascot Clock + Health KPI/Sparkline + Alerts/Activity)
 * Right Column: Compact Services Card (iOS segmented group filter) + Larger 6-card 3x2 PVE Live Grid
 */

import { apiGet, apiPost } from '../api.js';
import { esc, safeUrl, fmtBytes, fmtRelative, toast } from '../components.js';
import { auditPresentation } from '../audit-format.js';
import { createPollingLoop } from '../pve-refresh-loop.mjs';
import { normalizeDomainHost } from '../hub-linkage.js';
import { openImageLightbox, uploadPersonalImage } from '../personal-utils.js';

const HOME_SVC_PAGE_SIZE = 12;
const HOME_PVE_PAGE_SIZE = 6;
const HOME_QUICK_MAX_IMAGES = 9;
const HOME_SVG_IMAGE = '<svg class="home-svg-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
const HOME_SVG_SHIELD = '<svg class="home-svg-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
const HOME_SVG_PIN = '<svg class="home-svg-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';

function renderTextWithHashTags(rawText, compact = true) {
  const str = String(rawText || '');
  if (!str) return '';
  const re = /(^|[\s,，。；;、()（）【】「」])#([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9_-]{0,23})(?=$|[\s,，。；;、()（）【】「」!?！？])/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    if (/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(m[2])) {
      continue;
    }
    out += esc(str.slice(last, m.index));
    out += esc(m[1]);
    out += `<span class="hn-hash-label is-tag${compact ? ' is-sm' : ''}"><span class="hn-hash-mark">#</span>${esc(m[2])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(str.slice(last));
  return out;
}

function ringColor(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return 'var(--ios-ring-missing)';
  if (pct >= 85) return 'var(--danger)';
  if (pct >= 70) return 'var(--warn)';
  return 'var(--accent)';
}

function renderMiniRing(pct, label, sublabel, toneColor = null, title = '') {
  const missing = pct === null || pct === undefined || !Number.isFinite(Number(pct));
  const clamped = missing ? 0 : Math.max(0, Math.min(100, Number(pct)));
  const sz = 52;
  const sw = 5;
  const r = (sz - sw) / 2;
  const cx = sz / 2;
  const cy = sz / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const stroke = missing ? 'var(--ios-ring-missing)' : toneColor || ringColor(clamped);

  return `
    <div class="bring"${title ? ` title="${esc(title)}"` : ''}>
      <div class="bring-ring" style="position:relative;width:${sz}px;height:${sz}px;display:grid;place-items:center;">
        <svg width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}" fill="none" aria-hidden="true">
          <circle
            cx="${cx}" cy="${cy}" r="${r.toFixed(1)}"
            stroke="${missing ? 'var(--ios-ring-missing)' : 'var(--ios-ring-track)'}"
            stroke-width="${sw}"
            ${missing ? 'stroke-dasharray="3 3" opacity="0.65"' : ''}
          />
          ${
            missing
              ? ''
              : `<circle
                  cx="${cx}" cy="${cy}" r="${r.toFixed(1)}"
                  stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"
                  stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
                  transform="rotate(-90 ${cx} ${cy})"
                />`
          }
        </svg>
        <span class="mono" style="position:absolute;font-size:${missing ? '10px' : '11.5px'};font-weight:700;color:${missing ? 'var(--text-muted)' : 'var(--text-primary)'};">
          ${missing ? '—' : `${Math.round(clamped)}%`}
        </span>
      </div>
      <span class="bring-lbl">${esc(label)}</span>
      <span class="bring-sub mono">${esc(sublabel)}</span>
    </div>
  `;
}

function renderDualSparkline(points) {
  const w = 132;
  const h = 34;
  const list = Array.isArray(points) ? points : [];
  const downs = list.map((p) => Number(p.downloadBytes || p.downBytes || p.rxBytes || p.bytes || 0));
  const ups = list.map((p) => Number(p.uploadBytes || p.upBytes || p.txBytes || 0));
  const maxV = Math.max(0, ...downs, ...ups);

  if (list.length < 2 || maxV <= 0) {
    const y = (h - 6).toFixed(1);
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">
        <line x1="3" y1="${y}" x2="${w - 3}" y2="${y}" stroke="var(--text-muted)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.55"/>
      </svg>
    `;
  }

  const toPath = (arr) =>
    arr
      .map((v, i) => {
        const x = 3 + (i / (arr.length - 1)) * (w - 6);
        const y = h - 4 - (v / maxV) * (h - 8);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const downPath = toPath(downs);
  const upPath = toPath(ups);
  return `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">
      <path d="${upPath}" stroke="var(--indigo)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.72"/>
      <path d="${downPath}" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function formatClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dateStr = `${now.getMonth() + 1}月${now.getDate()}日 · ${weeks[now.getDay()]}`;
  return { time: `${hh}:${mm}`, date: dateStr };
}

function fmtShortGiB(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0G';
  const g = n / (1024 ** 3);
  if (g >= 100) return `${Math.round(g)}G`;
  if (g >= 1) return `${g.toFixed(1)}G`;
  return `${Math.round(n / (1024 ** 2))}M`;
}

function fmtUptimeCompact(sec) {
  const s = Number(sec || 0);
  if (!Number.isFinite(s) || s <= 0) return '已关机';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  if (d > 0) return `${d}d ${h}h`;
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function finiteNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function extractVmMetrics(vm) {
  const running = vm.status === 'running';
  const rawCpuPct = finiteNum(vm.cpuPct);
  const rawCpu = finiteNum(vm.cpu);
  const cpuPct = running ? (rawCpuPct !== null ? rawCpuPct : rawCpu !== null ? rawCpu * 100 : null) : null;
  const cpuSub = vm.cpus ? `${vm.cpus} vCPU` : running ? '运行中' : '未运行';

  // Balloon-aware memory accounting matching server/adapters/pve-metrics.mjs (vm.memoryUsage)
  const m = vm.memoryUsage || null;
  let memPct = null;
  let memSub = '未上报';
  let memTitle = '';
  const maxMem = finiteNum(m?.allocatedBytes) ?? finiteNum(vm.maxmem);
  const allocMem = finiteNum(m?.currentBytes) ?? maxMem;
  const rawMem = finiteNum(vm.mem);
  if (running) {
    const usedMem = finiteNum(m?.usedBytes);
    const totalMem = finiteNum(m?.totalBytes);
    const directMemPct = finiteNum(vm.memUsagePct) ?? finiteNum(vm.memPct);
    if (m && m.status === 'reported' && usedMem !== null) {
      const denom = allocMem !== null && allocMem > 0 ? allocMem : totalMem;
      memPct = denom !== null && denom > 0 ? Math.min(100, Math.max(0, (usedMem / denom) * 100)) : finiteNum(m.usedPct);
      memSub = denom !== null && denom > 0 ? `${fmtShortGiB(usedMem)}/${fmtShortGiB(denom)}` : fmtShortGiB(usedMem);
      memTitle = `系统已用 ${fmtBytes(usedMem)}${m.availableBytes != null ? ` · 可用 ${fmtBytes(m.availableBytes)}` : ''}${denom ? ` · 当前分配 ${fmtBytes(denom)}` : ''}`;
    } else if (m && m.status === 'unavailable') {
      memPct = null;
      memSub = '未上报';
      memTitle = `客户机未上报内部内存；分配 ${fmtBytes(allocMem ?? 0)}，宿主占用 ${fmtBytes(m.hostBytes ?? rawMem ?? 0)}（含缓存与虚拟机开销）`;
    } else if (directMemPct !== null && maxMem !== null && maxMem > 0) {
      memPct = directMemPct;
      memSub = `${fmtShortGiB(rawMem ?? (directMemPct / 100) * maxMem)}/${fmtShortGiB(maxMem)}`;
    } else if (maxMem !== null && maxMem > 0 && rawMem !== null) {
      memPct = (rawMem / maxMem) * 100;
      memSub = `${fmtShortGiB(rawMem)}/${fmtShortGiB(maxMem)}`;
    }
  } else {
    memSub = maxMem !== null && maxMem > 0 ? `配额 ${fmtShortGiB(maxMem)}` : '已关机';
  }

  // Real guest filesystem / host thin-mapping disk accounting matching pve-metrics.mjs (vm.diskUsage)
  const d = vm.diskUsage || null;
  const fs = d?.filesystem || null;
  let diskPct = null;
  let diskLabel = '磁盘';
  let diskSub = '未上报';
  let diskTitle = '';
  const allocatedDisk = finiteNum(d?.allocatedBytes) ?? finiteNum(vm.maxdisk);
  const fsUsed = finiteNum(fs?.usedBytes);
  const fsTotal = finiteNum(fs?.totalBytes);
  const mappedDisk = finiteNum(d?.mappedBytes);
  const rawDisk = finiteNum(vm.disk);

  if (fs && fsUsed !== null) {
    const cap = allocatedDisk !== null && allocatedDisk > 0 ? allocatedDisk : fsTotal;
    diskPct = cap !== null && cap > 0 ? Math.min(100, Math.max(0, (fsUsed / cap) * 100)) : null;
    diskLabel = '磁盘';
    diskSub = cap !== null && cap > 0 ? `${fmtShortGiB(fsUsed)}/${fmtShortGiB(cap)}` : fmtShortGiB(fsUsed);
    diskTitle = `系统盘 ${fs.mountpoint || '/'} 已用 ${fmtBytes(fsUsed)}${cap ? ` / 分配 ${fmtBytes(cap)}` : ''}${fsTotal ? `（文件系统总量 ${fmtBytes(fsTotal)}）` : ''}`;
  } else if (d?.status === 'reported' && mappedDisk !== null && allocatedDisk !== null && allocatedDisk > 0) {
    diskPct = finiteNum(d.mappedPct) ?? Math.min(100, Math.max(0, (mappedDisk / allocatedDisk) * 100));
    diskLabel = '磁盘映射';
    diskSub = `${fmtShortGiB(mappedDisk)}/${fmtShortGiB(allocatedDisk)}`;
    diskTitle = `宿主存储已映射 ${fmtBytes(mappedDisk)} / 虚拟盘分配 ${fmtBytes(allocatedDisk)}（按存储映射估算，非客户机文件大小）`;
  } else if (!d && rawDisk !== null && rawDisk > 0 && allocatedDisk !== null && allocatedDisk > 0) {
    diskPct = Math.min(100, Math.max(0, (rawDisk / allocatedDisk) * 100));
    diskLabel = '磁盘';
    diskSub = `${fmtShortGiB(rawDisk)}/${fmtShortGiB(allocatedDisk)}`;
  } else if (allocatedDisk !== null && allocatedDisk > 0) {
    diskSub = running ? '未上报' : `盘 ${fmtShortGiB(allocatedDisk)}`;
    diskTitle = `实际磁盘用量未上报；虚拟磁盘分配容量 ${fmtBytes(allocatedDisk)}`;
  }

  return { running, cpuPct, cpuSub, memPct, memSub, memTitle, diskPct, diskLabel, diskSub, diskTitle };
}

function extractHostLabel(href) {
  try {
    return new URL(href).host;
  } catch {
    return href || '';
  }
}

export async function renderView(hostEl, ctx) {
  let destroyed = false;
  let overview = ctx.store.get().overview || null;
  let portal = null;
  let pveData = null;
  let gwByDomain = new Map();
  let serviceStatuses = {};
  let statusLoaded = false;
  let notesTotal = 0;
  let recentNotes = [];

  let activeGroupId = 'all';
  let svcPage = 1;
  let pvePage = 1;
  let pveFilter = 'all'; // all | running | stopped

  // Home on-demand quick-note state
  let quickComposerOpen = false;
  let quickBody = '';
  let quickImages = [];
  let quickUploading = false;
  let quickSaving = false;

  async function refreshHomeNotes() {
    try {
      const res = await apiGet('/api/personal/notes?status=active&limit=4');
      if (destroyed || !res) return;
      notesTotal = Number(res.total || 0);
      recentNotes = Array.isArray(res.notes) ? res.notes.slice(0, 4) : [];
      ctx.store.set({ personalNotesSummary: { total: notesTotal } });
    } catch {
      // silent refresh error
    }
  }

  async function uploadQuickFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0 && (!f.type || f.type.startsWith('image/')));
    if (!files.length) return;
    const remain = HOME_QUICK_MAX_IMAGES - quickImages.length;
    if (remain <= 0) {
      toast(`单条随手记最多附带 ${HOME_QUICK_MAX_IMAGES} 张图片`, 'warn');
      return;
    }
    const picked = files.slice(0, remain);
    if (files.length > remain) {
      toast(`最多只能再添加 ${remain} 张图片，已截取前 ${remain} 张`, 'warn');
    }
    quickUploading = true;
    render();
    let okCount = 0;
    for (const file of picked) {
      try {
        const url = await uploadPersonalImage(file, 'notes');
        if (destroyed) return;
        quickImages.push(url);
        okCount++;
      } catch (err) {
        toast(err?.message || `上传 ${file.name} 失败`, 'danger');
      }
    }
    quickUploading = false;
    if (okCount > 0) {
      toast(`已上传 ${okCount} 张图片`, 'ok');
    }
    if (!destroyed) render();
  }

  function getHomeStatusMeta(serviceId) {
    const st = serviceStatuses && serviceId ? serviceStatuses[serviceId] : null;
    if (!statusLoaded && !st) {
      return { cls: 'is-pending', title: '检测在线状态中…' };
    }
    if (st && st.online === true) {
      const ms = Number(st.latencyMs);
      const label = Number.isFinite(ms) && ms > 0 ? `在线 · ${ms}ms` : '在线';
      return { cls: 'is-online', title: label };
    }
    if (st && st.online === false) {
      return { cls: 'is-offline', title: '离线或不可达' };
    }
    return { cls: 'is-pending', title: '检测在线状态中…' };
  }

  function applyHomeStatusDots() {
    hostEl.querySelectorAll('[data-home-status-dot]').forEach((dot) => {
      const svcId = dot.getAttribute('data-home-status-dot') || '';
      const meta = getHomeStatusMeta(svcId);
      dot.className = `hp-status-dot is-home ${meta.cls}`;
      dot.title = meta.title;
      dot.setAttribute('aria-label', meta.title);
    });
  }

  async function loadHomePortalStatuses() {
    if (destroyed) return;
    try {
      const res = await apiGet('/api/portal/status');
      if (destroyed) return;
      if (res && typeof res.statuses === 'object' && res.statuses !== null) {
        serviceStatuses = res.statuses;
      }
      statusLoaded = true;
      applyHomeStatusDots();
    } catch {
      // silent non-blocking probe error
    }
  }

  async function loadAll() {
    const [ovRes, portalRes, pveRes, gwRes, notesRes] = await Promise.allSettled([
      ctx.refreshOverview(),
      apiGet('/api/portal'),
      apiGet('/api/pve/overview'),
      apiGet('/api/gateway/routes'),
      apiGet('/api/personal/notes?status=active&limit=4'),
    ]);
    if (destroyed) return;
    if (ovRes.status === 'fulfilled' && ovRes.value) overview = ovRes.value;
    if (portalRes.status === 'fulfilled' && portalRes.value) {
      portal = portalRes.value;
      ctx.store.set({ portalSummary: { total: portal.services?.length || 0 } });
    }
    if (pveRes.status === 'fulfilled' && pveRes.value) {
      pveData = pveRes.value;
      const summary = pveData.summary || null;
      if (summary) ctx.store.set({ pveSummary: summary });
    }
    gwByDomain = new Map();
    if (gwRes.status === 'fulfilled' && Array.isArray(gwRes.value?.routes)) {
      for (const rt of gwRes.value.routes) {
        const host = normalizeDomainHost(rt?.domain);
        if (host) gwByDomain.set(host, rt);
      }
    }
    if (notesRes.status === 'fulfilled' && notesRes.value) {
      notesTotal = Number(notesRes.value.total || 0);
      recentNotes = Array.isArray(notesRes.value.notes) ? notesRes.value.notes.slice(0, 4) : [];
      ctx.store.set({ personalNotesSummary: { total: notesTotal } });
    }
    render();
    loadHomePortalStatuses();
  }

  function getAllVms() {
    const vms = [];
    if (Array.isArray(pveData?.vms) && pveData.vms.length) {
      for (const vm of pveData.vms) {
        vms.push({ ...vm, _hostId: vm.hostId || pveData.activeHostId, _hostName: vm.hostName || vm.node || 'pve' });
      }
    } else if (Array.isArray(pveData?.hosts)) {
      for (const h of pveData.hosts) {
        const list = Array.isArray(h.vms) ? h.vms : Array.isArray(h.guests) ? h.guests : [];
        for (const vm of list) {
          vms.push({ ...vm, _hostId: h.id, _hostName: h.name || h.id });
        }
      }
    }
    // Sort running first, then by vmid ascending
    vms.sort((a, b) => {
      const ra = a.status === 'running' ? 0 : 1;
      const rb = b.status === 'running' ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return Number(a.vmid || 0) - Number(b.vmid || 0);
    });
    return vms;
  }

  function render() {
    if (destroyed) return;
    const clk = formatClock();
    const s = overview?.summary || {};
    const alerts = Array.isArray(overview?.alerts) ? overview.alerts.slice(0, 3) : [];
    const audits = Array.isArray(overview?.recentAudits) ? overview.recentAudits.slice(0, 2) : [];
    const traffic24h = Array.isArray(overview?.trafficSeries?.h24)
      ? overview.trafficSeries.h24
      : Array.isArray(overview?.trafficSeries?.hours24)
        ? overview.trafficSeries.hours24
        : Array.isArray(overview?.traffic24h)
          ? overview.traffic24h
          : [];
    const total24hDown = traffic24h.reduce((acc, p) => acc + Number(p.downloadBytes || p.downBytes || p.rxBytes || p.bytes || 0), 0);
    const total24hUp = traffic24h.reduce((acc, p) => acc + Number(p.uploadBytes || p.upBytes || p.txBytes || 0), 0);

    // Portal services (pinned only on Homepage)
    const groups = Array.isArray(portal?.groups) ? portal.groups : [];
    const allPinned = (Array.isArray(portal?.services) ? portal.services : []).filter((item) => item.pinned !== false);
    const filteredSvcs =
      activeGroupId === 'all' ? allPinned : allPinned.filter((item) => item.groupId === activeGroupId);
    const svcPages = Math.max(1, Math.ceil(filteredSvcs.length / HOME_SVC_PAGE_SIZE));
    svcPage = Math.max(1, Math.min(svcPages, svcPage));
    const pageSvcs = filteredSvcs.slice((svcPage - 1) * HOME_SVC_PAGE_SIZE, svcPage * HOME_SVC_PAGE_SIZE);

    // PVE guests
    const allVms = getAllVms();
    const runningCount = allVms.filter((v) => v.status === 'running').length;
    const filteredVms =
      pveFilter === 'running'
        ? allVms.filter((v) => v.status === 'running')
        : pveFilter === 'stopped'
          ? allVms.filter((v) => v.status !== 'running')
          : allVms;
    const pvePages = Math.max(1, Math.ceil(filteredVms.length / HOME_PVE_PAGE_SIZE));
    pvePage = Math.max(1, Math.min(pvePages, pvePage));
    const pageVms = filteredVms.slice((pvePage - 1) * HOME_PVE_PAGE_SIZE, pvePage * HOME_PVE_PAGE_SIZE);

    const anomalyHits = Number(s.anomalyHits24h || 0);
    const attackHits = Number(s.attackHits24h || 0);
    const vpsOfflineCount =
      Number.isFinite(Number(s.vpsTotal)) && Number.isFinite(Number(s.vpsOnline))
        ? Math.max(0, Number(s.vpsTotal) - Number(s.vpsOnline))
        : 0;
    const hasDangerAlert = (Array.isArray(overview?.alerts) ? overview.alerts : []).some(
      (a) => (a.severity || a.level) === 'danger' || (a.severity || a.level) === 'error'
    );
    const overallStatus =
      vpsOfflineCount > 0 || hasDangerAlert
        ? { label: vpsOfflineCount > 0 ? `离线 ${vpsOfflineCount} 节点` : '部分异常', dot: 'danger' }
        : { label: '全网在线', dot: 'ok ping' };

    const activeEl = document.activeElement;
    const focusedQuickId =
      activeEl && activeEl.id === 'homeQuickNoteBody' ? activeEl.id : null;
    const selStart = focusedQuickId ? activeEl.selectionStart : null;
    const selEnd = focusedQuickId ? activeEl.selectionEnd : null;

    hostEl.innerHTML = `
      <div class="home-page-stack">
      <div class="home-bento">
        <!-- LEFT COLUMN (328px): 3 Independent Natural-Height Cards -->
        <div class="home-col-left">
          <!-- Card 1: Mascot Artwork + Frosted Clock Bar -->
          <section class="home-art-card" aria-label="欢迎与时钟">
            <img src="/portal-icons/mascot.webp" alt="HomeNet Hub" />
            <div class="home-art-bar">
              <div>
                <div class="home-art-clock" id="homeLiveClock">${esc(clk.time)}</div>
                <div class="home-art-date" id="homeLiveDate">${esc(clk.date)}</div>
              </div>
              <div class="home-art-status">
                <div style="display:inline-flex;align-items:center;gap:5px;font-weight:600;">
                  <span class="pulse-dot ${overallStatus.dot}"></span>
                  <span>${esc(overallStatus.label)}</span>
                </div>
                <div class="mono" style="opacity:0.84;font-size:10.5px;">
                  PVE ${runningCount}/${allVms.length} · 服务 ${allPinned.length}
                </div>
              </div>
            </div>
          </section>

          <!-- Card 2: Network & Security Health (2x2 Pastel KPIs + 24h Sparkline) -->
          <section class="bento-card home-health-card">
            <div class="home-card-head">
              <h2 class="home-card-title">网络与安全健康</h2>
              <button type="button" class="btn btn-ghost btn-sm" data-home-nav="overview">总览 ›</button>
            </div>
            <div class="hw-grid">
              <button type="button" class="hw-cell blue" data-home-nav="vps-sub">
                <div class="hw-k">VPS 代理节点</div>
                <div class="hw-v mono">${s.vpsOnline ?? '—'}/${s.vpsTotal ?? '—'}</div>
              </button>
              <button type="button" class="hw-cell purple" data-home-nav="mesh">
                <div class="hw-k">私有组网 Mesh</div>
                <div class="hw-v mono">${s.meshOnline ?? '—'}/${s.meshTotal ?? '—'}</div>
                <div class="hw-s">${Number(s.meshPendingRoutes ?? s.pendingRoutes ?? 0) > 0 ? `${s.meshPendingRoutes ?? s.pendingRoutes} 条待审批` : '路由已同步'}</div>
              </button>
              <button type="button" class="hw-cell green" data-home-nav="openlucky">
                <div class="hw-k">反代与证书</div>
                <div class="hw-v mono">${s.proxyTotal ?? '—'}</div>
                <div class="hw-s">TLS ${s.certTotal ?? s.certsTotal ?? 0} 张</div>
              </button>
              <button type="button" class="hw-cell amber" data-home-nav="logs">
                <div class="hw-k">24h 安全与异常</div>
                <div class="hw-v mono">${anomalyHits}</div>
                <div class="hw-s">${attackHits > 0 ? `拦截攻击 ${attackHits} 次` : '运行平稳'}</div>
              </button>
            </div>
            <div class="spark-strip">
              <div style="min-width:0;">
                <div style="font-size:11px;font-weight:600;color:var(--text-secondary);">24h 代理流量趋势</div>
                <div class="mono muted home-traffic-vals" style="font-size:11px;margin-top:2px;">
                  <span>↓ ${esc(fmtBytes(total24hDown))}</span>
                  <span aria-hidden="true">·</span>
                  <span>↑ ${esc(fmtBytes(total24hUp))}</span>
                </div>
              </div>
              ${renderDualSparkline(traffic24h)}
            </div>
          </section>

          <!-- Card 3: Pending Alerts & Recent Activity -->
          <section class="bento-card home-alerts-card">
            <div class="home-card-head">
              <h2 class="home-card-title">待处理与动态</h2>
              <button type="button" class="btn btn-ghost btn-sm" data-home-nav="logs">全部 ›</button>
            </div>
            ${
              alerts.length
                ? alerts
                    .map((al) => {
                      const sev = al.severity || al.level || 'info';
                      const tone = sev === 'danger' || sev === 'error' ? 'danger' : sev === 'warn' ? 'warn' : 'info';
                      const targetView =
                        al.targetView ||
                        (al.module === 'vps' || al.module === 'vps-sub' || al.module === 'sub'
                          ? 'vps-sub'
                          : al.module === 'mesh'
                            ? 'mesh'
                            : al.module === 'openlucky'
                              ? 'openlucky'
                              : al.module === 'pve'
                                ? 'pve'
                                : 'logs');
                      return `
                        <button type="button" class="home-al-row" data-home-nav="${targetView}">
                          <span class="pulse-dot ${tone}" style="margin-top:5px;"></span>
                          <div style="min-width:0;flex:1;">
                            <div style="font-size:12.5px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(al.title || al.message || '系统告警')}</div>
                            <div class="muted" style="font-size:11px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(al.detail || al.source || '')}</div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')
                : `<div class="tonal-panel" style="padding:11px 12px;border-radius:13px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);font-size:12px;color:var(--ok-text);display:flex;align-items:center;gap:8px;">
                     <span class="pulse-dot ok"></span>
                     <span>当前暂无待处理告警，各链路运行正常</span>
                   </div>`
            }
            ${
              audits.length
                ? `<div style="margin-top:2px;display:flex;flex-direction:column;gap:6px;">
                    ${audits
                      .map((row) => {
                        const pres = auditPresentation(row);
                        return `
                          <button type="button" class="home-al-row" data-home-nav="logs">
                            <span class="badge badge-neutral" style="font-size:10px;padding:1px 7px;">动态</span>
                            <div style="min-width:0;flex:1;">
                              <div style="font-size:12px;font-weight:550;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(pres.action)} · ${esc(pres.target)}</div>
                              <div class="muted" style="font-size:10.5px;">${esc(fmtRelative(row.createdAt))}</div>
                            </div>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>`
                : ''
            }
          </section>
        </div>

        <!-- RIGHT COLUMN: Top Row (Services + Quick Notes Side Card) + Larger 6-Card PVE Monitor -->
        <div class="home-col-right">
          <div class="home-top-row">
          <!-- Top Card Left: Pinned Services Grid -->
          <section class="bento-card home-svc-card">
            <div class="home-svc-head-row">
              <h2 class="home-card-title">常用服务</h2>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                ${
                  svcPages > 1
                    ? `<div class="list-page-btns">
                        <button type="button" class="list-page-btn" data-svc-page="${svcPage - 1}" ${svcPage <= 1 ? 'disabled' : ''}>‹</button>
                        <span class="mono muted" style="font-size:11px;padding:0 4px;">${svcPage}/${svcPages}</span>
                        <button type="button" class="list-page-btn" data-svc-page="${svcPage + 1}" ${svcPage >= svcPages ? 'disabled' : ''}>›</button>
                      </div>`
                    : ''
                }
                <button type="button" class="btn btn-tonal btn-sm" data-home-nav="homepage">管理服务</button>
              </div>
            </div>
            <div class="home-svc-filter-bar">
              <div class="ios-segmented" role="tablist" aria-label="服务分组筛选">
                <button type="button" class="ios-seg-btn ${activeGroupId === 'all' ? 'active' : ''}" data-svc-group="all">全部 (${allPinned.length})</button>
                ${groups
                  .map((g) => {
                    const cnt = allPinned.filter((item) => item.groupId === g.id).length;
                    return `<button type="button" class="ios-seg-btn ${activeGroupId === g.id ? 'active' : ''}" data-svc-group="${esc(g.id)}">${esc(g.name)} (${cnt})</button>`;
                  })
                  .join('')}
              </div>
            </div>

            ${
              pageSvcs.length
                ? `<div class="home-svc-grid">
                    ${pageSvcs
                      .map((svc) => {
                        const href = safeUrl(svc.href);
                        const icon = safeUrl(svc.icon, { allowRelative: true });
                        const host = normalizeDomainHost(svc.href);
                        const gw = host ? gwByDomain.get(host) : null;
                        const isGatewayProtected = Boolean(gw && gw.authMode === 'gateway' && gw.enabled);
                        const stMeta = getHomeStatusMeta(svc.id);
                        return `
                          <a class="home-svc-tile" href="${esc(href || '#')}" target="_blank" rel="noopener noreferrer" title="${esc(svc.name)} · ${esc(svc.href)}${isGatewayProtected ? ' · 面板登录代理保护' : ''}">
                            <span class="home-svc-icon-wrap">
                              ${
                                icon
                                  ? `<img src="${esc(icon)}" alt="${esc(svc.name)}" loading="lazy" />`
                                  : `<span class="home-svc-fallback">${esc((svc.name || '?').slice(0, 2))}</span>`
                              }
                              <span class="hp-status-dot is-home ${stMeta.cls}" data-home-status-dot="${esc(svc.id)}" title="${esc(stMeta.title)}" aria-label="${esc(stMeta.title)}"></span>
                            </span>
                            <div class="home-svc-meta">
                              <div class="home-svc-name" style="display:flex;align-items:center;gap:4px;">
                                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(svc.name)}</span>
                                ${isGatewayProtected ? `<span style="display:inline-flex;color:var(--ok-text);flex-shrink:0;" title="受 HomeNet 面板登录代理保护">${HOME_SVG_SHIELD}</span>` : ''}
                              </div>
                              <div class="home-svc-host mono">${esc(svc.description || extractHostLabel(svc.href))}</div>
                            </div>
                          </a>
                        `;
                      })
                      .join('')}
                  </div>`
                : `<div class="empty-state" style="padding:20px 12px;">
                    <div class="empty-state-title">当前分组暂无首页服务</div>
                    <div class="empty-state-desc">前往「Homepage 管理」添加或从 OpenLucky 一键导入服务入口</div>
                    <button type="button" class="btn btn-primary btn-sm" style="margin-top:8px;" data-home-nav="homepage">前往管理</button>
                  </div>`
            }
          </section>

          <!-- Top Card Right: 快速随手记小卡片（默认展示近期记录，按需展开录入与贴图） -->
          <section class="bento-card home-notes-card is-quick-entry is-side-card" aria-label="快速随手记">
            <div class="home-card-head">
              <div class="home-notes-head-left">
                <span class="pulse-dot ok"></span>
                <h2 class="home-card-title">快速随手记</h2>
                <span class="badge badge-indigo mono">${notesTotal}</span>
              </div>
              <div class="home-notes-head-right">
                <button
                  type="button"
                  class="home-notes-add-btn ${quickComposerOpen ? 'is-active' : ''}"
                  id="homeQuickNoteToggle"
                  aria-expanded="${quickComposerOpen ? 'true' : 'false'}"
                >${quickComposerOpen ? '收起' : '＋ 记一笔'}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-home-nav="notes">全部 ↗</button>
              </div>
            </div>

            ${
              quickComposerOpen
                ? `<form class="home-notes-quickbar is-compact-card" id="homeNotesQuickForm">
                    <textarea
                      id="homeQuickNoteBody"
                      rows="3"
                      placeholder="记点想法，支持贴图与 #标签…"
                      autocomplete="off"
                    >${esc(quickBody)}</textarea>
                    ${
                      quickImages.length
                        ? `<div class="home-quick-thumbs">
                            ${quickImages
                              .map((rawUrl, idx) => {
                                const src = safeUrl(rawUrl, { allowRelative: true });
                                return `
                                  <div class="home-quick-thumb-chip">
                                    <img src="${esc(src)}" alt="已上传图片 ${idx + 1}" data-home-quick-preview="${idx}" />
                                    <button type="button" class="home-quick-thumb-remove" data-home-quick-remove="${idx}" aria-label="移除图片">×</button>
                                  </div>
                                `;
                              })
                              .join('')}
                          </div>`
                        : ''
                    }
                    <div class="home-notes-compact-foot">
                      <input id="homeQuickImgInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none;" />
                      <button type="button" class="btn btn-tonal btn-sm" id="btnHomeQuickPickImg" ${quickUploading ? 'disabled' : ''}>
                        ${quickUploading ? '上传中…' : `${HOME_SVG_IMAGE}<span>图片${quickImages.length ? ` (${quickImages.length})` : ''}</span>`}
                      </button>
                      <div class="home-notes-compact-actions">
                        <button type="button" class="btn btn-ghost btn-sm" id="btnHomeQuickCancel" ${quickSaving ? 'disabled' : ''}>取消</button>
                        <button type="submit" class="btn btn-primary btn-sm" id="btnHomeSaveQuickNote" ${quickSaving || quickUploading ? 'disabled' : ''}>
                          ${quickSaving ? '发布中…' : '发布'}
                        </button>
                      </div>
                    </div>
                  </form>`
                : recentNotes.length
                  ? `<div class="home-notes-list">
                      ${recentNotes
                        .slice(0, 3)
                        .map((n, noteIdx) => {
                          const imgs = (Array.isArray(n.images) ? n.images : [])
                            .map((u) => safeUrl(u, { allowRelative: true }))
                            .filter(Boolean);
                          const hasTitle = Boolean((n.title || '').trim());
                          const bodyPreview = String(n.body || '').trim();
                          return `
                            <div class="home-note-row" role="button" tabindex="0" data-home-note-open="${esc(n.id || String(noteIdx))}">
                              ${hasTitle ? `<div class="home-note-row-title">${esc(n.title)}</div>` : ''}
                              ${
                                bodyPreview
                                  ? `<div class="home-note-row-body ${hasTitle ? '' : 'is-primary'}">${renderTextWithHashTags(bodyPreview, true)}</div>`
                                  : imgs.length && !hasTitle
                                    ? `<div class="home-note-row-body is-primary">[图片记录 · ${imgs.length} 张]</div>`
                                    : ''
                              }
                              ${
                                imgs.length
                                  ? `<div class="home-note-row-thumbs">
                                      ${imgs
                                        .slice(0, 3)
                                        .map(
                                          (src, imgIdx) => `
                                            <button type="button" class="home-note-row-thumb" data-home-note-img="${noteIdx}" data-home-note-img-idx="${imgIdx}" aria-label="查看大图 ${imgIdx + 1}">
                                              <img src="${esc(src)}" alt="图片 ${imgIdx + 1}" loading="lazy" />
                                            </button>
                                          `
                                        )
                                        .join('')}
                                      ${imgs.length > 3 ? `<span class="home-note-row-more">+${imgs.length - 3}</span>` : ''}
                                    </div>`
                                  : ''
                              }
                              <div class="home-note-row-foot">
                                <span class="mono">${esc(fmtRelative(n.occurredAt || n.createdAt))}</span>
                                ${n.location ? `<span class="truncate" style="max-width:120px;display:inline-flex;align-items:center;gap:3px;">${HOME_SVG_PIN}<span>${esc(n.location)}</span></span>` : ''}
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
                  : `<button type="button" class="home-notes-empty" id="btnHomeNotesEmptyExpand">
                      <span class="home-notes-empty-title">暂无随手记</span>
                      <span class="home-notes-empty-cta">＋ 点此记下第一笔</span>
                    </button>`
            }
          </section>
          </div>

          <!-- Bottom Larger Card: PVE VMs & Containers (3x2 Spacious Ring Cards) -->
          <section class="bento-card home-pve-card">
            <div class="home-card-head">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <h2 class="home-card-title">PVE 虚拟机与容器</h2>
                <span class="badge badge-ok mono">运行中 ${runningCount} / ${allVms.length}</span>
                <div class="ios-segmented" role="tablist" aria-label="PVE 状态筛选">
                  <button type="button" class="ios-seg-btn ${pveFilter === 'all' ? 'active' : ''}" data-pve-filter="all">全部 (${allVms.length})</button>
                  <button type="button" class="ios-seg-btn ${pveFilter === 'running' ? 'active' : ''}" data-pve-filter="running">运行中 (${runningCount})</button>
                  <button type="button" class="ios-seg-btn ${pveFilter === 'stopped' ? 'active' : ''}" data-pve-filter="stopped">已关机 (${allVms.length - runningCount})</button>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                ${
                  pvePages > 1
                    ? `<div class="list-page-btns">
                        <button type="button" class="list-page-btn" data-pve-page="${pvePage - 1}" ${pvePage <= 1 ? 'disabled' : ''} aria-label="上一页">‹</button>
                        <span class="mono muted" style="font-size:11.5px;padding:0 5px;">${pvePage} / ${pvePages}</span>
                        <button type="button" class="list-page-btn" data-pve-page="${pvePage + 1}" ${pvePage >= pvePages ? 'disabled' : ''} aria-label="下一页">›</button>
                      </div>`
                    : ''
                }
                <button type="button" class="btn btn-tonal btn-sm" data-home-nav="pve">全部控制 ›</button>
              </div>
            </div>

            ${
              pageVms.length
                ? `<div class="home-pve-grid">
                    ${pageVms
                      .map((vm) => {
                        const m = extractVmMetrics(vm);
                        const isLxc = String(vm.type || '').toLowerCase() === 'lxc';
                        const ip = (Array.isArray(vm.ips) && vm.ips.length ? vm.ips[0] : '') || vm.ipHint || vm.ip || '—';
                        const uptimeSec = vm.uptimeSec ?? vm.uptime ?? 0;
                        return `
                          <article class="home-vm-box" data-open-pve-vm="${esc(vm.vmid)}">
                            <div class="home-vm-head">
                              <div class="home-vm-ident">
                                <span class="vm-os-pill ${isLxc ? 'lxc' : 'qemu'} mono">${isLxc ? 'LXC' : 'VM'}</span>
                                <div style="min-width:0;">
                                  <div style="font-size:13px;font-weight:650;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(vm.name || `VM ${vm.vmid}`)}</div>
                                  <div class="hn-hash-group" style="margin-top:3px;">
                                    <span class="hn-hash-label is-id is-sm"><span class="hn-hash-mark">#</span>${esc(vm.vmid)}</span>
                                    <span class="hn-hash-label is-node is-sm">${esc(vm.node || vm._hostName || 'pve')}</span>
                                  </div>
                                </div>
                              </div>
                              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                                ${vm.protected ? `<span class="vm-prot-tag">保护</span>` : ''}
                                <span class="pulse-dot ${m.running ? 'ok' : ''}" title="${m.running ? '运行中' : '已关机'}"></span>
                              </div>
                            </div>

                            <div class="vm-rings-3">
                              ${renderMiniRing(m.cpuPct, 'CPU', m.cpuSub)}
                              ${renderMiniRing(m.memPct, '内存', m.memSub, m.memPct !== null && m.memPct >= 80 ? 'var(--warn)' : 'var(--indigo)', m.memTitle)}
                              ${renderMiniRing(m.diskPct, m.diskLabel, m.diskSub, m.diskPct !== null && m.diskPct >= 85 ? 'var(--danger)' : 'var(--ok)', m.diskTitle)}
                            </div>

                            <div class="home-vm-foot">
                              <span class="mono muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ip)} · ${esc(fmtUptimeCompact(uptimeSec))}</span>
                              <button type="button" class="vm-quick-btn" data-pve-console="${esc(vm.vmid)}">${isLxc ? 'Shell' : 'VNC'}</button>
                            </div>
                          </article>
                        `;
                      })
                      .join('')}
                  </div>`
                : `<div class="empty-state" style="padding:36px 16px;">
                    <div class="empty-state-title">暂无匹配的 PVE 实例</div>
                    <div class="empty-state-desc">前往「虚拟机 PVE」配置主机连接或切换筛选条件</div>
                  </div>`
            }
          </section>
        </div>
      </div>
      </div>
    `;

    if (focusedQuickId) {
      const targetInput = hostEl.querySelector(`#${focusedQuickId}`);
      if (targetInput) {
        targetInput.focus({ preventScroll: true });
        if (typeof selStart === 'number' && typeof selEnd === 'number') {
          try {
            targetInput.setSelectionRange(selStart, selEnd);
          } catch {
            // ignore selection errors
          }
        }
      }
    }

    // Bind all interactions strictly via addEventListener (CSP-safe)
    hostEl.querySelectorAll('[data-home-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        ctx.navigate(el.getAttribute('data-home-nav'));
      });
    });

    hostEl.querySelectorAll('[data-svc-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeGroupId = btn.getAttribute('data-svc-group') || 'all';
        svcPage = 1;
        render();
      });
    });

    hostEl.querySelectorAll('[data-svc-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        svcPage = Number(btn.getAttribute('data-svc-page')) || 1;
        render();
      });
    });

    hostEl.querySelectorAll('[data-pve-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pveFilter = btn.getAttribute('data-pve-filter') || 'all';
        pvePage = 1;
        render();
      });
    });

    hostEl.querySelectorAll('[data-pve-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pvePage = Number(btn.getAttribute('data-pve-page')) || 1;
        render();
      });
    });

    hostEl.querySelectorAll('[data-pve-console]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const vmid = btn.getAttribute('data-pve-console');
        ctx.navigate('pve', { vmid, openConsole: true });
      });
    });

    hostEl.querySelectorAll('.home-svc-tile img').forEach((img) => {
      img.addEventListener('error', () => {
        const fb = document.createElement('span');
        fb.className = 'home-svc-fallback';
        fb.textContent = (img.alt || '?').slice(0, 2);
        img.replaceWith(fb);
      });
    });

    hostEl.querySelectorAll('[data-open-pve-vm]').forEach((card) => {
      card.addEventListener('click', () => {
        const vmid = card.getAttribute('data-open-pve-vm');
        ctx.navigate('pve', { vmid });
      });
    });

    // Home quick-note toggle, list clicks, image upload (pick/paste/drop), and submit
    const expandQuickComposer = () => {
      quickComposerOpen = true;
      render();
      hostEl.querySelector('#homeQuickNoteBody')?.focus();
    };

    hostEl.querySelector('#homeQuickNoteToggle')?.addEventListener('click', () => {
      quickComposerOpen = !quickComposerOpen;
      render();
      if (quickComposerOpen) {
        hostEl.querySelector('#homeQuickNoteBody')?.focus();
      }
    });

    hostEl.querySelector('#btnHomeNotesEmptyExpand')?.addEventListener('click', expandQuickComposer);

    hostEl.querySelector('#btnHomeQuickCancel')?.addEventListener('click', () => {
      quickComposerOpen = false;
      render();
    });

    hostEl.querySelectorAll('[data-home-note-open]').forEach((row) => {
      const goNotes = () => ctx.navigate('notes');
      row.addEventListener('click', goNotes);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          goNotes();
        }
      });
    });

    hostEl.querySelectorAll('[data-home-note-img]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const noteIdx = Number(btn.getAttribute('data-home-note-img'));
        const imgIdx = Number(btn.getAttribute('data-home-note-img-idx')) || 0;
        const note = recentNotes[noteIdx];
        if (note && Array.isArray(note.images) && note.images.length) {
          openImageLightbox(note.images, imgIdx);
        }
      });
    });

    const quickForm = hostEl.querySelector('#homeNotesQuickForm');
    const quickTa = hostEl.querySelector('#homeQuickNoteBody');
    const quickImgInput = hostEl.querySelector('#homeQuickImgInput');

    quickTa?.addEventListener('input', (e) => {
      quickBody = e.target.value;
    });
    quickTa?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        quickForm?.requestSubmit?.();
      } else if (e.key === 'Escape') {
        quickComposerOpen = false;
        render();
      }
    });
    quickTa?.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles = items
        .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (imgFiles.length) {
        e.preventDefault();
        uploadQuickFiles(imgFiles);
      }
    });

    quickForm?.addEventListener('dragover', (e) => {
      e.preventDefault();
      quickForm.classList.add('is-dragover');
    });
    quickForm?.addEventListener('dragleave', () => {
      quickForm.classList.remove('is-dragover');
    });
    quickForm?.addEventListener('drop', (e) => {
      e.preventDefault();
      quickForm.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.length) {
        uploadQuickFiles(e.dataTransfer.files);
      }
    });

    hostEl.querySelector('#btnHomeQuickPickImg')?.addEventListener('click', () => {
      if (quickUploading) return;
      if (quickImages.length >= HOME_QUICK_MAX_IMAGES) {
        toast(`最多只能附带 ${HOME_QUICK_MAX_IMAGES} 张图片`, 'warn');
        return;
      }
      quickImgInput?.click();
    });

    quickImgInput?.addEventListener('change', () => {
      const files = quickImgInput.files;
      quickImgInput.value = '';
      uploadQuickFiles(files);
    });

    hostEl.querySelectorAll('[data-home-quick-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-home-quick-remove'));
        if (Number.isInteger(idx) && idx >= 0) {
          quickImages.splice(idx, 1);
          render();
        }
      });
    });

    hostEl.querySelectorAll('[data-home-quick-preview]').forEach((img) => {
      img.addEventListener('click', () => {
        openImageLightbox(quickImages, Number(img.getAttribute('data-home-quick-preview')) || 0);
      });
    });

    quickForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (quickSaving || quickUploading) return;
      const bodyText = quickBody.trim();
      if (!bodyText && quickImages.length === 0) {
        toast('请输入随手记内容或添加图片', 'warn');
        hostEl.querySelector('#homeQuickNoteBody')?.focus();
        return;
      }
      quickSaving = true;
      render();
      try {
        await apiPost('/api/personal/notes', {
          body: bodyText,
          images: quickImages.slice(),
        });
        quickBody = '';
        quickImages = [];
        quickComposerOpen = false;
        toast('已记入随手记', 'ok');
        await refreshHomeNotes();
      } catch (err) {
        toast(err?.message || '保存随手记失败', 'danger');
      } finally {
        quickSaving = false;
        if (!destroyed) {
          render();
        }
      }
    });
  }

  await loadAll();

  // Live clock tick (15s)
  const clockTimer = setInterval(() => {
    if (destroyed) return;
    const clk = formatClock();
    const cEl = document.getElementById('homeLiveClock');
    const dEl = document.getElementById('homeLiveDate');
    if (cEl) cEl.textContent = clk.time;
    if (dEl) dEl.textContent = clk.date;
  }, 15000);

  // Foreground 8s / background 30s PVE telemetry polling
  const poller = createPollingLoop({
    foregroundMs: 8000,
    backgroundMs: 30000,
    request: async () => {
      const next = await apiGet('/api/pve/overview');
      if (destroyed || !next) return;
      pveData = next;
      if (next.summary) ctx.store.set({ pveSummary: next.summary });
      render();
    },
    onError: () => {
      // silent background refresh error
    },
  });
  poller.start({ immediate: false });

  return () => {
    destroyed = true;
    clearInterval(clockTimer);
    poller.stop();
  };
}
