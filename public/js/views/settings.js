/**
 * HomeNet Hub — System Settings, Appearance Theme, Global Policy, Security & Integrations
 * Apple iOS Liquid Glass 2-Column Settings Layout · Drawer-Backed Password / OIDC / Webhook Guides
 */

import { apiGet, apiPatch, apiPut } from '../api.js';
import { auditTableHtml, bindAuditDetails } from '../audit-format.js';
import { pageInfo, pagerHtml, bindPager } from '../pagination.js';
import {
  esc,
  badgeHtml,
  copyText,
  emptyStateHtml,
  openDrawer,
  skeletonCardsHtml,
  toast,
} from '../components.js';
import { staggerReveal } from '../effects.js';

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function statusTone(st) {
  if (st === 'connected' || st === 'live' || st === 'ok') return 'ok';
  if (st === 'demo') return 'indigo';
  return 'danger';
}

function iosSwitchHtml(id, checked) {
  return `
    <label class="ios-switch" style="position:relative;">
      <input id="${esc(id)}" type="checkbox" ${checked ? 'checked' : ''} />
      <span class="ios-switch-track"><span class="ios-switch-thumb"></span></span>
    </label>
  `;
}

export async function renderView(containerEl, ctx = {}) {
  let destroyed = false;
  let auditModule = '';
  let auditPage = 1;
  let auditSize = 20;
  let auditSeq = 0;
  containerEl.innerHTML = skeletonCardsHtml(4, 'kpi');

  const syncThemeCards = () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    containerEl.querySelectorAll('[data-theme-choice]').forEach((card) => {
      const isMatch = card.getAttribute('data-theme-choice') === cur;
      card.classList.toggle('active', isMatch);
      card.setAttribute('aria-pressed', String(isMatch));
    });
    const themeBadge = containerEl.querySelector('#settingsThemeBadge');
    if (themeBadge) {
      themeBadge.textContent = cur === 'dark' ? '当前：深色石墨' : '当前：浅色陶瓷';
    }
  };
  window.addEventListener('homenet:theme-change', syncThemeCards);

  async function loadAll() {
    let data;
    try {
      data = await apiGet('/api/settings');
    } catch (err) {
      if (destroyed) return;
      containerEl.innerHTML = `<div class="bento-card">${emptyStateHtml({ title: '系统设置加载失败', desc: err?.message })}</div>`;
      return;
    }
    if (destroyed) return;

    const settings = data?.settings || {};
    const integrations = data?.integrations || {};
    const system = data?.system || {};
    const authState = ctx.store?.get ? ctx.store.get() : {};
    const currentUser = authState.user?.username || 'admin';
    const oidc = authState.oidc || {};
    const origin = window.location.origin;
    const currentTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

    const webhookCurl = `curl -sS -X POST "${origin}/api/webhook/usage" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Secret: <YOUR_WEBHOOK_SECRET>" \\\n  -d '{\n    "email": "user@example.com",\n    "uploadBytes": 104857600,\n    "downloadBytes": 524288000\n  }'`;

    const oidcEnvExample = `OIDC_PROVIDER_NAME=Authentik SSO\nOIDC_ISSUER=https://sso.example.com/application/o/homenet-hub\nOIDC_CLIENT_ID=homenet-hub\nOIDC_CLIENT_SECRET=<YOUR_CLIENT_SECRET>\nOIDC_REDIRECT_URI=${origin}/auth/oidc/callback\nOIDC_ALLOWED_USERS=admin,admin@example.com`;

    const headscaleInt = integrations.headscale || {};
    const openluckyInt = integrations.openlucky || {};

    containerEl.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <!-- 1. Integration Health & Runtime Telemetry Strip -->
        <section class="bento-grid-4">
          <div class="bento-card bento-kpi reveal-item">
            <div class="bento-kpi-top">
              <span class="icon-tile tone-ok" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10.8 7.2L6.2 15.8M13.2 7.2l4.6 8.6M7.5 18h9"/></svg>
              </span>
              ${badgeHtml(headscaleInt.status || 'unknown', statusTone(headscaleInt.status))}
            </div>
            <div>
              <div class="muted" style="font-size:12px;">Headscale 控制面</div>
              <div class="kpi-value" style="font-size:18px;margin-top:3px;">${esc((headscaleInt.mode || 'demo').toUpperCase())}</div>
            </div>
            <div class="bento-kpi-foot">
              <span class="mono muted truncate">${esc(headscaleInt.controlUrl || headscaleInt.url || '未配置实连地址')}</span>
            </div>
          </div>

          <div class="bento-card bento-kpi reveal-item">
            <div class="bento-kpi-top">
              <span class="icon-tile tone-indigo" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              </span>
              ${badgeHtml(openluckyInt.status || 'unknown', statusTone(openluckyInt.status))}
            </div>
            <div>
              <div class="muted" style="font-size:12px;">OpenLucky 网关</div>
              <div class="kpi-value" style="font-size:18px;margin-top:3px;">${esc((openluckyInt.mode || 'demo').toUpperCase())}</div>
            </div>
            <div class="bento-kpi-foot">
              <span class="mono muted truncate">${esc(openluckyInt.url || openluckyInt.publicUrl || (openluckyInt.mode === 'demo' ? '内置演示沙盒 (Demo)' : '未配置实连地址'))}</span>
            </div>
          </div>

          <div class="bento-card bento-kpi reveal-item">
            <div class="bento-kpi-top">
              <span class="icon-tile tone-blue" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              </span>
              ${badgeHtml(oidc.enabled ? '已启用' : '未启用', oidc.enabled ? 'ok' : 'neutral')}
            </div>
            <div>
              <div class="muted" style="font-size:12px;">OIDC 单点登录</div>
              <div class="kpi-value" style="font-size:18px;margin-top:3px;">${esc(oidc.enabled ? oidc.providerName || 'SSO' : '本地密码')}</div>
            </div>
            <div class="bento-kpi-foot">
              <span class="mono muted">PKCE S256 · State/Nonce</span>
            </div>
          </div>

          <div class="bento-card bento-kpi reveal-item">
            <div class="bento-kpi-top">
              <span class="icon-tile tone-teal" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
              </span>
              ${badgeHtml(`v${system.version || authState.app?.version || '1.0.0'}`, 'accent')}
            </div>
            <div>
              <div class="muted" style="font-size:12px;">运行环境时长</div>
              <div class="kpi-value" style="font-size:18px;margin-top:3px;">${esc(formatUptime(system.uptimeSec))}</div>
            </div>
            <div class="bento-kpi-foot">
              <span class="mono muted">${esc(system.nodeVersion || 'Node.js')}</span>
            </div>
          </div>
        </section>

        <!-- 2. Clean 2-Column iOS Settings Layout -->
        <section class="split-grid ratio-60-40" style="align-items:start;">
          <!-- Left Column: Global Subscription, Circuit-Breaker & External Entry Policy -->
          <div class="bento-card reveal-item" style="padding:20px 22px;">
            <div class="section-head" style="margin-bottom:16px;">
              <div class="section-head-left">
                <div class="section-title">全局策略与外部入口</div>
                <div class="section-sub">控制 Clash 订阅响应头、自动熔断策略、节点探针周期、日志留存及外部面板地址。</div>
              </div>
            </div>

            <form id="settingsForm" class="form-grid">
              <div class="field">
                <label for="cfgBaseUrl">订阅基准地址 (Base URL) <span class="hint">留空跟随当前域名</span></label>
                <input id="cfgBaseUrl" name="baseUrl" type="url" placeholder="https://hub.example.com" value="${esc(settings.baseUrl || '')}" />
              </div>

              <div class="field">
                <label for="cfgProfileInterval">客户端刷新间隔 (小时)</label>
                <input id="cfgProfileInterval" name="profileUpdateInterval" type="number" min="1" max="168" value="${esc(settings.profileUpdateInterval ?? 12)}" />
              </div>

              <div class="field">
                <label for="cfgBlockedBehavior">超额 / 停用订阅策略</label>
                <select id="cfgBlockedBehavior" name="blockedSubBehavior">
                  <option value="reject" ${settings.blockedSubBehavior !== 'notice' ? 'selected' : ''}>返回 HTTP 403 拒绝拉取</option>
                  <option value="notice" ${settings.blockedSubBehavior === 'notice' ? 'selected' : ''}>返回熔断提示占位 YAML</option>
                </select>
              </div>

              <div class="field">
                <label for="cfgProbeInterval">后台探针巡检周期 (分钟)</label>
                <input id="cfgProbeInterval" name="probeIntervalMin" type="number" min="1" max="1440" value="${esc(settings.probeIntervalMin ?? 15)}" />
              </div>

              <div class="field">
                <label for="cfgDeviceWindowHours">设备活跃窗口 (小时) <span class="hint">0 为持久绑定</span></label>
                <input id="cfgDeviceWindowHours" name="deviceWindowHours" type="number" min="0" max="720" step="1" value="${esc(settings.deviceWindowHours ?? 24)}" />
              </div>

              <div class="field">
                <label for="cfgLogRetentionDays">普通异常保留 (天) <span class="hint">1~30 天；攻击永久留存</span></label>
                <input id="cfgLogRetentionDays" name="logRetentionDays" type="number" min="1" max="30" step="1" value="${esc(settings.logRetentionDays ?? 7)}" />
              </div>

              <div class="field">
                <label for="cfgOpenluckyUrl">OpenLucky 公开地址 <span class="hint">用于快捷跳转</span></label>
                <input id="cfgOpenluckyUrl" name="openluckyPublicUrl" type="url" placeholder="https://lucky.example.com" value="${esc(settings.openluckyPublicUrl || '')}" />
              </div>

              <div class="field">
                <label for="cfgHeadplaneUrl">Headplane 公开地址 <span class="hint">可选，组网跳转</span></label>
                <input id="cfgHeadplaneUrl" name="headplanePublicUrl" type="url" placeholder="https://headplane.example.com" value="${esc(settings.headplanePublicUrl || '')}" />
              </div>

              <div class="field-inline" style="border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);padding:11px 13px;">
                <div style="min-width:0;">
                  <div style="font-size:13px;font-weight:600;color:var(--text-primary);">启用超额自动熔断保护</div>
                  <div class="muted" style="font-size:11.5px;margin-top:2px;">Webhook 或记账超出订阅配额时自动切换为 exhausted</div>
                </div>
                ${iosSwitchHtml('cfgAutoBreak', settings.autoCircuitBreak !== false)}
              </div>

              <div class="field-inline" style="border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);padding:11px 13px;">
                <div style="min-width:0;">
                  <div style="font-size:13px;font-weight:600;color:var(--text-primary);">下发 Subscription-Userinfo 头</div>
                  <div class="muted" style="font-size:11.5px;margin-top:2px;">使 Clash Verge / Shadowrocket 展示剩余流量与到期日</div>
                </div>
                ${iosSwitchHtml('cfgSendUserInfo', settings.sendUserInfoHeader !== false)}
              </div>

              <div class="field-full" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:10px;border-top:1px solid var(--ios-divider);">
                <span class="muted" style="font-size:11.5px;">保存后立即生效并同步至调度器与订阅下发</span>
                <button class="btn btn-primary" type="submit" id="btnSaveSettings">保存全局策略</button>
              </div>
            </form>
          </div>

          <!-- Right Column: Appearance Theme + Security & Backup + OIDC / Webhook Integration Cards -->
          <div style="display:flex;flex-direction:column;gap:14px;min-width:0;">
            <!-- Card A: Appearance Theme Selector (Live-Synced with Topbar) -->
            <div class="bento-card reveal-item" style="padding:18px 20px;">
              <div class="section-head" style="margin-bottom:12px;">
                <div class="section-head-left">
                  <div class="section-title" style="font-size:15px;">外观与主题</div>
                  <div class="section-sub">与顶栏明暗开关实时同步，即时重绘图表与玻璃质感。</div>
                </div>
                <span class="badge badge-accent" id="settingsThemeBadge">${currentTheme === 'dark' ? '当前：深色石墨' : '当前：浅色陶瓷'}</span>
              </div>

              <div class="theme-card-grid" style="max-width:none;">
                <button type="button" class="theme-preview-card ${currentTheme === 'light' ? 'active' : ''}" data-theme-choice="light" aria-pressed="${currentTheme === 'light'}">
                  <div class="theme-swatch-frame swatch-light">
                    <div style="display:flex;gap:6px;align-items:center;">
                      <span style="width:9px;height:9px;border-radius:50%;background:#007AFF;"></span>
                      <span style="width:44%;height:6px;border-radius:4px;background:#0F172A;opacity:0.18;"></span>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                      <div style="height:22px;border-radius:7px;background:#FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.08);"></div>
                      <div style="height:22px;border-radius:7px;background:#FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.08);"></div>
                    </div>
                  </div>
                  <div>
                    <div style="font-weight:700;font-size:13px;color:var(--text-primary);">Apple Porcelain</div>
                    <div class="muted" style="font-size:11px;margin-top:2px;">浅色通透柔白画布</div>
                  </div>
                </button>

                <button type="button" class="theme-preview-card ${currentTheme === 'dark' ? 'active' : ''}" data-theme-choice="dark" aria-pressed="${currentTheme === 'dark'}">
                  <div class="theme-swatch-frame swatch-dark">
                    <div style="display:flex;gap:6px;align-items:center;">
                      <span style="width:9px;height:9px;border-radius:50%;background:#0A84FF;"></span>
                      <span style="width:44%;height:6px;border-radius:4px;background:#F5F7FA;opacity:0.25;"></span>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                      <div style="height:22px;border-radius:7px;background:#181A20;border:1px solid rgba(255,255,255,0.09);"></div>
                      <div style="height:22px;border-radius:7px;background:#21242D;border:1px solid rgba(255,255,255,0.09);"></div>
                    </div>
                  </div>
                  <div>
                    <div style="font-weight:700;font-size:13px;color:var(--text-primary);">Apple Graphite</div>
                    <div class="muted" style="font-size:11px;margin-top:2px;">深色低眩光石墨面板</div>
                  </div>
                </button>
              </div>
            </div>

            <!-- Card B: Account Security, Config Export & Audit Shortcut -->
            <div class="bento-card reveal-item" style="padding:18px 20px;">
              <div class="section-head" style="margin-bottom:12px;">
                <div class="section-head-left">
                  <div class="section-title" style="font-size:15px;">账户安全与运维工具</div>
                  <div class="section-sub">管理当前账号凭据、脱敏备份导出与全站审计入口。</div>
                </div>
                <span class="badge badge-neutral mono">${esc(currentUser)}</span>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
                  <div style="min-width:0;">
                    <div style="font-size:13px;font-weight:650;color:var(--text-primary);">修改管理员密码</div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">更新后自动吊销其他设备的历史登录会话</div>
                  </div>
                  <button type="button" class="btn btn-tonal btn-sm" id="btnOpenPwdDrawer" style="flex-shrink:0;">修改密码</button>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
                  <div style="min-width:0;">
                    <div style="font-size:13px;font-weight:650;color:var(--text-primary);">导出脱敏配置 JSON</div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">自动剔除密钥与密码，适合归档与迁移核对</div>
                  </div>
                  <button type="button" class="btn btn-tonal btn-sm" id="btnExportConfig" style="flex-shrink:0;">导出 JSON</button>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
                  <div style="min-width:0;">
                    <div style="font-size:13px;font-weight:650;color:var(--text-primary);">全站操作审计日志</div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">已统一收敛至「异常与日志」中心，支持检索与分页</div>
                  </div>
                  <button type="button" class="btn btn-primary btn-sm" id="btnGoAuditLogs" style="flex-shrink:0;">查看审计 →</button>
                </div>
              </div>
            </div>

            <!-- Card C: OIDC SSO & Webhook Integration Docs (Drawer-Backed) -->
            <div class="bento-card reveal-item" style="padding:18px 20px;">
              <div class="section-head" style="margin-bottom:12px;">
                <div class="section-head-left">
                  <div class="section-title" style="font-size:15px;">OIDC 与 Webhook 集成</div>
                  <div class="section-sub">点击展开抽屉查看完整环境变量模板与 cURL 调用文档。</div>
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);flex-wrap:wrap;">
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                      <span style="font-size:13px;font-weight:650;color:var(--text-primary);">OIDC 单点登录 (SSO)</span>
                      ${badgeHtml(oidc.enabled ? `已激活 · ${oidc.providerName || 'SSO'}` : '待配置', oidc.enabled ? 'ok' : 'neutral')}
                    </div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">兼容 Authentik / Authelia / Pocket ID · PKCE S256</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    <button type="button" class="btn btn-ghost btn-sm" id="btnCopyOidc">复制 .env</button>
                    <button type="button" class="btn btn-tonal btn-sm" id="btnOpenOidcDrawer">配置详情</button>
                  </div>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);flex-wrap:wrap;">
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                      <span style="font-size:13px;font-weight:650;color:var(--text-primary);">Webhook 流量上报</span>
                      ${badgeHtml('POST /api/webhook/usage', 'accent')}
                    </div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">节点采集脚本实时累加订阅用量并触发自动熔断</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    <button type="button" class="btn btn-ghost btn-sm" id="btnCopyWebhook">复制 cURL</button>
                    <button type="button" class="btn btn-tonal btn-sm" id="btnOpenWebhookDrawer">接口文档</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 3. Full-Site Operation Audit Logs (Module Filterable via /api/audit-logs) -->
        <section class="bento-card reveal-item" style="padding:18px 20px;">
          <div class="section-head" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div class="section-head-left">
              <div class="section-title" style="font-size:15.5px;">全站操作审计日志</div>
              <div class="section-sub">按业务模块精准检索全部配置变更与安全操作，点击任意行「详情」查看完整记录。</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <div class="ios-segmented" id="auditModulePills" role="tablist" aria-label="按模块筛选审计日志">
                ${[
                  ['', '全部'],
                  ['auth', '认证'],
                  ['vps', 'VPS'],
                  ['sub', '订阅'],
                  ['mesh', 'Mesh'],
                  ['pve', 'PVE'],
                  ['openlucky', 'OpenLucky'],
                  ['iconhub', 'IconHub'],
                  ['settings', '设置'],
                ]
                  .map(
                    ([mod, label]) =>
                      `<button type="button" class="ios-seg-btn pill ${auditModule === mod ? 'active' : ''}" data-audit-mod="${esc(mod)}">${esc(label)}</button>`
                  )
                  .join('')}
              </div>
              <button type="button" class="btn btn-tonal btn-sm" id="btnReloadAudits">刷新日志</button>
            </div>
          </div>
          <div id="auditTableHost"></div>
        </section>
      </div>
    `;

    // Bind Theme Cards (Live synced with topbar theme toggle via homenet:theme-change)
    containerEl.querySelectorAll('[data-theme-choice]').forEach((card) => {
      card.addEventListener('click', () => {
        const target = card.getAttribute('data-theme-choice');
        if (typeof ctx.applyTheme === 'function') {
          ctx.applyTheme(target);
        } else {
          document.documentElement.dataset.theme = target;
          try {
            localStorage.setItem('homenet-theme', target);
          } catch {
            // ignore storage errors
          }
          window.dispatchEvent(new CustomEvent('homenet:theme-change', { detail: { theme: target } }));
        }
        syncThemeCards();
        toast(target === 'dark' ? '已切换至 Apple Graphite 深色外观' : '已切换至 Apple Porcelain 浅色外观', 'ok');
      });
    });

    // Bind Global Policy Form Save
    containerEl.querySelector('#settingsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = containerEl.querySelector('#btnSaveSettings');
      if (btn) btn.disabled = true;
      try {
        const rawDeviceWindow = containerEl.querySelector('#cfgDeviceWindowHours')?.value;
        const parsedDeviceWindow =
          rawDeviceWindow === '' || rawDeviceWindow === undefined ? 24 : Number(rawDeviceWindow);
        const deviceWindowHours =
          Number.isFinite(parsedDeviceWindow) && parsedDeviceWindow >= 0 ? Math.floor(parsedDeviceWindow) : 24;

        const rawLogRetention = containerEl.querySelector('#cfgLogRetentionDays')?.value;
        const parsedLogRetention =
          rawLogRetention === '' || rawLogRetention === undefined ? 7 : Number(rawLogRetention);
        const logRetentionDays = Number.isFinite(parsedLogRetention)
          ? Math.min(30, Math.max(1, Math.round(parsedLogRetention)))
          : 7;

        const payload = {
          baseUrl: containerEl.querySelector('#cfgBaseUrl').value.trim(),
          profileUpdateInterval: Number(containerEl.querySelector('#cfgProfileInterval').value) || 12,
          blockedSubBehavior: containerEl.querySelector('#cfgBlockedBehavior').value,
          probeIntervalMin: Number(containerEl.querySelector('#cfgProbeInterval').value) || 15,
          deviceWindowHours,
          logRetentionDays,
          openluckyPublicUrl: containerEl.querySelector('#cfgOpenluckyUrl').value.trim(),
          headplanePublicUrl: containerEl.querySelector('#cfgHeadplaneUrl').value.trim(),
          autoCircuitBreak: containerEl.querySelector('#cfgAutoBreak').checked,
          sendUserInfoHeader: containerEl.querySelector('#cfgSendUserInfo').checked,
        };
        await apiPatch('/api/settings', payload);
        await ctx.refreshAuth?.();
        toast('全局策略已保存并生效', 'ok');
      } catch (err) {
        toast(err?.message || '保存设置失败', 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Drawer 1: Admin Password Change
    containerEl.querySelector('#btnOpenPwdDrawer')?.addEventListener('click', () => {
      openDrawer({
        title: '修改管理员密码',
        subtitle: `当前账号：${currentUser} · 修改成功后将自动吊销其他设备的历史登录会话`,
        width: 460,
        contentHtml: `
          <form id="pwdForm" style="display:flex;flex-direction:column;gap:14px;">
            <div class="field">
              <label for="curPwd">当前密码</label>
              <input id="curPwd" type="password" required autocomplete="current-password" placeholder="输入当前管理员密码" />
            </div>
            <div class="field">
              <label for="newPwd">新密码 <span class="hint mono">至少 8 位</span></label>
              <input id="newPwd" type="password" required minlength="8" autocomplete="new-password" placeholder="输入新密码" />
            </div>
            <div class="field">
              <label for="confirmNewPwd">确认新密码</label>
              <input id="confirmNewPwd" type="password" required minlength="8" autocomplete="new-password" placeholder="再次输入新密码" />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--ios-divider);">
              <button type="button" class="btn btn-tonal" id="btnPwdDrawerCancel">取消</button>
              <button type="submit" class="btn btn-primary" id="btnChangePwd">更新登录密码</button>
            </div>
          </form>
        `,
        onMount(bodyEl, { close }) {
          bodyEl.querySelector('#btnPwdDrawerCancel')?.addEventListener('click', close);
          bodyEl.querySelector('#pwdForm')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const currentPassword = bodyEl.querySelector('#curPwd').value;
            const newPassword = bodyEl.querySelector('#newPwd').value;
            const confirmNew = bodyEl.querySelector('#confirmNewPwd').value;
            if (newPassword.length < 8) {
              toast('新密码长度至少为 8 位', 'warn');
              return;
            }
            if (newPassword !== confirmNew) {
              toast('两次输入的新密码不一致', 'warn');
              return;
            }
            const btn = bodyEl.querySelector('#btnChangePwd');
            if (btn) {
              btn.disabled = true;
              btn.textContent = '更新中…';
            }
            try {
              await apiPut('/api/auth/password', { currentPassword, newPassword });
              toast('管理员密码已更新，其他历史会话已自动注销', 'ok');
              close();
            } catch (err) {
              toast(err?.message || '修改密码失败', 'danger');
              if (btn) {
                btn.disabled = false;
                btn.textContent = '更新登录密码';
              }
            }
          });
          bodyEl.querySelector('#curPwd')?.focus();
        },
      });
    });

    // Drawer 2: OIDC SSO Guide
    containerEl.querySelector('#btnOpenOidcDrawer')?.addEventListener('click', () => {
      openDrawer({
        title: 'OIDC 单点登录（SSO）配置指南',
        subtitle: '兼容 Authentik / Authelia / Pocket ID，配置环境变量并重启后自动激活登录页 SSO 按钮',
        width: 560,
        contentHtml: `
          <div style="display:flex;flex-direction:column;gap:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
              <div>
                <div style="font-size:12.5px;font-weight:650;color:var(--text-primary);">当前集成状态</div>
                <div class="muted mono" style="font-size:11.5px;margin-top:2px;">回调地址：${esc(`${origin}/auth/oidc/callback`)}</div>
              </div>
              ${badgeHtml(oidc.enabled ? `已激活 · ${oidc.providerName || 'SSO'}` : '未启用', oidc.enabled ? 'ok' : 'neutral')}
            </div>

            <div>
              <div class="code-block-header">
                <span>OIDC 环境变量模板 (.env)</span>
                <button class="btn btn-sm btn-ghost" type="button" id="btnDrawerCopyOidc">复制模板</button>
              </div>
              <pre class="code-block">${esc(oidcEnvExample)}</pre>
            </div>

            <div class="muted" style="font-size:12px;line-height:1.6;">
              安全特性：默认启用 PKCE S256 挑战与一次性 State / Nonce 校验，并通过 <code class="mono">OIDC_ALLOWED_USERS</code> 白名单限制允许登录的管理员账号。
            </div>
          </div>
        `,
        onMount(bodyEl) {
          bodyEl.querySelector('#btnDrawerCopyOidc')?.addEventListener('click', () => {
            copyText(oidcEnvExample, '已复制 OIDC 环境变量模板');
          });
        },
      });
    });

    // Drawer 3: Webhook Usage Reporting Docs
    containerEl.querySelector('#btnOpenWebhookDrawer')?.addEventListener('click', () => {
      openDrawer({
        title: 'Webhook 增量流量上报接口文档',
        subtitle: '在 VPS 节点定时采集脚本中调用此接口，实时累加订阅流量并触发超额自动熔断',
        width: 560,
        contentHtml: `
          <div style="display:flex;flex-direction:column;gap:14px;">
            <div style="padding:12px 14px;border-radius:14px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);display:flex;flex-direction:column;gap:6px;font-size:12px;">
              <div><strong>接口地址：</strong><span class="mono">POST ${esc(origin)}/api/webhook/usage</span></div>
              <div><strong>鉴权请求头：</strong><span class="mono">X-Webhook-Secret: &lt;YOUR_WEBHOOK_SECRET&gt;</span></div>
              <div class="muted">请求体字段：<code class="mono">email</code>（订阅标识）、<code class="mono">uploadBytes</code>（本次增量上传字节）、<code class="mono">downloadBytes</code>（本次增量下载字节）。</div>
            </div>

            <div>
              <div class="code-block-header">
                <span>cURL 调用示例</span>
                <button class="btn btn-sm btn-ghost" type="button" id="btnDrawerCopyWebhook">复制命令</button>
              </div>
              <pre class="code-block">${esc(webhookCurl)}</pre>
            </div>
          </div>
        `,
        onMount(bodyEl) {
          bodyEl.querySelector('#btnDrawerCopyWebhook')?.addEventListener('click', () => {
            copyText(webhookCurl, '已复制 Webhook 上报命令');
          });
        },
      });
    });

    // Quick Copy & Config Export & Audit Jump
    containerEl.querySelector('#btnCopyOidc')?.addEventListener('click', () => {
      copyText(oidcEnvExample, '已复制 OIDC 环境变量模板');
    });
    containerEl.querySelector('#btnCopyWebhook')?.addEventListener('click', () => {
      copyText(webhookCurl, '已复制 Webhook 上报命令');
    });

    containerEl.querySelector('#btnGoAuditLogs')?.addEventListener('click', () => {
      if (typeof ctx.navigate === 'function') {
        ctx.navigate('logs', { tab: 'audits' });
      } else if (typeof ctx.store?.navigate === 'function') {
        ctx.store.navigate('logs', { tab: 'audits' });
      } else {
        window.location.hash = '#/logs';
      }
    });

    containerEl.querySelector('#btnExportConfig')?.addEventListener('click', async () => {
      try {
        const exported = await apiGet('/api/export-config');
        const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `homenet-hub-export-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('已导出脱敏配置备份文件', 'ok');
      } catch (err) {
        toast(err?.message || '导出配置失败', 'danger');
      }
    });

    async function loadAudits() {
      const host = containerEl.querySelector('#auditTableHost');
      if (!host) return;
      const seq = ++auditSeq;
      host.innerHTML = `<div class="muted" style="padding:20px;text-align:center;">正在加载操作审计日志…</div>`;
      try {
        const qs = new URLSearchParams({ page: String(auditPage), limit: String(auditSize) });
        if (auditModule) qs.set('module', auditModule);
        const res = await apiGet(`/api/audit-logs?${qs.toString()}`);
        if (destroyed || seq !== auditSeq) return;
        const logs = Array.isArray(res?.items) ? res.items : Array.isArray(res?.audits) ? res.audits : [];
        const total = Number(res?.pagination?.total ?? res?.total ?? logs.length);
        const p = pageInfo(total, res?.pagination?.page ?? auditPage, auditSize);
        auditPage = p.page;
        if (!logs.length) {
          host.innerHTML = emptyStateHtml({
            title: '暂无操作审计记录',
            desc: auditModule ? '当前模块下暂无审计记录，可切换至「全部」查看。' : '尚未产生管理操作记录。',
          });
          return;
        }
        host.innerHTML = `${auditTableHtml(logs)}<div id="settingsAuditPager"></div>`;
        bindAuditDetails(host, logs);
        const pagerHost = host.querySelector('#settingsAuditPager');
        if (pagerHost && p.total > 0) {
          pagerHost.innerHTML = pagerHtml(p, '全站操作审计分页');
          bindPager(pagerHost, p, (nextPage, nextSize) => {
            auditPage = nextPage;
            auditSize = nextSize;
            loadAudits();
          });
        }
      } catch (err) {
        if (destroyed || seq !== auditSeq) return;
        host.innerHTML = emptyStateHtml({
          title: '加载审计日志失败',
          desc: err?.message || '请稍后重试',
        });
      }
    }

    containerEl.querySelectorAll('#auditModulePills [data-audit-mod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        auditModule = btn.getAttribute('data-audit-mod') || '';
        auditPage = 1;
        containerEl.querySelectorAll('#auditModulePills [data-audit-mod]').forEach((b) =>
          b.classList.toggle('active', (b.getAttribute('data-audit-mod') || '') === auditModule)
        );
        loadAudits();
      });
    });

    containerEl.querySelector('#btnReloadAudits')?.addEventListener('click', () => loadAudits());

    loadAudits();
    staggerReveal(containerEl);
  }

  await loadAll();

  return () => {
    destroyed = true;
    window.removeEventListener('homenet:theme-change', syncThemeCards);
  };
}
