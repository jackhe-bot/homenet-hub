/**
 * HomeNet Hub — Completely Isolated Subscription Share Landing Page
 * Strictly calls ONLY GET /api/share/:token and downloads /sub/:token.
 * Never touches /api/bootstrap, /api/overview, /api/auth/*, or any admin API.
 */

import {
  esc,
  safeUrl,
  fmtBytes,
  fmtLatency,
  copyText,
  badgeHtml,
  ringGaugeSvg,
  bindSegmentedIndicators,
  toast,
} from './components.js';
import { renderQrSvg } from './qrcode.js';

const THEME_STORAGE_KEY = 'homenet-theme';
const SUN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

function initShareThemeToggle() {
  const btn = document.getElementById('btnShareThemeToggle');
  const icon = document.getElementById('shareThemeIcon');
  const sync = () => {
    const isDark = document.documentElement.dataset.theme === 'dark';
    if (icon) icon.innerHTML = isDark ? SUN_SVG : MOON_SVG;
  };
  sync();
  btn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    sync();
    toast(next === 'dark' ? '已切换至深色外观' : '已切换至浅色外观', 'info');
  });
}

const GUIDES = {
  verge: [
    { t: '点击「一键导入 Clash Verge」', d: '浏览器将直接唤起本地 Clash Verge Rev，自动拉取节点列表与实时配额响应头。' },
    { t: '激活配置并开启系统代理 / TUN', d: '在左侧「订阅」页选中本配置，返回「代理」选择自动测速或指定区域节点。' },
    { t: '自动同步剩余流量与到期时间', d: '客户端会自动解析 Subscription-Userinfo 响应头并按策略定期刷新。' },
  ],
  mihomo: [
    { t: '复制专属订阅链接', d: '点击上方「复制订阅链接」，打开 Mihomo Party 左侧「订阅管理」。' },
    { t: '粘贴导入或拖入 YAML', d: '粘贴链接导入，或直接点击「下载本地 YAML」将文件拖入窗口。' },
    { t: '切换规则分流模式即可使用', d: '内置国内外分流与 DNS 优化，开箱支持 VLESS-Reality 与 Hysteria2。' },
  ],
  shadowrocket: [
    { t: '展开上方标准二维码', d: '在移动设备打开 Shadowrocket，点击左上角扫一扫扫描当前订阅二维码。' },
    { t: '开启自动后台更新', d: '长按订阅分组开启更新开关，以便节点扩容或变更时无感同步。' },
    { t: '将全局路由设为「配置」', d: '选择低延迟边缘节点即可流畅访问。' },
  ],
};

