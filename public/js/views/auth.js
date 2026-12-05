/**
 * HomeNet Hub — Authentication & Initial Admin Setup View
 * Pure CSS 3-layer Liquid Aurora background + Liquid Glass rounded card + Theme toggle.
 */

import { apiPost } from '../api.js';
import { esc, safeUrl, toast } from '../components.js';
import { extractNextParam, parseNextTarget } from '../hub-linkage.js';

const SUN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

function evaluatePasswordStrength(pwd) {
  const s = String(pwd || '');
  if (!s) return { score: 0, label: '请输入至少 8 位密码' };
  let score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) score++;
  if (/\d/.test(s) && /[^A-Za-z0-9]/.test(s)) score++;
  score = Math.min(4, Math.max(1, score));
  const labels = ['', '较弱 · 建议增加长度与字符种类', '中等 · 建议混合大小写与数字', '良好 · 满足生产级强度', '极强 · 高熵凭证'];
  return { score, label: labels[score] };
}

function readCurrentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function renderAuthView(rootEl, { state, onAuthenticated, toggleTheme }) {
  const setupRequired = Boolean(state.setupRequired);
  const oidc = state.oidc || { enabled: false, providerName: 'Authentik SSO', loginUrl: '/auth/oidc/login' };
  const params = new URLSearchParams(window.location.search);
  const urlError = params.get('auth_error') || params.get('error') || '';
  const isDark = readCurrentTheme() === 'dark';

  const nextRaw = !setupRequired ? extractNextParam() : '';
  const nextInfo = nextRaw ? parseNextTarget(nextRaw, { baseUrl: state.app?.baseUrl || '' }) : null;
  const nextDisplayHost = nextInfo?.host || '';

  const baseOidcHref = safeUrl(oidc.loginUrl || '/auth/oidc/login', { allowRelative: true }) || '/auth/oidc/login';
  const oidcLoginHref = nextRaw
    ? `${baseOidcHref}${baseOidcHref.includes('?') ? '&' : '?'}next=${encodeURIComponent(nextRaw)}`
    : baseOidcHref;

  const nextHintHtml = nextDisplayHost
    ? `
      <div class="auth-next-banner" id="authNextBanner" role="status">
        <span class="pulse-dot ok" aria-hidden="true"></span>
        <span>登录后将自动返回 <strong class="mono">${esc(nextDisplayHost)}</strong></span>
      </div>
    `
    : '';
  const ssoHtml = !setupRequired && oidc.enabled
    ? `
      <div class="auth-sso-wrap">
        <a class="btn-sso" href="${esc(oidcLoginHref)}" id="btnOidcLogin">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            <path d="M9 12l2 2 4-4"/>
          </svg>
          <span>使用 ${esc(oidc.providerName || 'Authentik SSO')} 一键登录</span>
        </a>
        <div class="auth-divider">或使用本地管理员账号</div>
      </div>
    `
    : '';

  rootEl.innerHTML = `
    <div class="auth-screen">
      <div class="login-aurora" aria-hidden="true">
        <div class="aurora-blob aurora-blob-1"></div>
        <div class="aurora-blob aurora-blob-2"></div>
        <div class="aurora-blob aurora-blob-3"></div>
      </div>

      <div class="auth-theme-corner">
        <button class="theme-toggle-btn" id="btnAuthThemeToggle" type="button" title="切换明暗外观" aria-label="切换主题">
          <span class="theme-toggle-icon" id="authThemeIcon">${isDark ? SUN_SVG : MOON_SVG}</span>
          <span class="theme-toggle-label" id="authThemeLabel">${isDark ? '浅色模式' : '深色模式'}</span>
        </button>
      </div>

      <section class="auth-panel" aria-label="${setupRequired ? '首次初始化管理员' : '管理员登录'}">
        <div class="auth-brand">
          <div class="auth-brand-icon" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M16 3.5L27 9.85V22.15L16 28.5L5 22.15V9.85L16 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
              <circle cx="16" cy="16" r="3" fill="currentColor"/>
            </svg>
          </div>
          <div>
            <div class="auth-brand-title">HOMENET HUB</div>
            <div class="auth-brand-sub">PERSONAL NETWORK CONTROL PLANE</div>
          </div>
        </div>

        <h1 class="auth-heading">${setupRequired ? '首次初始化管理员账号' : '欢迎回来'}</h1>
        <p class="auth-desc">
          ${setupRequired
            ? '检测到当前实例尚未初始化管理员凭证。创建后即可统一管理代理节点、私有组网与反代证书。'
            : '验证管理员身份，进入 HomeNet Hub 统一网络控制台。'}
        </p>

        ${nextHintHtml}

        ${ssoHtml}

        <form class="auth-form" id="authForm" autocomplete="on">
          <div class="auth-error ${urlError ? 'visible' : ''}" id="authError">${esc(urlError)}</div>

          <div class="field">
            <label for="authUsername">管理员用户名</label>
            <input
              id="authUsername"
              name="username"
              type="text"
              required
              minlength="2"
              maxlength="48"
              autocomplete="username"
              placeholder="例如 admin"
              value="${setupRequired ? 'admin' : ''}"
            />
          </div>

          <div class="field">
            <label for="authPassword">
              <span>${setupRequired ? '设置登录密码' : '登录密码'}</span>
              ${setupRequired ? '<span class="hint mono">至少 8 位</span>' : ''}
            </label>
            <input
              id="authPassword"
              name="password"
              type="password"
              required
              minlength="${setupRequired ? '8' : '1'}"
              autocomplete="${setupRequired ? 'new-password' : 'current-password'}"
              placeholder="${setupRequired ? '请输入至少 8 位高强度密码' : '请输入管理员密码'}"
            />
            ${setupRequired ? `
              <div class="pwd-strength" id="pwdStrengthBox">
                <div class="pwd-strength-bars">
                  <div class="pwd-strength-seg" data-seg="1"></div>
                  <div class="pwd-strength-seg" data-seg="2"></div>
                  <div class="pwd-strength-seg" data-seg="3"></div>
                  <div class="pwd-strength-seg" data-seg="4"></div>
                </div>
                <div class="pwd-strength-meta">
                  <span id="pwdStrengthLabel">请输入至少 8 位密码</span>
                  <span class="mono" id="pwdLenLabel">0 chars</span>
                </div>
              </div>
            ` : ''}
          </div>

          ${setupRequired ? `
            <div class="field">
              <label for="authPasswordConfirm">确认登录密码</label>
              <input
                id="authPasswordConfirm"
                name="confirmPassword"
                type="password"
                required
                minlength="8"
                autocomplete="new-password"
                placeholder="再次输入密码以确认"
              />
            </div>
          ` : ''}

          <button class="btn btn-primary btn-lg" type="submit" id="authSubmitBtn" style="width:100%;margin-top:4px;">
            ${setupRequired ? '创建管理员并进入控制台' : '登录控制台'}
          </button>
        </form>

        <div class="auth-footer">
          <span class="mono">v${esc(state.app?.version || '1.0.0')} · ${state.app?.demoMode ? 'DEMO MODE' : 'SECURE COOKIE'}</span>
          <span class="mono">${oidc.enabled ? 'OIDC READY' : 'LOCAL AUTH'}</span>
        </div>
      </section>
    </div>
  `;

  const syncAuthThemeBtn = () => {
    const dark = readCurrentTheme() === 'dark';
    const icon = document.getElementById('authThemeIcon');
    const lbl = document.getElementById('authThemeLabel');
    if (icon) icon.innerHTML = dark ? SUN_SVG : MOON_SVG;
    if (lbl) lbl.textContent = dark ? '浅色模式' : '深色模式';
  };

  document.getElementById('btnAuthThemeToggle')?.addEventListener('click', () => {
    if (typeof toggleTheme === 'function') {
      toggleTheme();
    } else {
      const next = readCurrentTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('homenet-theme', next); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent('homenet:theme-change', { detail: { theme: next } }));
    }
    syncAuthThemeBtn();
  });

  window.addEventListener('homenet:theme-change', syncAuthThemeBtn);

  const form = document.getElementById('authForm');
  const errBox = document.getElementById('authError');
  const submitBtn = document.getElementById('authSubmitBtn');
  const userInput = document.getElementById('authUsername');
  const pwdInput = document.getElementById('authPassword');
  const confirmInput = document.getElementById('authPasswordConfirm');

  if (setupRequired && pwdInput) {
    const updateStrength = () => {
      const { score, label } = evaluatePasswordStrength(pwdInput.value);
      rootEl.querySelectorAll('.pwd-strength-seg').forEach((seg, idx) => {
        seg.className = 'pwd-strength-seg';
        if (idx < score) seg.classList.add(`lvl-${score}`);
      });
      const lbl = document.getElementById('pwdStrengthLabel');
      const lenLbl = document.getElementById('pwdLenLabel');
      if (lbl) lbl.textContent = label;
      if (lenLbl) lenLbl.textContent = `${pwdInput.value.length} chars`;
    };
    pwdInput.addEventListener('input', updateStrength);
  }

  const showError = (msg) => {
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.classList.add('visible');
  };

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox?.classList.remove('visible');

    const username = (userInput?.value || '').trim();
    const password = pwdInput?.value || '';

    if (!username) {
      showError('请输入管理员用户名');
      return;
    }

    if (setupRequired) {
      if (password.length < 8) {
        showError('初始管理员密码长度不得少于 8 位');
        return;
      }
      if (password !== (confirmInput?.value || '')) {
        showError('两次输入的密码不一致，请检查后重试');
        return;
      }
    }

    submitBtn.disabled = true;
    const origText = submitBtn.textContent;
    submitBtn.textContent = setupRequired ? '正在初始化...' : '正在验证身份...';

    try {
      const endpoint = setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const payload = setupRequired
        ? { username, password }
        : { username, password, ...(nextRaw ? { next: nextRaw } : {}) };
      const res = await apiPost(endpoint, payload);
      const returnedNext = typeof res?.next === 'string' ? res.next.trim() : '';
      if (!setupRequired && returnedNext.startsWith('https://') && safeUrl(returnedNext)) {
        toast('登录成功，正在返回原服务…', 'ok');
        window.location.assign(returnedNext);
        return;
      }
      toast(setupRequired ? '管理员初始化完成，欢迎使用 HomeNet Hub' : '登录成功', 'ok');
      if (window.location.search.includes('error=') || window.location.search.includes('auth_error=')) {
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      }
      if (typeof onAuthenticated === 'function') {
        await onAuthenticated();
      }
    } catch (err) {
      showError(err?.message || '认证失败，请重试');
      submitBtn.disabled = false;
      submitBtn.textContent = origText;
    }
  });

  setTimeout(() => {
    if (setupRequired) pwdInput?.focus();
    else userInput?.focus();
  }, 60);

  return () => {
    window.removeEventListener('homenet:theme-change', syncAuthThemeBtn);
  };
}
