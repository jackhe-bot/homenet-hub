/**
 * HomeNet Hub — System Settings, Appearance Theme, Integrations, Security, OIDC, Webhook & Audit Logs
 * Apple HIG × Google Material 3 Expressive Bento Grouped Layout.
 */

import { apiGet, apiPatch, apiPut } from '../api.js';
import {
  esc,
  fmtDate,
  fmtRelative,
  badgeHtml,
  copyText,
  emptyStateHtml,
  skeletonHtml,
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

export async function renderView(containerEl, ctx) {
  let destroyed = false;
  let auditModule = '';
  containerEl.innerHTML = skeletonCardsHtml(4, 'kpi');

  const syncThemeCards = () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    containerEl.querySelectorAll('[data-theme-choice]').forEach((card) => {
      card.classList.toggle('active', card.getAttribute('data-theme-choice') === cur);
    });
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
    const authState = ctx.store.get();
    const oidc = authState.oidc || {};
    const origin = window.location.origin;
    const currentTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

    const webhookCurl = `curl -sS -X POST "${origin}/api/webhook/usage" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Secret: <YOUR_WEBHOOK_SECRET>" \\\n  -d '{\n    "email": "user@example.com",\n    "uploadBytes": 104857600,\n    "downloadBytes": 524288000\n  }'`;

    const oidcEnvExample = `OIDC_PROVIDER_NAME=Authentik SSO\nOIDC_ISSUER=https://sso.example.com/application/o/homenet-hub\nOIDC_CLIENT_ID=homenet-hub\nOIDC_CLIENT_SECRET=<YOUR_CLIENT_SECRET>\nOIDC_REDIRECT_URI=${origin}/auth/oidc/callback\nOIDC_ALLOWED_USERS=admin,admin@example.com`;

    const headscaleInt = integrations.headscale || {};
    const openluckyInt = integrations.openlucky || {};

    containerEl.innerHTML = `
      <!-- 1. Integration Health & Runtime Telemetry Bento Cards -->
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
            <div class="kpi-value" style="font-size:19px;margin-top:4px;">${esc((headscaleInt.mode || 'demo').toUpperCase())}</div>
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
            <div class="kpi-value" style="font-size:19px;margin-top:4px;">${esc((openluckyInt.mode || 'demo').toUpperCase())}</div>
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
            <div class="kpi-value" style="font-size:19px;margin-top:4px;">${esc(oidc.enabled ? (oidc.providerName || 'SSO') : '本地密码')}</div>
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
            <div class="kpi-value" style="font-size:19px;margin-top:4px;">${esc(formatUptime(system.uptimeSec))}</div>
          </div>
          <div class="bento-kpi-foot">
            <span class="mono muted">${esc(system.nodeVersion || 'Node.js')}</span>
          </div>
        </div>
      </section>

      <!-- 2. Appearance & Theme Preference Bento Card -->
      <section class="bento-card reveal-item">
        <div class="section-head">
          <div class="section-head-left">
            <div class="section-title">外观与主题偏好</div>
            <div class="section-sub">在 Apple Porcelain 浅色陶瓷画布与 Apple Graphite 深色石墨之间即时切换，自动同步图表、拓扑与分享页。</div>
          </div>
        </div>
        <div class="theme-card-grid">
          <button type="button" class="theme-preview-card ${currentTheme === 'light' ? 'active' : ''}" data-theme-choice="light">
            <div class="theme-swatch-frame swatch-light">
              <div style="display:flex;gap:6px;align-items:center;">
                <span style="width:10px;height:10px;border-radius:50%;background:#007AFF;"></span>
                <span style="width:42%;height:7px;border-radius:4px;background:#0F172A;opacity:0.18;"></span>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                <div style="height:24px;border-radius:7px;background:#FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.08);"></div>
                <div style="height:24px;border-radius:7px;background:#FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.08);"></div>
              </div>
            </div>
            <div>
              <div style="font-weight:700;font-size:13.5px;color:var(--text-primary);">Apple Porcelain · 浅色默认</div>
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">通透柔白画布、毛玻璃侧栏与粉彩状态语义</div>
            </div>
          </button>

          <button type="button" class="theme-preview-card ${currentTheme === 'dark' ? 'active' : ''}" data-theme-choice="dark">
            <div class="theme-swatch-frame swatch-dark">
              <div style="display:flex;gap:6px;align-items:center;">
                <span style="width:10px;height:10px;border-radius:50%;background:#0A84FF;"></span>
                <span style="width:42%;height:7px;border-radius:4px;background:#F5F7FA;opacity:0.25;"></span>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                <div style="height:24px;border-radius:7px;background:#181A20;border:1px solid rgba(255,255,255,0.09);"></div>
                <div style="height:24px;border-radius:7px;background:#21242D;border:1px solid rgba(255,255,255,0.09);"></div>
              </div>
            </div>
            <div>
              <div style="font-weight:700;font-size:13.5px;color:var(--text-primary);">Apple Graphite · 深色石墨</div>
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">夜间低眩光石墨表面与高对比镜面微边</div>
            </div>
          </button>
        </div>
      </section>

      <!-- 3. Global Subscription & Circuit-Breaker Policy Bento Card -->
      <section class="bento-card reveal-item">
        <div class="section-head">
          <div class="section-head-left">
            <div class="section-title">全局订阅、熔断与外部入口策略</div>
            <div class="section-sub">控制 Clash 订阅下发响应头、自动熔断策略、节点探针周期及外部面板地址。</div>
          </div>
          <div class="section-actions">
            <button class="btn btn-tonal btn-sm" id="btnExportConfig" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              导出脱敏配置 JSON
            </button>
          </div>
        </div>

        <form id="settingsForm" class="form-grid" style="max-width:980px;">
          <div class="field">
            <label for="cfgBaseUrl">订阅对外基准地址 (Base URL) <span class="hint">留空则跟随当前访问域名</span></label>
            <input id="cfgBaseUrl" name="baseUrl" type="url" placeholder="https://hub.example.com" value="${esc(settings.baseUrl || '')}" />
          </div>

          <div class="field">
            <label for="cfgProfileInterval">客户端刷新间隔 (小时)</label>
            <input id="cfgProfileInterval" name="profileUpdateInterval" type="number" min="1" max="168" value="${esc(settings.profileUpdateInterval ?? 12)}" />
          </div>

          <div class="field">
            <label for="cfgBlockedBehavior">超额 / 停用订阅下发策略</label>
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
            <label for="cfgDeviceWindowHours">设备活跃判定窗口 (小时) <span class="hint">默认 24 小时，填 0 为持久绑定直到手动踢出</span></label>
            <input id="cfgDeviceWindowHours" name="deviceWindowHours" type="number" min="0" max="720" step="1" value="${esc(settings.deviceWindowHours ?? 24)}" />
          </div>

          <div class="field">
            <label for="cfgLogRetentionDays">普通异常日志保留天数 (天) <span class="hint">范围 1~30 天，默认 7 天；攻击与暴破事件永久保留</span></label>
            <input id="cfgLogRetentionDays" name="logRetentionDays" type="number" min="1" max="30" step="1" value="${esc(settings.logRetentionDays ?? 7)}" />
          </div>

          <div class="field">
            <label for="cfgOpenluckyUrl">OpenLucky 控制台公开地址 <span class="hint">用于模块内快捷跳转</span></label>
            <input id="cfgOpenluckyUrl" name="openluckyPublicUrl" type="url" placeholder="https://lucky.example.com" value="${esc(settings.openluckyPublicUrl || '')}" />
          </div>

          <div class="field">
            <label for="cfgHeadplaneUrl">Headplane 控制台公开地址 <span class="hint">可选，用于组网快捷跳转</span></label>
            <input id="cfgHeadplaneUrl" name="headplanePublicUrl" type="url" placeholder="https://headplane.example.com" value="${esc(settings.headplanePublicUrl || '')}" />
          </div>

          <div class="field-inline">
            <div>
              <div style="font-size:13px;font-weight:600;">启用超额自动熔断保护</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">Webhook 或记账超出订阅配额时自动切换为 exhausted</div>
            </div>
            <label class="switch">
              <input id="cfgAutoBreak" type="checkbox" ${settings.autoCircuitBreak !== false ? 'checked' : ''}/>
              <span class="switch-thumb"></span>
            </label>
          </div>

          <div class="field-inline">
            <div>
              <div style="font-size:13px;font-weight:600;">下发 Subscription-Userinfo 响应头</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">使 Clash Verge / Shadowrocket 直观展示剩余流量与到期日</div>
            </div>
            <label class="switch">
              <input id="cfgSendUserInfo" type="checkbox" ${settings.sendUserInfoHeader !== false ? 'checked' : ''}/>
              <span class="switch-thumb"></span>
            </label>
          </div>

          <div class="field-full" style="display:flex;justify-content:flex-end;gap:10px;padding-top:4px;">
            <button class="btn btn-primary" type="submit" id="btnSaveSettings">保存全局策略</button>
          </div>
        </form>
      </section>

      <!-- 4. Split Bento Cards: Admin Password & OIDC SSO Guide -->
      <section class="split-grid">
        <div class="split-pane reveal-item">
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">账户安全与修改密码</div>
              <div class="section-sub">更新管理员密码后将自动吊销其他设备的历史登录会话。</div>
            </div>
          </div>

          <form id="pwdForm" style="display:flex;flex-direction:column;gap:14px;max-width:440px;">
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
            <div>
              <button class="btn btn-primary" type="submit" id="btnChangePwd">更新登录密码</button>
            </div>
          </form>
        </div>

        <div class="split-pane reveal-item">
          <div class="section-head">
            <div class="section-head-left">
              <div class="section-title">OIDC 一键登录（SSO）指南</div>
              <div class="section-sub">兼容 Authentik / Authelia / Pocket ID，配置环境变量后自动激活登录页 SSO 按钮。</div>
            </div>
            ${badgeHtml(oidc.enabled ? `已激活 · ${oidc.providerName || 'SSO'}` : '待配置', oidc.enabled ? 'ok' : 'neutral')}
          </div>

          <div class="code-block-header">
            <span>OIDC 环境变量模板 (.env)</span>
            <button class="btn btn-sm btn-ghost" type="button" id="btnCopyOidc">复制模板</button>
          </div>
          <pre class="code-block">${esc(oidcEnvExample)}</pre>
        </div>
      </section>

      <!-- 5. Webhook Usage Reporting Bento Card -->
      <section class="bento-card reveal-item">
        <div class="section-head">
          <div class="section-head-left">
            <div class="section-title">Webhook 增量流量上报接口</div>
            <div class="section-sub">在 VPS 代理节点定时采集脚本中调用此接口，实时累加订阅流量并触发自动熔断。</div>
          </div>
          <button class="btn btn-tonal btn-sm" id="btnCopyWebhook" type="button">复制 cURL 模板</button>
        </div>
        <div class="code-block-header">
          <span>POST ${esc(origin)}/api/webhook/usage</span>
          <span class="mono">Header: X-Webhook-Secret</span>
        </div>
        <pre class="code-block">${esc(webhookCurl)}</pre>
      </section>

      <!-- 6. Full Audit Logs Bento Card -->
      <section class="band-flush reveal-item">
        <div class="toolbar">
          <div class="toolbar-group">
            <div class="section-title" style="margin-right:8px;">全站操作审计日志</div>
            <div class="filter-pills" id="auditModulePills">
              ${[
                ['', '全部'],
                ['auth', '认证'],
                ['vps', 'VPS'],
                ['sub', '订阅'],
                ['mesh', 'Mesh'],
                ['openlucky', 'OpenLucky'],
                ['settings', '设置'],
              ].map(([k, label]) => `
                <button type="button" class="pill ${auditModule === k ? 'active' : ''}" data-audit-mod="${k}">${label}</button>
              `).join('')}
            </div>
          </div>
          <button class="btn btn-tonal btn-sm" id="btnReloadAudits" type="button">刷新日志</button>
        </div>
        <div id="auditTableHost"></div>
      </section>
    `;

    // Bind Theme Cards
    containerEl.querySelectorAll('[data-theme-choice]').forEach((card) => {
      card.addEventListener('click', () => {
        const target = card.getAttribute('data-theme-choice');
        if (typeof ctx.applyTheme === 'function') {
          ctx.applyTheme(target);
        } else {
          document.documentElement.dataset.theme = target;
          try { localStorage.setItem('homenet-theme', target); } catch { /* ignore */ }
          window.dispatchEvent(new CustomEvent('homenet:theme-change', { detail: { theme: target } }));
        }
        syncThemeCards();
        toast(target === 'dark' ? '已切换至 Apple Graphite 深色外观' : '已切换至 Apple Porcelain 浅色外观', 'ok');
      });
    });

    // Bind Settings Save
    containerEl.querySelector('#settingsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = containerEl.querySelector('#btnSaveSettings');
      btn.disabled = true;
      try {
        const rawDeviceWindow = containerEl.querySelector('#cfgDeviceWindowHours')?.value;
        const parsedDeviceWindow = rawDeviceWindow === '' || rawDeviceWindow === undefined ? 24 : Number(rawDeviceWindow);
        const deviceWindowHours =
          Number.isFinite(parsedDeviceWindow) && parsedDeviceWindow >= 0 ? Math.floor(parsedDeviceWindow) : 24;

        const rawLogRetention = containerEl.querySelector('#cfgLogRetentionDays')?.value;
        const parsedLogRetention = rawLogRetention === '' || rawLogRetention === undefined ? 7 : Number(rawLogRetention);
        const logRetentionDays =
          Number.isFinite(parsedLogRetention) ? Math.min(30, Math.max(1, Math.round(parsedLogRetention))) : 7;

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
        await ctx.refreshAuth();
        toast('全局策略已保存并生效', 'ok');
      } catch (err) {
        toast(err?.message || '保存设置失败', 'danger');
      } finally {
        btn.disabled = false;
      }
    });

    // Bind Password Change
    containerEl.querySelector('#pwdForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = containerEl.querySelector('#curPwd').value;
      const newPassword = containerEl.querySelector('#newPwd').value;
      const confirmNew = containerEl.querySelector('#confirmNewPwd').value;
      if (newPassword.length < 8) {
        toast('新密码长度至少为 8 位', 'warn');
        return;
      }
      if (newPassword !== confirmNew) {
        toast('两次输入的新密码不一致', 'warn');
        return;
      }
      const btn = containerEl.querySelector('#btnChangePwd');
      btn.disabled = true;
      try {
        await apiPut('/api/auth/password', { currentPassword, newPassword });
        containerEl.querySelector('#pwdForm').reset();
        toast('管理员密码已更新，其他历史会话已自动注销', 'ok');
      } catch (err) {
        toast(err?.message || '修改密码失败', 'danger');
      } finally {
        btn.disabled = false;
      }
    });

    // Bind Copy & Export
    containerEl.querySelector('#btnCopyOidc')?.addEventListener('click', () => copyText(oidcEnvExample, '已复制 OIDC 环境变量模板'));
    containerEl.querySelector('#btnCopyWebhook')?.addEventListener('click', () => copyText(webhookCurl, '已复制 Webhook 上报命令'));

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

    // Audit table loader
    async function loadAudits(initialLogs) {
      const host = containerEl.querySelector('#auditTableHost');
      if (!host) return;
      let logs = initialLogs;
      if (!logs) {
        host.innerHTML = `<div style="padding:18px 20px;">${skeletonHtml(4)}</div>`;
        try {
          const res = await apiGet(`/api/audit-logs?limit=60${auditModule ? `&module=${encodeURIComponent(auditModule)}` : ''}`);
          logs = res?.logs || [];
        } catch (err) {
          host.innerHTML = emptyStateHtml({ title: '审计日志读取失败', desc: err?.message });
          return;
        }
      }
      if (!logs.length) {
        host.innerHTML = emptyStateHtml({ title: '暂无匹配的审计日志', desc: '切换筛选条件或执行管理操作后将自动记录。' });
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
              ${logs.map((row) => `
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
    }

    containerEl.querySelectorAll('#auditModulePills .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        auditModule = pill.getAttribute('data-audit-mod') || '';
        containerEl.querySelectorAll('#auditModulePills .pill').forEach((p) => p.classList.toggle('active', p === pill));
        loadAudits(null);
      });
    });

    containerEl.querySelector('#btnReloadAudits')?.addEventListener('click', () => loadAudits(null));

    await loadAudits(Array.isArray(data?.audits) ? data.audits : null);
    staggerReveal(containerEl);
  }

  await loadAll();

  return () => {
    destroyed = true;
    window.removeEventListener('homenet:theme-change', syncThemeCards);
  };
}