function extractToken() {
  const params = new URLSearchParams(window.location.search);
  const qToken = params.get('token');
  if (qToken) return qToken.trim();
  const match = window.location.pathname.match(/\/share\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

function daysLeft(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

function fmtShortDate(iso) {
  if (!iso) return '长期有效';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function statusMeta(st) {
  const map = {
    active: { label: '运行正常', tone: 'ok' },
    warning: { label: '配额预警', tone: 'warn' },
    device_limit: { label: '设备数已达上限', tone: 'warn' },
    exhausted: { label: '流量已熔断', tone: 'danger' },
    expired: { label: '已过期', tone: 'danger' },
    paused: { label: '已暂停', tone: 'neutral' },
    disabled: { label: '已停用', tone: 'neutral' },
    revoked: { label: '已吊销', tone: 'danger' },
  };
  return map[st] || { label: st || '未知状态', tone: 'neutral' };
}

let qrOpen = false;
let activeClient = 'verge';
let sharePayload = null;
let activeToken = '';
let segCleanup = null;

function renderError(title, desc) {
  const root = document.getElementById('shareRoot');
  if (!root) return;
  root.innerHTML = `
    <div class="bento-card" style="padding:56px 24px;text-align:center;">
      <div class="mono" style="font-size:11px;font-weight:600;letter-spacing:0.12em;color:var(--danger);margin-bottom:8px;">SUBSCRIPTION UNAVAILABLE</div>
      <h1 style="font-size:22px;font-weight:700;">${esc(title)}</h1>
      <p style="margin-top:8px;color:var(--text-secondary);font-size:13.5px;max-width:440px;margin-left:auto;margin-right:auto;">${esc(desc)}</p>
    </div>
  `;
}

function renderSharePage() {
  const root = document.getElementById('shareRoot');
  if (!root || !sharePayload) return;

  const sub = sharePayload.subscription || sharePayload;
  const nodes = Array.isArray(sharePayload.nodes)
    ? sharePayload.nodes
    : Array.isArray(sub.nodes)
      ? sub.nodes
      : [];

  const fallbackSubUrl = `${window.location.origin}/sub/${encodeURIComponent(activeToken)}`;
  const rawSubUrl =
    sharePayload.subscribeUrl ||
    sub.subscribeUrl ||
    sharePayload.subUrl ||
    sub.subUrl ||
    fallbackSubUrl;
  const subUrl = safeUrl(rawSubUrl) || fallbackSubUrl;
  const uploadBytes = Number(sub.uploadBytes ?? sub.usedUploadBytes ?? 0);
  const downloadBytes = Number(sub.downloadBytes ?? sub.usedDownloadBytes ?? 0);
  const usedBytes = Number(sub.usedBytes ?? (uploadBytes + downloadBytes));
  const quotaBytes = Number(sub.quotaBytes ?? 0);
  const remainBytes = Math.max(0, quotaBytes - usedBytes);
  const pctRaw = quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : 0;
  const pctBar = Math.min(100, pctRaw);

  const dLeft = daysLeft(sub.expireAt);
  const maxDevices = Math.max(0, Math.floor(Number(sub.maxDevices ?? 0)));
  const activeDeviceCount = Math.max(0, Math.floor(Number(sub.activeDeviceCount ?? 0)));
  const isDeviceLimitReached = maxDevices > 0 && activeDeviceCount >= maxDevices;

  let status = sub.status || 'active';
  if (status === 'active' && dLeft !== null && dLeft < 0) status = 'expired';
  if (status === 'active' && quotaBytes > 0 && usedBytes >= quotaBytes) status = 'exhausted';
  if (status === 'active' && (sharePayload.reason === 'device_limit' || sub.blockedReason === 'device_limit')) {
    status = 'device_limit';
  }

  const blocked =
    status === 'exhausted' ||
    status === 'paused' ||
    status === 'disabled' ||
    status === 'expired' ||
    status === 'revoked';
  const meta = statusMeta(status);
  const fillCls = status === 'exhausted' || pctRaw >= 95 ? 'danger' : pctRaw >= 80 ? 'warn' : '';
  const ringTone = status === 'exhausted' || pctRaw >= 95 ? 'danger' : pctRaw >= 80 ? 'warn' : 'accent';
  const clashUri = `clash://install-config?url=${encodeURIComponent(subUrl)}&name=${encodeURIComponent(sub.name || 'HomeNet')}`;

  document.title = `${sub.name || '专属订阅'} · HomeNet Hub`;
  const hdrBadge = document.getElementById('shareHeaderBadge');
  if (hdrBadge) {
    hdrBadge.className = `badge badge-${meta.tone}`;
    hdrBadge.textContent = meta.label;
  }

  let alertHtml = '';
  if (status === 'exhausted') {
    alertHtml = `
      <div class="fuse-alert">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <div>
          <div class="fuse-alert-title">流量已达配额上限 · 已触发自动熔断保护</div>
          <div class="fuse-alert-desc">当前已使用 ${esc(fmtBytes(usedBytes))}（上限 ${esc(fmtBytes(quotaBytes))}）。请联系管理员扩容或重置配额，恢复后原订阅链接将自动生效。</div>
        </div>
      </div>
    `;
  } else if (status === 'device_limit') {
    alertHtml = `
      <div class="fuse-alert" style="border-color:var(--warn-border);background:var(--warn-dim);">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--warn);"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
        <div>
          <div class="fuse-alert-title" style="color:var(--warn-text);">同时使用设备数已达上限 · 新设备拉取已受限</div>
          <div class="fuse-alert-desc">当前订阅限制最多 ${esc(maxDevices || activeDeviceCount)} 台设备同时使用（当前已有 ${esc(activeDeviceCount)} 台活跃）。请在旧设备停用订阅，或联系管理员踢出闲置设备 / 调高设备上限。</div>
        </div>
      </div>
    `;
  } else if (blocked) {
    alertHtml = `
      <div class="fuse-alert">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
        <div>
          <div class="fuse-alert-title">${status === 'expired' ? '订阅已过期 · 服务已停止下发' : '当前订阅已被暂停或吊销'}</div>
          <div class="fuse-alert-desc">客户端暂时无法拉取可用代理节点，恢复后直接点击更新即可重新同步。</div>
        </div>
      </div>
    `;
  }

  const remainFormatted = fmtBytes(remainBytes);
  const remainParts = remainFormatted.split(' ');
  const qrSvg = qrOpen ? renderQrSvg(subUrl, 180) : '';
  const guideSteps = GUIDES[activeClient] || GUIDES.verge;

  root.innerHTML = `
    <!-- Hero Quota Bento Card -->
    <section class="bento-card">
      <div class="share-header" style="margin-bottom:20px;">
        <div>
          <div class="share-eyebrow">PRIVATE SUBSCRIPTION ENDPOINT</div>
          <h1 class="share-title">${esc(sub.name || '专属订阅')}</h1>
          <div class="share-remark">${esc(sub.notes || sub.remark || '加密代理订阅通道 · 支持实时流量同步')}</div>
        </div>
        ${badgeHtml(meta.label, meta.tone)}
      </div>

      ${alertHtml ? `<div style="margin-bottom:18px;">${alertHtml}</div>` : ''}

      <div class="share-quota-top">
        <div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:5px;">剩余可用流量</div>
          <div class="share-remain-val" style="color:${status === 'exhausted' ? 'var(--danger)' : 'var(--text-primary)'}">
            ${esc(remainParts[0] || '0')}<span class="unit">${esc(remainParts[1] || 'GB')}</span>
          </div>
          <div class="mono muted" style="font-size:12px;margin-top:6px;">
            ${dLeft === null ? '长期有效' : dLeft < 0 ? '已过期' : `剩余 ${dLeft} 天`} · 到期 ${esc(fmtShortDate(sub.expireAt))}
          </div>
        </div>
        ${ringGaugeSvg(pctBar, { size: 78, stroke: 7, tone: ringTone, sublabel: '已用' })}
      </div>

      <div class="progress-bar lg">
        <div class="progress-fill ${fillCls}" style="width:${pctBar.toFixed(1)}%"></div>
      </div>

      <div class="share-metrics-grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));">
        <div class="tonal-panel">
          <div style="font-size:11.5px;color:var(--text-muted);">已用 / 总配额</div>
          <div class="mono" style="margin-top:4px;font-size:13.5px;font-weight:600;">${esc(fmtBytes(usedBytes))} / ${esc(fmtBytes(quotaBytes))}</div>
        </div>
        <div class="tonal-panel">
          <div style="font-size:11.5px;color:var(--text-muted);">上行 / 下行拆分</div>
          <div class="mono" style="margin-top:4px;font-size:13.5px;font-weight:600;">${esc(fmtBytes(uploadBytes))} ↑ · ${esc(fmtBytes(downloadBytes))} ↓</div>
        </div>
        <div class="tonal-panel">
          <div style="font-size:11.5px;color:var(--text-muted);">授权可用节点</div>
          <div class="mono" style="margin-top:4px;font-size:13.5px;font-weight:600;">${nodes.filter((n) => n.status === 'online' || n.online).length} / ${nodes.length} 在线</div>
        </div>
        <div class="tonal-panel">
          <div style="font-size:11.5px;color:var(--text-muted);">允许设备数</div>
          <div class="mono ${isDeviceLimitReached || status === 'device_limit' ? 'text-warn' : ''}" style="margin-top:4px;font-size:13.5px;font-weight:600;">
            ${maxDevices > 0 ? `${esc(maxDevices)} 台（当前 ${esc(activeDeviceCount)} 台活跃）` : '不限制'}
          </div>
        </div>
      </div>
    </section>

    <!-- Actions & QR Bento Card -->
    <section class="bento-card">
      <div class="share-cta-row">
        <button class="btn btn-primary btn-lg" id="btnShareImportVerge" type="button" ${blocked ? 'disabled' : ''}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
          一键导入 Clash Verge
        </button>
        <button class="btn btn-tonal btn-lg" id="btnShareCopyUrl" type="button">复制订阅链接</button>
        <button class="btn btn-tonal btn-lg" id="btnShareDownloadYaml" type="button" ${blocked ? 'disabled' : ''}>下载本地 YAML</button>
        <button class="btn btn-lg ${qrOpen ? 'btn-accent-outline' : 'btn-tonal'}" id="btnShareToggleQr" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3"/></svg>
          ${qrOpen ? '收起二维码' : '展开二维码'}
        </button>
      </div>

      <div class="share-url-box">
        <span class="share-url-text">${esc(subUrl)}</span>
        <span class="mono muted" style="font-size:10.5px;font-weight:600;flex-shrink:0;">SUB URL</span>
      </div>

      <div class="qr-expand-panel ${qrOpen ? 'open' : ''}">
        <div class="qr-frame">${qrSvg}</div>
        <div style="flex:1;min-width:200px;">
          <div style="font-size:14px;font-weight:700;">标准订阅二维码（ISO/IEC 18004）</div>
          <div style="margin-top:6px;font-size:12.5px;color:var(--text-secondary);line-height:1.6;">
            使用 Shadowrocket、Clash Verge 移动端或 Mihomo Party 扫码即可导入本专属订阅。请勿将二维码转发给未授权人员。
          </div>
          <div class="mono text-accent" style="margin-top:10px;font-size:11.5px;word-break:break-all;">${esc(subUrl)}</div>
        </div>
      </div>
    </section>

    <!-- Authorized Edge Nodes Bento Card -->
    <section class="bento-card">
      <div class="section-head">
        <div class="section-head-left">
          <div class="section-title">授权边缘节点</div>
          <div class="section-sub">仅展示当前订阅已绑定的 ${nodes.length} 个代理节点状态与实时延迟。</div>
        </div>
      </div>
      <div class="node-flat-list">
        ${nodes.length
          ? nodes.map((n) => {
              const isOnline = n.status === 'online' || n.online === true;
              return `
                <div class="node-flat-row">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;flex-wrap:wrap;">
                    <span class="region-code">${esc(n.region || 'EDGE')}</span>
                    <span style="font-weight:600;">${esc(n.name || 'Proxy Node')}</span>
                    ${n.protocol ? badgeHtml(String(n.protocol).toUpperCase(), 'neutral') : ''}
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
                    ${badgeHtml(isOnline ? '在线' : '离线', isOnline ? 'ok' : 'neutral')}
                    <span class="mono" style="min-width:54px;text-align:right;font-weight:600;color:${!isOnline ? 'var(--text-muted)' : Number(n.latencyMs) > 150 ? 'var(--warn-text)' : 'var(--ok-text)'};">
                      ${isOnline ? esc(fmtLatency(n.latencyMs)) : '—'}
                    </span>
                  </div>
                </div>
              `;
            }).join('')
          : `<div style="padding:18px 0;color:var(--text-muted);font-size:12.5px;">当前订阅尚未绑定可用节点</div>`}
      </div>
    </section>

    <!-- 3-Step Import Guide Bento Card -->
    <section class="bento-card">
      <div class="section-head">
        <div class="section-title">3 步完成客户端导入</div>
        <div class="seg-control" id="shareGuideSeg">
          <button type="button" data-client="verge" class="${activeClient === 'verge' ? 'active' : ''}">Clash Verge</button>
          <button type="button" data-client="mihomo" class="${activeClient === 'mihomo' ? 'active' : ''}">Mihomo Party</button>
          <button type="button" data-client="shadowrocket" class="${activeClient === 'shadowrocket' ? 'active' : ''}">Shadowrocket</button>
        </div>
      </div>
      <div>
        ${guideSteps.map((step, idx) => `
          <div class="guide-step">
            <div class="step-num">${idx + 1}</div>
            <div>
              <div style="font-size:13.5px;font-weight:600;">${esc(step.t)}</div>
              <div style="margin-top:3px;font-size:12.5px;color:var(--text-secondary);">${esc(step.d)}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </section>
  `;

  if (segCleanup) segCleanup();
  segCleanup = bindSegmentedIndicators(root);

  root.querySelector('#btnShareImportVerge')?.addEventListener('click', () => {
    const safeClashUri = safeUrl(clashUri, { allowClash: true });
    if (!safeClashUri) {
      toast('订阅链接格式异常，无法唤起客户端', 'danger');
      return;
    }
    toast('正在唤起 Clash Verge 导入订阅...', 'ok');
    const a = document.createElement('a');
    a.href = safeClashUri;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  root.querySelector('#btnShareCopyUrl')?.addEventListener('click', () => {
    copyText(subUrl, '已复制专属订阅链接');
  });

  root.querySelector('#btnShareDownloadYaml')?.addEventListener('click', async () => {
    const btn = root.querySelector('#btnShareDownloadYaml');
    btn.disabled = true;
    try {
      const res = await fetch(`/sub/${encodeURIComponent(activeToken)}`, { credentials: 'omit' });
      if (!res.ok) {
        throw new Error(`拉取配置失败 (${res.status})`);
      }
      const yamlText = await res.text();
      const blob = new Blob([yamlText], { type: 'text/yaml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      const safeName = String(sub.name || 'homenet-sub').replace(/[\\/:*?"<>|]+/g, '-');
      a.download = `${safeName}.yaml`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      toast('已下载最新 Clash YAML 配置文件', 'ok');
    } catch (err) {
      toast(err?.message || '下载 YAML 失败', 'danger');
    } finally {
      btn.disabled = blocked;
    }
  });

  root.querySelector('#btnShareToggleQr')?.addEventListener('click', () => {
    qrOpen = !qrOpen;
    renderSharePage();
  });

  root.querySelectorAll('#shareGuideSeg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeClient = btn.getAttribute('data-client') || 'verge';
      renderSharePage();
    });
  });
}

async function initShare() {
  initShareThemeToggle();
  activeToken = extractToken();
  if (!activeToken) {
    renderError('缺少订阅分享令牌', '请确认分享链接完整有效，形如 /share/<token>。');
    return;
  }

  try {
    const res = await fetch(`/api/share/${encodeURIComponent(activeToken)}`, {
      method: 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      renderError('订阅不存在或已失效', (data && (data.error || data.message)) || '该链接可能已被管理员轮换或吊销，请联系管理员获取最新链接。');
      return;
    }
    sharePayload = data;
    renderSharePage();
  } catch {
    renderError('无法加载订阅状态', '网络异常或服务暂不可达，请稍后刷新页面重试。');
  }
}

initShare();
