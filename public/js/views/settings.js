/**
 * HomeNet Hub — Codex-Style Segmented Settings Modal
 * Flat hairline-separated sections (no Bento KPI cards) · Full /api/settings, password, OIDC, Webhook, export & audit support
 */

import { apiGet, apiPatch, apiPost, apiPut } from '../api.js';
import { auditTableHtml, bindAuditDetails } from '../audit-format.js';
import { pageInfo, pagerHtml, bindPager } from '../pagination.js';
import { validatePinInput } from '../personal-utils.js';
import {
  esc,
  badgeHtml,
  copyText,
  emptyStateHtml,
  toast,
} from '../components.js';

const SECTIONS = [
  {
    id: 'general',
    label: '常规与外观',
    desc: '',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  },
  {
    id: 'subscription',
    label: '订阅与安全',
    desc: '',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>`,
  },
  {
    id: 'account',
    label: '账号与集成',
    desc: '',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4z"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`,
  },
  {
    id: 'audit',
    label: '审计与导出',
    desc: '',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`,
  },
];

const AUDIT_MODULES = [
  ['', '全部'],
  ['auth', '认证'],
  ['vps', 'VPS'],
  ['sub', '订阅'],
  ['mesh', 'Mesh'],
  ['pve', 'PVE'],
  ['openlucky', 'OpenLucky'],
  ['iconhub', 'IconHub'],
  ['personal', '个人空间'],
  ['settings', '设置'],
];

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

function currentThemeValue() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function createDraftFromSettings(settings = {}) {
  return {
    baseUrl: settings.baseUrl || '',
    profileUpdateInterval: settings.profileUpdateInterval ?? 12,
    blockedSubBehavior: settings.blockedSubBehavior === 'notice' ? 'notice' : 'reject',
    probeIntervalMin: settings.probeIntervalMin ?? 15,
    deviceWindowHours: settings.deviceWindowHours ?? 24,
    logRetentionDays: settings.logRetentionDays ?? 7,
    openluckyPublicUrl: settings.openluckyPublicUrl || '',
    headplanePublicUrl: settings.headplanePublicUrl || '',
    autoCircuitBreak: settings.autoCircuitBreak !== false,
    sendUserInfoHeader: settings.sendUserInfoHeader !== false,
  };
}

function sanitizePayload(draft) {
  const parsedInterval = Number(draft.profileUpdateInterval);
  const profileUpdateInterval = Number.isFinite(parsedInterval) && parsedInterval >= 1
    ? Math.min(168, Math.round(parsedInterval))
    : 12;

  const parsedProbe = Number(draft.probeIntervalMin);
  const probeIntervalMin = Number.isFinite(parsedProbe) && parsedProbe >= 1
    ? Math.min(1440, Math.round(parsedProbe))
    : 15;

  const parsedDeviceWindow =
    draft.deviceWindowHours === '' || draft.deviceWindowHours === undefined
      ? 24
      : Number(draft.deviceWindowHours);
  const deviceWindowHours =
    Number.isFinite(parsedDeviceWindow) && parsedDeviceWindow >= 0
      ? Math.min(720, Math.floor(parsedDeviceWindow))
      : 24;

  const parsedLogRetention =
    draft.logRetentionDays === '' || draft.logRetentionDays === undefined
      ? 7
      : Number(draft.logRetentionDays);
  const logRetentionDays = Number.isFinite(parsedLogRetention)
    ? Math.min(30, Math.max(1, Math.round(parsedLogRetention)))
    : 7;

  return {
    baseUrl: String(draft.baseUrl || '').trim(),
    profileUpdateInterval,
    blockedSubBehavior: draft.blockedSubBehavior === 'notice' ? 'notice' : 'reject',
    probeIntervalMin,
    deviceWindowHours,
    logRetentionDays,
    openluckyPublicUrl: String(draft.openluckyPublicUrl || '').trim(),
    headplanePublicUrl: String(draft.headplanePublicUrl || '').trim(),
    autoCircuitBreak: Boolean(draft.autoCircuitBreak),
    sendUserInfoHeader: Boolean(draft.sendUserInfoHeader),
  };
}

function mountSettingsPanel(hostEl, ctx = {}, { isModal = false, initialTab = 'general', onClose = null } = {}) {
  let destroyed = false;
  let activeTab = SECTIONS.some((s) => s.id === initialTab) ? initialTab : 'general';
  let loaded = false;
  let loadError = null;
  let settingsData = null;
  let draft = createDraftFromSettings();
  let saving = false;

  // Inline disclosure toggles inside Account & Integrations
  let pwdOpen = false;
  let ledgerPinOpen = false;
  let ledgerPinConfigured = false;
  let oidcOpen = false;
  let webhookOpen = false;

  // Audit table state
  let auditModule = '';
  let auditPage = 1;
  let auditSize = isModal ? 10 : 20;
  let auditSeq = 0;

  const authState = ctx.store?.get ? ctx.store.get() : {};
  const currentUser = authState.user?.username || 'admin';
  const userRole = authState.user?.role || 'admin';
  const authMethod = authState.user?.authMethod || 'local';
  const oidc = authState.oidc || {};
  const origin = window.location.origin;

  const webhookCurl = `curl -sS -X POST "${origin}/api/webhook/usage" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Secret: <YOUR_WEBHOOK_SECRET>" \\\n  -d '{\n    "email": "user@example.com",\n    "uploadBytes": 104857600,\n    "downloadBytes": 524288000\n  }'`;

  const oidcEnvExample = `OIDC_PROVIDER_NAME=Authentik SSO\nOIDC_ISSUER=https://sso.example.com/application/o/homenet-hub\nOIDC_CLIENT_ID=homenet-hub\nOIDC_CLIENT_SECRET=<YOUR_CLIENT_SECRET>\nOIDC_REDIRECT_URI=${origin}/auth/oidc/callback\nOIDC_ALLOWED_USERS=admin,admin@example.com`;

  function applyThemeChoice(target) {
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
  }

  function syncThemeControl() {
    const cur = currentThemeValue();
    hostEl.querySelectorAll('[data-cs-theme]').forEach((btn) => {
      const match = btn.getAttribute('data-cs-theme') === cur;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
  }

  const onThemeChange = () => {
    if (!destroyed) syncThemeControl();
  };
  window.addEventListener('homenet:theme-change', onThemeChange);

  function renderLoadingHtml() {
    return `
      <div class="codex-settings-loading">
        <div class="skeleton-row" style="width:42%;height:16px;"></div>
        <div class="skeleton-row" style="width:100%;height:42px;margin-top:10px;"></div>
        <div class="skeleton-row" style="width:100%;height:42px;margin-top:8px;"></div>
        <div class="skeleton-row" style="width:86%;height:42px;margin-top:8px;"></div>
      </div>
    `;
  }

  function renderGeneralSection() {
    const curTheme = currentThemeValue();
    const integrations = settingsData?.integrations || {};
    const system = settingsData?.system || {};
    const headscaleInt = integrations.headscale || {};
    const openluckyInt = integrations.openlucky || {};
    const version = system.version || authState.app?.version || '1.0.0';

    const renderIntegrationStatus = (info) => {
      const mode = String(info?.mode || 'demo').trim().toLowerCase();
      const status = String(info?.status || mode || 'unknown').trim().toLowerCase();
      if (mode === 'demo' || status === 'demo') {
        return badgeHtml('演示模式', 'indigo');
      }
      const statusLabel = status === 'ok' || status === 'online' || status === 'connected'
        ? '已连接'
        : status === 'error' || status === 'offline'
          ? '连接异常'
          : status === 'unconfigured'
            ? '未配置'
            : info?.status || '未知';
      const showMode = mode && mode !== status && mode !== 'live';
      return `${showMode ? `<span class="codex-inline-meta mono">${esc(mode.toUpperCase())}</span>` : ''}${badgeHtml(statusLabel, statusTone(status))}`;
    };

    return `
      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">外观</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">主题外观</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <div class="codex-seg-toggle" role="group" aria-label="选择主题外观">
                <button type="button" class="codex-seg-btn ${curTheme === 'light' ? 'active' : ''}" data-cs-theme="light" aria-pressed="${curTheme === 'light'}">浅色</button>
                <button type="button" class="codex-seg-btn ${curTheme === 'dark' ? 'active' : ''}" data-cs-theme="dark" aria-pressed="${curTheme === 'dark'}">深色</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">外部面板与巡检</h3>
        <form id="csGeneralForm">
          <div class="codex-settings-list">
            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csOpenluckyUrl">OpenLucky 公开地址</label>
              </div>
              <div class="codex-settings-row-ctrl">
                <input class="codex-input codex-input-url" id="csOpenluckyUrl" data-draft-key="openluckyPublicUrl" type="url" placeholder="https://lucky.example.com" value="${esc(draft.openluckyPublicUrl)}" />
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csHeadplaneUrl">Headplane 公开地址</label>
              </div>
              <div class="codex-settings-row-ctrl">
                <input class="codex-input codex-input-url" id="csHeadplaneUrl" data-draft-key="headplanePublicUrl" type="url" placeholder="https://headplane.example.com" value="${esc(draft.headplanePublicUrl)}" />
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csProbeInterval">后台探针巡检周期</label>
                <div class="codex-settings-row-desc">定期探测 VPS 节点连通性与延迟的时间间隔（1~1440 分钟）</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <div class="codex-num-group">
                  <input class="codex-input codex-input-num" id="csProbeInterval" data-draft-key="probeIntervalMin" type="number" min="1" max="1440" value="${esc(draft.probeIntervalMin)}" />
                  <span class="codex-unit">分钟</span>
                </div>
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csLogRetentionDays">普通异常日志保留</label>
                <div class="codex-settings-row-desc">自动清理超出天数的普通异常（1~30 天），安全攻击记录永久留存</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <div class="codex-num-group">
                  <input class="codex-input codex-input-num" id="csLogRetentionDays" data-draft-key="logRetentionDays" type="number" min="1" max="30" step="1" value="${esc(draft.logRetentionDays)}" />
                  <span class="codex-unit">天</span>
                </div>
              </div>
            </div>
          </div>

          <div class="codex-settings-savebar">
            <span></span>
            <button type="submit" class="btn btn-primary btn-sm" id="btnSaveGeneral" ${saving ? 'disabled' : ''}>${saving ? '保存中…' : '保存更改'}</button>
          </div>
        </form>
      </section>

      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">运行状态</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">控制平面运行时</div>
              <div class="codex-settings-row-desc mono">${esc(system.nodeVersion || 'Node.js')} · 已连续运行 ${esc(formatUptime(system.uptimeSec))}</div>
            </div>
            <div class="codex-settings-row-ctrl">
              ${badgeHtml(`v${version}`, 'accent')}
            </div>
          </div>

          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">Headscale 控制面</div>
              <div class="codex-settings-row-desc mono truncate">${esc(headscaleInt.controlUrl || headscaleInt.url || '未配置实连地址')}</div>
            </div>
            <div class="codex-settings-row-ctrl">
              ${renderIntegrationStatus(headscaleInt)}
            </div>
          </div>

          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">OpenLucky 网关</div>
              <div class="codex-settings-row-desc mono truncate">${esc(openluckyInt.url || openluckyInt.publicUrl || (openluckyInt.mode === 'demo' ? '内置演示沙盒 (Demo)' : '未配置实连地址'))}</div>
            </div>
            <div class="codex-settings-row-ctrl">
              ${renderIntegrationStatus(openluckyInt)}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderSubscriptionSection() {
    return `
      <form id="csSubForm">
        <section class="codex-settings-section">
          <h3 class="codex-settings-section-title">订阅分发</h3>
          <div class="codex-settings-list">
            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csBaseUrl">订阅基准地址 (Base URL)</label>
                <div class="codex-settings-row-desc">留空时自动跟随当前访问域名生成订阅链接</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <input class="codex-input codex-input-url" id="csBaseUrl" data-draft-key="baseUrl" type="url" placeholder="https://hub.example.com" value="${esc(draft.baseUrl)}" />
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csProfileInterval">客户端刷新间隔</label>
                <div class="codex-settings-row-desc">向 Clash 等客户端下发 Profile-Update-Interval 周期（1~168 小时）</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <div class="codex-num-group">
                  <input class="codex-input codex-input-num" id="csProfileInterval" data-draft-key="profileUpdateInterval" type="number" min="1" max="168" value="${esc(draft.profileUpdateInterval)}" />
                  <span class="codex-unit">小时</span>
                </div>
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csDeviceWindowHours">设备活跃窗口</label>
                <div class="codex-settings-row-desc">统计活跃设备的时间窗口（0~720 小时，0 表示持久绑定）</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <div class="codex-num-group">
                  <input class="codex-input codex-input-num" id="csDeviceWindowHours" data-draft-key="deviceWindowHours" type="number" min="0" max="720" step="1" value="${esc(draft.deviceWindowHours)}" />
                  <span class="codex-unit">小时</span>
                </div>
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <div class="codex-settings-row-title">下发 Subscription-Userinfo 头</div>
                <div class="codex-settings-row-desc">让 Clash Verge / Shadowrocket 展示剩余流量与到期日</div>
              </div>
              <div class="codex-settings-row-ctrl">
                ${iosSwitchHtml('csSendUserInfo', draft.sendUserInfoHeader)}
              </div>
            </div>
          </div>
        </section>

        <section class="codex-settings-section">
          <h3 class="codex-settings-section-title">超额与熔断保护</h3>
          <div class="codex-settings-list">
            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <div class="codex-settings-row-title">启用超额自动熔断保护</div>
                <div class="codex-settings-row-desc">Webhook 或记账超出订阅配额时自动切换为 exhausted</div>
              </div>
              <div class="codex-settings-row-ctrl">
                ${iosSwitchHtml('csAutoBreak', draft.autoCircuitBreak)}
              </div>
            </div>

            <div class="codex-settings-row">
              <div class="codex-settings-row-info">
                <label class="codex-settings-row-title" for="csBlockedBehavior">超额 / 停用订阅策略</label>
                <div class="codex-settings-row-desc">订阅被熔断或手动停用时拉取接口的返回行为</div>
              </div>
              <div class="codex-settings-row-ctrl">
                <select class="codex-select" id="csBlockedBehavior" data-draft-key="blockedSubBehavior">
                  <option value="reject" ${draft.blockedSubBehavior !== 'notice' ? 'selected' : ''}>返回 HTTP 403 拒绝拉取</option>
                  <option value="notice" ${draft.blockedSubBehavior === 'notice' ? 'selected' : ''}>返回熔断提示占位 YAML</option>
                </select>
              </div>
            </div>
          </div>

          <div class="codex-settings-savebar">
            <span></span>
            <button type="submit" class="btn btn-primary btn-sm" id="btnSaveSub" ${saving ? 'disabled' : ''}>${saving ? '保存中…' : '保存策略'}</button>
          </div>
        </section>
      </form>
    `;
  }

  function renderAccountSection() {
    return `
      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">管理员账号</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">当前登录身份</div>
              <div class="codex-settings-row-desc">角色：${esc(userRole)} · 认证方式：${esc(authMethod)}</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <span class="badge badge-neutral mono">${esc(currentUser)}</span>
            </div>
          </div>

          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">修改管理员密码</div>
              <div class="codex-settings-row-desc">更新成功后自动吊销其他设备的历史登录会话</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-tonal btn-sm" id="btnTogglePwdPanel">${pwdOpen ? '收起' : '修改密码'}</button>
            </div>
          </div>

          ${
            pwdOpen
              ? `
            <div class="codex-settings-disclosure">
              <form id="csPwdForm" class="codex-inline-form">
                <div class="codex-inline-form-grid">
                  <div class="field">
                    <label for="csCurPwd">当前密码</label>
                    <input id="csCurPwd" type="password" required autocomplete="current-password" placeholder="输入当前管理员密码" />
                  </div>
                  <div class="field">
                    <label for="csNewPwd">新密码 <span class="hint mono">至少 8 位</span></label>
                    <input id="csNewPwd" type="password" required minlength="8" autocomplete="new-password" placeholder="输入新密码" />
                  </div>
                  <div class="field">
                    <label for="csConfirmPwd">确认新密码</label>
                    <input id="csConfirmPwd" type="password" required minlength="8" autocomplete="new-password" placeholder="再次输入新密码" />
                  </div>
                </div>
                <div class="codex-inline-form-actions">
                  <button type="button" class="btn btn-ghost btn-sm" id="btnCancelPwd">取消</button>
                  <button type="submit" class="btn btn-primary btn-sm" id="btnSubmitPwd">更新登录密码</button>
                </div>
              </form>
            </div>
          `
              : ''
          }

          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">
                <span>往来账二级密码</span>
                ${badgeHtml(ledgerPinConfigured ? '已设置' : '未设置', ledgerPinConfigured ? 'ok' : 'neutral')}
              </div>
              <div class="codex-settings-row-desc">独立保护「个人空间 · 往来账」的 4–20 位非空白二级密码，修改后其他设备自动锁定</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-tonal btn-sm" id="btnToggleLedgerPinPanel">
                ${ledgerPinOpen ? '收起' : ledgerPinConfigured ? '修改' : '设置'}
              </button>
            </div>
          </div>

          ${
            ledgerPinOpen
              ? `
            <div class="codex-settings-disclosure">
              <form id="csLedgerPinForm" class="codex-inline-form">
                <div class="codex-inline-form-grid">
                  ${
                    ledgerPinConfigured
                      ? `
                    <div class="field">
                      <label for="csCurLedgerPin">原二级密码</label>
                      <input id="csCurLedgerPin" type="password" required autocomplete="current-password" placeholder="输入当前二级密码" />
                    </div>
                  `
                      : ''
                  }
                  <div class="field">
                    <label for="csNewLedgerPin">${ledgerPinConfigured ? '新二级密码' : '二级密码'} <span class="hint mono">4–20 位非空白</span></label>
                    <input id="csNewLedgerPin" type="password" required minlength="4" maxlength="20" autocomplete="new-password" placeholder="输入新二级密码" />
                  </div>
                  <div class="field">
                    <label for="csConfirmLedgerPin">确认二级密码</label>
                    <input id="csConfirmLedgerPin" type="password" required minlength="4" maxlength="20" autocomplete="new-password" placeholder="再次输入确认" />
                  </div>
                </div>
                <div class="codex-inline-form-actions">
                  <button type="button" class="btn btn-ghost btn-sm" id="btnCancelLedgerPin">取消</button>
                  <button type="submit" class="btn btn-primary btn-sm" id="btnSubmitLedgerPin">${ledgerPinConfigured ? '更新二级密码' : '设置二级密码'}</button>
                </div>
              </form>
            </div>
          `
              : ''
          }
        </div>
      </section>

      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">OIDC 单点登录 (SSO)</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">
                <span>SSO 集成状态</span>
                ${badgeHtml(oidc.enabled ? `已激活 · ${oidc.providerName || 'SSO'}` : '未启用', oidc.enabled ? 'ok' : 'neutral')}
              </div>
              <div class="codex-settings-row-desc">兼容 Authentik / Authelia / Pocket ID · 默认启用 PKCE S256 与 State/Nonce 校验</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-ghost btn-sm" id="btnCopyOidc">复制 .env</button>
              <button type="button" class="btn btn-tonal btn-sm" id="btnToggleOidc">${oidcOpen ? '收起模板' : '配置模板'}</button>
            </div>
          </div>

          ${
            oidcOpen
              ? `
            <div class="codex-settings-disclosure">
              <div class="codex-disclosure-meta">
                <span>回调地址：</span><code class="mono">${esc(`${origin}/auth/oidc/callback`)}</code>
              </div>
              <pre class="code-block codex-code-block">${esc(oidcEnvExample)}</pre>
              <div class="muted" style="font-size:11.5px;line-height:1.55;">
                配置以上环境变量并重启服务后，登录页将自动激活 SSO 登录按钮；通过 <code class="mono">OIDC_ALLOWED_USERS</code> 限制允许登录的管理员账号。
              </div>
            </div>
          `
              : ''
          }
        </div>
      </section>

      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">Webhook 流量上报</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">
                <span>增量流量上报接口</span>
                ${badgeHtml('POST /api/webhook/usage', 'accent')}
              </div>
              <div class="codex-settings-row-desc">节点采集脚本定时上报增量字节并触发超额自动熔断</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-ghost btn-sm" id="btnCopyWebhook">复制 cURL</button>
              <button type="button" class="btn btn-tonal btn-sm" id="btnToggleWebhook">${webhookOpen ? '收起文档' : '接口文档'}</button>
            </div>
          </div>

          ${
            webhookOpen
              ? `
            <div class="codex-settings-disclosure">
              <div class="codex-disclosure-meta">
                <span>鉴权请求头：</span><code class="mono">X-Webhook-Secret: &lt;YOUR_WEBHOOK_SECRET&gt;</code>
              </div>
              <div class="muted" style="font-size:11.5px;line-height:1.55;">
                请求体字段：<code class="mono">email</code>（订阅标识）、<code class="mono">uploadBytes</code>（增量上传字节）、<code class="mono">downloadBytes</code>（增量下载字节）。
              </div>
              <pre class="code-block codex-code-block">${esc(webhookCurl)}</pre>
            </div>
          `
              : ''
          }
        </div>
      </section>
    `;
  }

  function renderAuditSection() {
    return `
      <section class="codex-settings-section">
        <h3 class="codex-settings-section-title">配置备份与日志入口</h3>
        <div class="codex-settings-list">
          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">导出脱敏配置 JSON</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-tonal btn-sm" id="btnExportConfig">导出 JSON</button>
            </div>
          </div>

          <div class="codex-settings-row">
            <div class="codex-settings-row-info">
              <div class="codex-settings-row-title">全站异常与审计中心</div>
            </div>
            <div class="codex-settings-row-ctrl">
              <button type="button" class="btn btn-ghost btn-sm" id="btnGoAuditLogs">前往日志中心 →</button>
            </div>
          </div>
        </div>
      </section>

      <section class="codex-settings-section">
        <div class="codex-settings-section-head">
          <h3 class="codex-settings-section-title" style="margin:0;">操作审计记录</h3>
          <button type="button" class="btn btn-ghost btn-sm" id="btnReloadAudits">刷新</button>
        </div>
        <div class="codex-audit-filters" id="csAuditModulePills" role="tablist" aria-label="按模块筛选审计日志">
          ${AUDIT_MODULES.map(
            ([mod, label]) =>
              `<button type="button" class="codex-filter-pill ${auditModule === mod ? 'active' : ''}" data-audit-mod="${esc(mod)}">${esc(label)}</button>`
          ).join('')}
        </div>
        <div id="csAuditTableHost" class="codex-audit-table-host"></div>
      </section>
    `;
  }

  async function saveSettings(btnEl) {
    if (saving) return;
    saving = true;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '保存中…';
    }
    try {
      const payload = sanitizePayload(draft);
      const res = await apiPatch('/api/settings', payload);
      if (res?.settings) {
        draft = createDraftFromSettings(res.settings);
        if (settingsData) settingsData.settings = res.settings;
      }
      await ctx.refreshAuth?.();
      toast('系统设置已保存并生效', 'ok');
    } catch (err) {
      toast(err?.message || '保存设置失败', 'danger');
    } finally {
      saving = false;
      if (!destroyed && btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = activeTab === 'subscription' ? '保存策略' : '保存更改';
      }
    }
  }

  async function loadAudits() {
    const host = hostEl.querySelector('#csAuditTableHost');
    if (!host) return;
    const seq = ++auditSeq;
    host.innerHTML = `<div class="muted" style="padding:18px 0;text-align:center;font-size:12px;">正在加载操作审计日志…</div>`;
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
      host.innerHTML = `${auditTableHtml(logs)}<div id="csAuditPager"></div>`;
      bindAuditDetails(host, logs);
      const pagerHost = host.querySelector('#csAuditPager');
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

  function bindActiveContent(contentEl) {
    // Draft input bindings (shared across General & Subscription tabs)
    contentEl.querySelectorAll('[data-draft-key]').forEach((el) => {
      const key = el.getAttribute('data-draft-key');
      const sync = () => {
        draft[key] = el.value;
      };
      el.addEventListener('input', sync);
      el.addEventListener('change', sync);
    });

    // Switches
    contentEl.querySelector('#csSendUserInfo')?.addEventListener('change', (e) => {
      draft.sendUserInfoHeader = Boolean(e.target.checked);
    });
    contentEl.querySelector('#csAutoBreak')?.addEventListener('change', (e) => {
      draft.autoCircuitBreak = Boolean(e.target.checked);
    });

    // Theme segmented control
    contentEl.querySelectorAll('[data-cs-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-cs-theme');
        applyThemeChoice(target);
        syncThemeControl();
        toast(target === 'dark' ? '已切换至深色外观' : '已切换至浅色外观', 'ok');
      });
    });

    // Forms
    contentEl.querySelector('#csGeneralForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveSettings(contentEl.querySelector('#btnSaveGeneral'));
    });

    contentEl.querySelector('#csSubForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveSettings(contentEl.querySelector('#btnSaveSub'));
    });

    // Account: inline password form
    contentEl.querySelector('#btnTogglePwdPanel')?.addEventListener('click', () => {
      pwdOpen = !pwdOpen;
      renderContent();
      if (pwdOpen) hostEl.querySelector('#csCurPwd')?.focus();
    });

    contentEl.querySelector('#btnCancelPwd')?.addEventListener('click', () => {
      pwdOpen = false;
      renderContent();
    });

    contentEl.querySelector('#csPwdForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = contentEl.querySelector('#csCurPwd')?.value || '';
      const newPassword = contentEl.querySelector('#csNewPwd')?.value || '';
      const confirmNew = contentEl.querySelector('#csConfirmPwd')?.value || '';
      if (newPassword.length < 8) {
        toast('新密码长度至少为 8 位', 'warn');
        return;
      }
      if (newPassword !== confirmNew) {
        toast('两次输入的新密码不一致', 'warn');
        return;
      }
      const btn = contentEl.querySelector('#btnSubmitPwd');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '更新中…';
      }
      try {
        await apiPut('/api/auth/password', { currentPassword, newPassword });
        toast('管理员密码已更新，其他历史会话已自动注销', 'ok');
        pwdOpen = false;
        renderContent();
      } catch (err) {
        toast(err?.message || '修改密码失败', 'danger');
        if (btn) {
          btn.disabled = false;
          btn.textContent = '更新登录密码';
        }
      }
    });

    // Account: inline ledger secondary PIN form
    contentEl.querySelector('#btnToggleLedgerPinPanel')?.addEventListener('click', () => {
      ledgerPinOpen = !ledgerPinOpen;
      renderContent();
      if (ledgerPinOpen) {
        hostEl.querySelector(ledgerPinConfigured ? '#csCurLedgerPin' : '#csNewLedgerPin')?.focus();
      }
    });

    contentEl.querySelector('#btnCancelLedgerPin')?.addEventListener('click', () => {
      ledgerPinOpen = false;
      renderContent();
    });

    contentEl.querySelector('#csLedgerPinForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPin = contentEl.querySelector('#csCurLedgerPin')?.value || '';
      const newPin = contentEl.querySelector('#csNewLedgerPin')?.value || '';
      const confirmPin = contentEl.querySelector('#csConfirmLedgerPin')?.value || '';
      if (!validatePinInput(newPin)) {
        toast('二级密码须为 4–20 位非空白字符', 'warn');
        return;
      }
      if (newPin !== confirmPin) {
        toast('两次输入的二级密码不一致', 'warn');
        return;
      }
      const btn = contentEl.querySelector('#btnSubmitLedgerPin');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '提交中…';
      }
      try {
        const payload = ledgerPinConfigured ? { currentPin, pin: newPin } : { pin: newPin };
        await apiPost('/api/personal/ledger/pin', payload);
        const wasConfigured = ledgerPinConfigured;
        ledgerPinConfigured = true;
        ledgerPinOpen = false;
        toast(wasConfigured ? '往来账二级密码已更新并自动解锁' : '往来账二级密码已设置并自动解锁', 'ok');
        renderContent();
      } catch (err) {
        toast(err?.message || '设置往来账二级密码失败', 'danger');
        if (btn) {
          btn.disabled = false;
          btn.textContent = ledgerPinConfigured ? '更新二级密码' : '设置二级密码';
        }
      }
    });

    // OIDC & Webhook actions
    contentEl.querySelector('#btnCopyOidc')?.addEventListener('click', () => {
      copyText(oidcEnvExample, '已复制 OIDC 环境变量模板');
    });
    contentEl.querySelector('#btnToggleOidc')?.addEventListener('click', () => {
      oidcOpen = !oidcOpen;
      renderContent();
    });

    contentEl.querySelector('#btnCopyWebhook')?.addEventListener('click', () => {
      copyText(webhookCurl, '已复制 Webhook 上报命令');
    });
    contentEl.querySelector('#btnToggleWebhook')?.addEventListener('click', () => {
      webhookOpen = !webhookOpen;
      renderContent();
    });

    // Export config JSON
    contentEl.querySelector('#btnExportConfig')?.addEventListener('click', async () => {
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

    // Jump to full Audit Logs page
    contentEl.querySelector('#btnGoAuditLogs')?.addEventListener('click', () => {
      if (typeof onClose === 'function') onClose();
      if (typeof ctx.navigate === 'function') {
        ctx.navigate('logs', { tab: 'audits' });
      } else if (typeof ctx.store?.navigate === 'function') {
        ctx.store.navigate('logs', { tab: 'audits' });
      } else {
        window.location.hash = '#/logs';
      }
    });

    // Audit filters & reload
    contentEl.querySelectorAll('#csAuditModulePills [data-audit-mod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        auditModule = btn.getAttribute('data-audit-mod') || '';
        auditPage = 1;
        contentEl.querySelectorAll('#csAuditModulePills [data-audit-mod]').forEach((b) =>
          b.classList.toggle('active', (b.getAttribute('data-audit-mod') || '') === auditModule)
        );
        loadAudits();
      });
    });

    contentEl.querySelector('#btnReloadAudits')?.addEventListener('click', () => loadAudits());

    if (activeTab === 'audit' && loaded) {
      loadAudits();
    }
  }

  function renderContent() {
    if (destroyed) return;
    const section = SECTIONS.find((s) => s.id === activeTab) || SECTIONS[0];

    // Sync nav active state
    hostEl.querySelectorAll('[data-cs-tab]').forEach((btn) => {
      const isCur = btn.getAttribute('data-cs-tab') === activeTab;
      btn.classList.toggle('active', isCur);
      btn.setAttribute('aria-selected', String(isCur));
    });

    const titleEl = hostEl.querySelector('#csActiveTitle');
    const descEl = hostEl.querySelector('#csActiveDesc');
    if (titleEl) titleEl.textContent = section.label;
    if (descEl) {
      descEl.textContent = section.desc || '';
      descEl.hidden = !section.desc;
    }

    const footEl = hostEl.querySelector('#csNavFoot');
    if (footEl && settingsData?.system) {
      const ver = settingsData.system.version || authState.app?.version || '1.0.0';
      footEl.textContent = `v${ver} · ${formatUptime(settingsData.system.uptimeSec)}`;
    }

    const contentEl = hostEl.querySelector('#csContentBody');
    if (!contentEl) return;

    if (!loaded) {
      if (loadError) {
        contentEl.innerHTML = emptyStateHtml({
          title: '系统设置加载失败',
          desc: loadError,
          actionHtml: `<button type="button" class="btn btn-primary btn-sm" id="btnRetrySettingsLoad">重试加载</button>`,
        });
        contentEl.querySelector('#btnRetrySettingsLoad')?.addEventListener('click', fetchSettings);
      } else {
        contentEl.innerHTML = renderLoadingHtml();
      }
      return;
    }

    let html = '';
    if (activeTab === 'general') html = renderGeneralSection();
    else if (activeTab === 'subscription') html = renderSubscriptionSection();
    else if (activeTab === 'account') html = renderAccountSection();
    else if (activeTab === 'audit') html = renderAuditSection();

    contentEl.innerHTML = html;
    contentEl.scrollTop = 0;
    bindActiveContent(contentEl);
  }

  function renderShell() {
    const section = SECTIONS.find((s) => s.id === activeTab) || SECTIONS[0];
    hostEl.innerHTML = `
      <div class="codex-settings-modal ${isModal ? '' : 'is-embedded'}" role="${isModal ? 'dialog' : 'region'}" ${isModal ? 'aria-modal="true"' : ''} aria-label="系统设置">
        <aside class="codex-settings-nav" aria-label="设置分类">
          <div class="codex-settings-nav-head">
            <span class="codex-settings-nav-title">系统设置</span>
          </div>
          <div class="codex-settings-nav-list" role="tablist" aria-orientation="vertical">
            ${SECTIONS.map(
              (s) => `
              <button
                type="button"
                role="tab"
                class="codex-settings-nav-item ${s.id === activeTab ? 'active' : ''}"
                data-cs-tab="${esc(s.id)}"
                aria-selected="${s.id === activeTab}"
              >
                <span class="codex-settings-nav-icon" aria-hidden="true">${s.icon}</span>
                <span>${esc(s.label)}</span>
              </button>
            `
            ).join('')}
          </div>
          <div class="codex-settings-nav-foot mono" id="csNavFoot">HomeNet Hub</div>
        </aside>

        <div class="codex-settings-main">
          <header class="codex-settings-header">
            <div class="codex-settings-header-text">
              <h2 class="codex-settings-title" id="csActiveTitle">${esc(section.label)}</h2>
              <p class="codex-settings-sub" id="csActiveDesc" ${section.desc ? '' : 'hidden'}>${esc(section.desc)}</p>
            </div>
            ${
              isModal
                ? `
              <button type="button" class="codex-settings-close" id="csCloseBtn" aria-label="关闭系统设置" title="关闭 (ESC)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            `
                : ''
            }
          </header>

          <div class="codex-settings-content" id="csContentBody">
            ${renderLoadingHtml()}
          </div>
        </div>
      </div>
    `;

    hostEl.querySelectorAll('[data-cs-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-cs-tab');
        if (!next || next === activeTab) return;
        activeTab = next;
        renderContent();
      });
    });

    if (isModal && typeof onClose === 'function') {
      hostEl.querySelector('#csCloseBtn')?.addEventListener('click', onClose);
    }
  }

  async function fetchSettings() {
    loaded = false;
    loadError = null;
    renderContent();
    try {
      const [settingsRes, pinStatusRes] = await Promise.allSettled([
        apiGet('/api/settings'),
        apiGet('/api/personal/ledger/lock-status'),
      ]);
      if (destroyed) return;
      if (settingsRes.status !== 'fulfilled') {
        throw settingsRes.reason;
      }
      settingsData = settingsRes.value || {};
      draft = createDraftFromSettings(settingsData.settings || {});
      if (pinStatusRes.status === 'fulfilled' && pinStatusRes.value) {
        ledgerPinConfigured = Boolean(pinStatusRes.value.pinConfigured);
      }
      loaded = true;
      renderContent();
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || '无法读取系统设置';
      renderContent();
    }
  }

  renderShell();
  fetchSettings();

  return () => {
    destroyed = true;
    window.removeEventListener('homenet:theme-change', onThemeChange);
  };
}

/* ============================================================================
 * Singleton Modal Controller
 * ============================================================================ */
let activeSettingsCleanup = null;
let settingsEscHandler = null;
let settingsCloseTimer = null;

function ensureSettingsHost() {
  let host = document.getElementById('settingsModalHost');
  if (!host) {
    host = document.createElement('div');
    host.id = 'settingsModalHost';
    document.body.appendChild(host);
  }
  return host;
}

export function closeSettingsModal(immediate = false) {
  if (settingsEscHandler) {
    window.removeEventListener('keydown', settingsEscHandler);
    settingsEscHandler = null;
  }
  if (settingsCloseTimer) {
    clearTimeout(settingsCloseTimer);
    settingsCloseTimer = null;
  }
  if (typeof activeSettingsCleanup === 'function') {
    try {
      activeSettingsCleanup();
    } catch {
      // ignore cleanup error
    }
    activeSettingsCleanup = null;
  }

  const host = document.getElementById('settingsModalHost');
  if (!host) return;
  const backdrop = host.querySelector('.codex-settings-backdrop');
  if (!backdrop || immediate) {
    host.innerHTML = '';
    return;
  }

  backdrop.classList.add('closing');
  settingsCloseTimer = setTimeout(() => {
    if (host.contains(backdrop)) host.innerHTML = '';
    settingsCloseTimer = null;
  }, 180);
}

export function openSettingsModal(ctx = {}, options = {}) {
  closeSettingsModal(true);
  const host = ensureSettingsHost();

  const backdrop = document.createElement('div');
  backdrop.className = 'codex-settings-backdrop';
  backdrop.id = 'codexSettingsBackdrop';
  host.appendChild(backdrop);

  const close = () => closeSettingsModal(false);

  activeSettingsCleanup = mountSettingsPanel(backdrop, ctx, {
    isModal: true,
    initialTab: options?.tab || 'general',
    onClose: close,
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  settingsEscHandler = (e) => {
    if (e.key !== 'Escape') return;
    // Let higher-layer overlays (audit detail drawer, confirm modal, Spotlight) close first
    const drawerOpen = Boolean(document.querySelector('#drawerHost .drawer-backdrop:not(.closing)'));
    const modalOpen = Boolean(document.querySelector('#modalHost .modal-backdrop:not(.closing)'));
    const cmdOpen = Boolean(document.querySelector('#cmdPaletteHost .cmd-backdrop'));
    if (drawerOpen || modalOpen || cmdOpen) return;
    e.preventDefault();
    close();
  };
  window.addEventListener('keydown', settingsEscHandler);

  return { close };
}

/* ============================================================================
 * Backward-Compatible Full-View Mount (if invoked directly via VIEW_LOADERS)
 * ============================================================================ */
export async function renderView(containerEl, ctx = {}) {
  return mountSettingsPanel(containerEl, ctx, {
    isModal: false,
    initialTab: 'general',
  });
}
