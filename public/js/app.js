/**
 * HomeNet Hub — Apple iOS / macOS Sequoia Floating Liquid Glass Shell, Router,
 * 2-Level Grouped Sidebar, Theme Manager, Spotlight & View Lifecycle
 */

import { installUnifiedSelects } from './unified-select.js';
import { apiPost } from './api.js';
import { store, normalizeViewName, refreshAuth, refreshOverview } from './state.js';
import {
  esc,
  toast,
  closeDrawer,
  closeModal,
  hideRichTooltip,
  skeletonCardsHtml,
} from './components.js';
import { renderAuthView } from './views/auth.js';

const THEME_STORAGE_KEY = 'homenet-theme';
const GROUP_COLLAPSE_KEY = 'homenet.navGroupCollapsed';

export function getTheme() {
  const cur = document.documentElement.dataset.theme;
  if (cur === 'dark' || cur === 'light') return cur;
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return saved === 'dark' ? 'dark' : 'light';
}

export function applyTheme(nextTheme) {
  const theme = nextTheme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage restriction
  }
  window.dispatchEvent(new CustomEvent('homenet:theme-change', { detail: { theme } }));
  return theme;
}

export function toggleTheme() {
  return applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
}

const SUN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const CHEVRON_SVG = `<svg class="nav-group-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;

const HOME_NAV_ITEM = {
  id: 'home',
  groupTitle: '主面板',
  label: '首页',
  desc: '常用服务快捷入口、PVE 虚拟机实时监控与全网健康摘要',
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
};

const NAV_GROUPS = [
  {
    id: 'portal-assets',
    title: '导航与图标',
    tone: 'teal',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><circle cx="17.5" cy="17.5" r="3.5"/></svg>`,
    items: [
      {
        id: 'homepage',
        label: 'Homepage 管理',
        desc: '卡片化管理门户分组、快捷服务入口、首页槽位与反代导入',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="13" y1="9" x2="17" y2="9"/><line x1="13" y1="13" x2="17" y2="13"/></svg>`,
      },
      {
        id: 'iconhub',
        label: 'IconHub 图标库',
        desc: '自托管图标资产库、上传与远程导入、/i/:slug 直链分发与绑定',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5l2.5-3 2 2.5 2.5-3.5 2 4H8.5z"/><circle cx="9.5" cy="9" r="1.2"/></svg>`,
      },
    ],
  },
  {
    id: 'net-compute',
    title: '网络与计算',
    tone: 'purple',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><circle cx="6" cy="7" r="1"/><circle cx="6" cy="17" r="1"/></svg>`,
    items: [
      {
        id: 'overview',
        label: '网络总览',
        desc: '全链路双平面拓扑、24h/7d 流量趋势、告警与审计时间线',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/></svg>`,
      },
      {
        id: 'pve',
        label: '虚拟机 PVE',
        desc: 'Proxmox VE 多主机管理、VM/LXC 电源、存储、备份、运维与原生控制台',
        icon: `<svg class="pve-brand-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m5 4 14 16M19 4 5 20M3 4l8 8-8 8M21 4l-8 8 8 8"/></svg>`,
      },
      {
        id: 'vps-sub',
        label: '订阅与规则',
        desc: 'VPS 节点探针、配额、Clash 订阅分发与 35 类分流规则工坊',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`,
      },
      {
        id: 'mesh',
        label: '组网 Mesh',
        desc: 'Headscale / Tailscale 设备拓扑、路由审批、Split DNS 与密钥',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10.8 7.2L6.2 15.8M13.2 7.2l4.6 8.6M7.5 18h9"/></svg>`,
      },
    ],
  },
  {
    id: 'gateway-sec',
    title: '网关与安全',
    tone: 'green',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>`,
    items: [
      {
        id: 'openlucky',
        label: '反代与证书',
        desc: 'OpenLucky 公网/内网配对规则、WAF 零中断联动、SSL 与快照',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M2 12h20"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`,
      },
      {
        id: 'logs',
        label: '异常与日志',
        desc: 'WAF 攻击永久存档、反代 4xx/5xx 异常、主机洞察与操作审计',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M7.5 12h2.2l1.3-2.6 2 5.2 1.3-2.6h2.2"/></svg>`,
      },
    ],
  },
  {
    id: 'system-cfg',
    title: '系统设置',
    tone: 'amber',
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    items: [
      {
        id: 'settings',
        label: '账号与集成',
        desc: '外观主题、管理员安全、OIDC、Webhook 与脱敏导出',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4z"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`,
      },
    ],
  },
];

const ALL_NAV_ITEMS = [
  HOME_NAV_ITEM,
  ...NAV_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, groupId: g.id, groupTitle: g.title }))),
];

const VIEW_LOADERS = {
  home: () => import('./views/home.js'),
  homepage: () => import('./views/homepage.js'),
  iconhub: () => import('./views/iconhub.js'),
  overview: () => import('./views/overview.js'),
  pve: () => import('./views/pve.js'),
  'vps-sub': () => import('./views/vps-sub.js'),
  mesh: () => import('./views/mesh.js'),
  openlucky: () => import('./views/openlucky.js'),
  logs: () => import('./views/logs.js'),
  settings: () => import('./views/settings.js'),
};

function readCollapsedGroups() {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_COLLAPSE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveCollapsedGroups(map) {
  try {
    localStorage.setItem(GROUP_COLLAPSE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

let collapsedGroups = readCollapsedGroups();
let shellMounted = false;
let currentCleanup = null;
let authCleanup = null;
let shellDocClickHandler = null;
let shellScrollHandler = null;
let renderedViewKey = null;
let renderSeq = 0;

function runCleanup(fn) {
  if (typeof fn === 'function') {
    try {
      fn();
    } catch (err) {
      console.error('[app] cleanup error:', err);
    }
  }
}

function syncThemeToggleButton() {
  const theme = getTheme();
  const iconEl = document.getElementById('topbarThemeIcon');
  const labelEl = document.getElementById('topbarThemeLabel');
  if (iconEl) iconEl.innerHTML = theme === 'dark' ? SUN_SVG : MOON_SVG;
  if (labelEl) labelEl.textContent = theme === 'dark' ? '浅色' : '深色';
}

/* ============================================================================
 * Spotlight Command Palette (Ctrl+K / Cmd+K)
 * ============================================================================ */
function closeCommandPalette() {
  const host = document.getElementById('cmdPaletteHost');
  if (host) host.innerHTML = '';
}

function openCommandPalette() {
  const state = store.get();
  if (!state.authenticated) return;
  const host = document.getElementById('cmdPaletteHost');
  if (!host) return;

  const isDark = getTheme() === 'dark';

  const actions = [
    ...ALL_NAV_ITEMS.map((item) => ({
      id: `nav:${item.id}`,
      title: `前往 ${item.label}`,
      sub: item.desc,
      tag: item.groupTitle || 'VIEW',
      run: () => store.navigate(item.id),
    })),
    {
      id: 'act:pve-hosts',
      title: '管理 PVE 主机连接与 API Token',
      sub: '添加、编辑或测试多台 Proxmox VE 宿主机节点',
      tag: 'PVE',
      run: () => {
        store.navigate('pve');
        setTimeout(() => window.dispatchEvent(new CustomEvent('homenet:pve-open-hosts')), 180);
      },
    },
    {
      id: 'act:theme',
      title: isDark ? '切换为浅色外观（Apple Porcelain）' : '切换为深色外观（Apple Graphite）',
      sub: '即时切换全局明暗主题并重绘图表与拓扑',
      tag: 'THEME',
      run: () => {
        const next = toggleTheme();
        toast(next === 'dark' ? '已切换至深色外观' : '已切换至浅色外观', 'info');
      },
    },
    {
      id: 'ext:pve',
      title: '打开 PVE 原生管理面板',
      sub: '/native/pve/',
      tag: 'NATIVE ↗',
      run: () => window.open('/native/pve/', '_blank', 'noopener,noreferrer'),
    },
    {
      id: 'ext:openlucky',
      title: '打开 OpenLucky 原生控制台',
      sub: '/native/openlucky/',
      tag: 'NATIVE ↗',
      run: () => window.open('/native/openlucky/', '_blank', 'noopener,noreferrer'),
    },
    {
      id: 'act:refresh',
      title: '刷新当前视图与遥测数据',
      sub: '重新拉取当前模块实时状态',
      tag: 'ACTION',
      run: () => {
        renderedViewKey = null;
        mountCurrentView(true);
      },
    },
    {
      id: 'act:logout',
      title: '退出登录',
      sub: '销毁当前管理会话并返回登录页',
      tag: 'AUTH',
      run: () => handleLogout(),
    },
  ];

  let selectedIdx = 0;
  let filtered = actions;

  host.innerHTML = `
    <div class="cmd-backdrop" id="cmdBackdrop">
      <div class="cmd-box" role="dialog" aria-modal="true" aria-label="Spotlight 快捷命令">
        <div class="cmd-input-row">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input id="cmdSearchInput" type="text" placeholder="搜索模块、服务、图标或操作…" aria-label="搜索模块、主题或快捷操作" autocomplete="off" />
          <span class="kbd">ESC</span>
        </div>
        <div class="cmd-list" id="cmdList"></div>
      </div>
    </div>
  `;

  const input = document.getElementById('cmdSearchInput');
  const listEl = document.getElementById('cmdList');
  const backdrop = document.getElementById('cmdBackdrop');

  function renderList() {
    if (!filtered.length) {
      listEl.innerHTML = `<div style="padding:22px;text-align:center;color:var(--text-muted);font-size:12.5px;">没有匹配的命令</div>`;
      return;
    }
    listEl.innerHTML = filtered
      .map(
        (item, idx) => `
      <button type="button" class="cmd-item ${idx === selectedIdx ? 'selected' : ''}" data-cmd-idx="${idx}">
        <div class="cmd-item-left">
          <div>
            <div class="cmd-item-title">${esc(item.title)}</div>
            <div class="cmd-item-sub">${esc(item.sub)}</div>
          </div>
        </div>
        <span class="kbd">${esc(item.tag)}</span>
      </button>
    `
      )
      .join('');

    listEl.querySelectorAll('[data-cmd-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-cmd-idx'));
        const item = filtered[idx];
        closeCommandPalette();
        item?.run();
      });
    });
  }

  input?.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? actions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.sub.toLowerCase().includes(q) ||
            a.tag.toLowerCase().includes(q)
        )
      : actions;
    selectedIdx = 0;
    renderList();
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCommandPalette();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % Math.max(1, filtered.length);
      renderList();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
      renderList();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = filtered[selectedIdx];
      closeCommandPalette();
      item?.run();
    }
  });

  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) closeCommandPalette();
  });

  renderList();
  input?.focus();
}

/* ============================================================================
 * Auth / Logout
 * ============================================================================ */
async function handleLogout() {
  try {
    await apiPost('/api/auth/logout');
  } catch {
    // ignore logout error
  }
  closeDrawer(true);
  closeModal(true);
  closeCommandPalette();
  hideRichTooltip();
  shellMounted = false;
  renderedViewKey = null;
  runCleanup(currentCleanup);
  currentCleanup = null;
  store.set({ authenticated: false, user: null, overview: null });
  installUnifiedSelects();
  bootstrap();
}

/* ============================================================================
 * Shell Rendering (Floating iOS Liquid Glass 2-Level Sidebar + Floating Topbar)
 * ============================================================================ */
function buildShellHtml(state) {
  const user = state.user || {};
  const username = user.username || 'admin';
  const activeItem = ALL_NAV_ITEMS.find((i) => i.id === state.currentView) || HOME_NAV_ITEM;
  const isDark = getTheme() === 'dark';

  return `
    <div class="app-shell ${state.sidebarCollapsed ? 'sidebar-collapsed' : ''}" id="appShell">
      <div class="sidebar-scrim" id="sidebarScrim"></div>

      <aside class="sidebar" aria-label="主导航">
        <div class="sidebar-head">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" fill="none">
                <path d="M16 3.5L27 9.85V22.15L16 28.5L5 22.15V9.85L16 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
                <circle cx="16" cy="16" r="3" fill="currentColor"/>
              </svg>
            </span>
            <div class="brand-title-col">
              <span class="brand-name">HOMENET HUB</span>
              <span class="brand-sub">CONTROL PLANE</span>
            </div>
          </div>
          <button class="sidebar-collapse-btn" id="btnToggleSidebar" type="button" title="折叠/展开侧边栏" aria-label="折叠侧边栏">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
        </div>

        <nav class="sidebar-nav" aria-label="功能分组导航">
          <!-- Standalone Top-Level Home (No Submenu) -->
          <button
            type="button"
            class="nav-home-solo ${state.currentView === 'home' ? 'active' : ''}"
            data-nav-view="home"
            title="首页"
          >
            <span class="nav-group-icon-box tone-blue">${HOME_NAV_ITEM.icon}</span>
            <span class="nav-label">首页</span>
            <span class="nav-badge" data-nav-badge="home" style="display:none;"></span>
          </button>

          <!-- 4 Collapsible Level-1 Domain Groups with Indented Level-2 Rail -->
          ${NAV_GROUPS.map((group) => {
            const hasActive = group.items.some((i) => i.id === state.currentView);
            const isCollapsed = Boolean(collapsedGroups[group.id]) && !hasActive;
            return `
              <div class="nav-group ${hasActive ? 'has-active' : ''} ${isCollapsed ? 'collapsed' : ''}" data-nav-group="${group.id}">
                <button type="button" class="nav-group-trigger" data-toggle-group="${group.id}" aria-expanded="${String(!isCollapsed)}">
                  <span class="nav-group-icon-box tone-${group.tone}">${group.icon}</span>
                  <span class="nav-group-title">${esc(group.title)}</span>
                  ${CHEVRON_SVG}
                </button>
                <div class="nav-sublist" style="max-height:${group.items.length * 42 + 12}px;">
                  ${group.items
                    .map(
                      (item) => `
                    <button
                      type="button"
                      class="nav-item ${item.id === state.currentView ? 'active' : ''}"
                      data-nav-view="${item.id}"
                      title="${esc(item.label)}"
                    >
                      ${item.icon}
                      <span class="nav-label">${esc(item.label)}</span>
                      <span class="nav-badge" data-nav-badge="${item.id}" style="display:none;"></span>
                    </button>
                  `
                    )
                    .join('')}
                </div>
              </div>
            `;
          }).join('')}
        </nav>

        <div class="sidebar-foot">
          <div class="sidebar-native-links">
            <a class="sidebar-native-link" href="/native/pve/" target="_blank" rel="noopener noreferrer" title="打开 PVE 原生控制台">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              <span class="native-link-text">原生 PVE</span>
            </a>
            <a class="sidebar-native-link" href="/native/openlucky/" target="_blank" rel="noopener noreferrer" title="打开 OpenLucky 原生控制台">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              <span class="native-link-text">OpenLucky</span>
            </a>
          </div>
        </div>
      </aside>

      <div class="workspace-col">
        <header class="topbar" id="appTopbar">
          <div class="topbar-left">
            <button class="mobile-menu-btn" id="btnMobileMenu" type="button" aria-label="打开导航菜单">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
            </button>
            <span class="topbar-group-pill" id="topbarGroupPill">${esc(activeItem.groupTitle || '主面板')}</span>
            <span class="topbar-page-title" id="topbarBreadcrumb">${esc(activeItem.label)}</span>
            <span class="topbar-page-sub" id="topbarPageSub">${esc(activeItem.desc || '')}</span>
            ${state.app?.demoMode ? `<span class="badge badge-indigo mono">DEMO</span>` : ''}
          </div>

          <div class="topbar-right">
            <button class="cmd-trigger" id="btnOpenCmdPalette" type="button" title="Spotlight 快捷搜索 (Ctrl+K)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <span class="cmd-trigger-label">搜索或跳转…</span>
              <span class="kbd">Ctrl K</span>
            </button>

            <button class="theme-toggle-btn" id="btnTopbarTheme" type="button" title="一键切换明暗外观" aria-label="切换明暗主题">
              <span class="theme-toggle-icon" id="topbarThemeIcon">${isDark ? SUN_SVG : MOON_SVG}</span>
              <span class="theme-toggle-label" id="topbarThemeLabel">${isDark ? '浅色' : '深色'}</span>
            </button>

            <div class="user-menu-wrap">
              <button class="user-chip" id="btnUserMenu" type="button" aria-haspopup="menu" aria-expanded="false">
                <span class="user-avatar">${esc(username.slice(0, 1).toUpperCase())}</span>
                <span class="mono" style="font-size:12px;">${esc(username)}</span>
              </button>
              <div class="user-dropdown" id="userDropdown" role="menu">
                <div class="user-dropdown-meta">
                  <div class="user-dropdown-name">${esc(username)}</div>
                  <div class="user-dropdown-sub">${esc(user.role || 'admin')} · ${esc(user.authMethod || 'local')}</div>
                </div>
                <button class="dropdown-item" type="button" id="menuGoSettings">系统设置与外观</button>
                <button class="dropdown-item" type="button" id="menuForceRefresh">刷新当前模块</button>
                <button class="dropdown-item danger" type="button" id="menuLogout">退出登录</button>
              </div>
            </div>
          </div>
        </header>

        <main class="view-host" id="viewHost"></main>
      </div>
    </div>
  `;
}

function updateShellChrome(state) {
  const shell = document.getElementById('appShell');
  if (!shell) return;

  shell.classList.toggle('sidebar-collapsed', Boolean(state.sidebarCollapsed));

  const activeItem = ALL_NAV_ITEMS.find((i) => i.id === state.currentView) || HOME_NAV_ITEM;
  const groupPill = document.getElementById('topbarGroupPill');
  const crumb = document.getElementById('topbarBreadcrumb');
  const sub = document.getElementById('topbarPageSub');
  if (groupPill) groupPill.textContent = activeItem.groupTitle || '主面板';
  if (crumb) crumb.textContent = activeItem.label;
  if (sub) sub.textContent = activeItem.desc || '';
  document.title = `${activeItem.label} · HomeNet Hub`;

  shell.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-nav-view') === state.currentView);
  });

  // Ensure active item's parent group is highlighted & expanded
  shell.querySelectorAll('[data-nav-group]').forEach((groupEl) => {
    const gid = groupEl.getAttribute('data-nav-group');
    const grp = NAV_GROUPS.find((g) => g.id === gid);
    const hasActive = Boolean(grp?.items.some((i) => i.id === state.currentView));
    groupEl.classList.toggle('has-active', hasActive);
    if (hasActive) {
      groupEl.classList.remove('collapsed');
      groupEl.querySelector('[data-toggle-group]')?.setAttribute('aria-expanded', 'true');
    }
  });

  const setBadge = (key, value) => {
    const b = shell.querySelector(`[data-nav-badge="${key}"]`);
    if (!b) return;
    if (value) {
      b.textContent = value;
      b.style.display = '';
    } else {
      b.style.display = 'none';
    }
  };

  if (state.portalSummary?.total !== undefined) {
    setBadge('homepage', String(state.portalSummary.total));
  }
  if (state.iconhubSummary?.total !== undefined) {
    setBadge('iconhub', String(state.iconhubSummary.total));
  }

  const ov = state.overview;
  if (ov) {
    const s = ov.summary || {};
    const pveLive = state.pveSummary;
    const pveRunning = pveLive
      ? Number(pveLive.vmsRunning || 0) + Number(pveLive.lxcRunning || 0)
      : s.pveRunning !== undefined
        ? Number(s.pveRunning)
        : s.pveVmsRunning !== undefined
          ? Number(s.pveVmsRunning) + Number(s.pveLxcRunning || 0)
          : null;
    const pveTotal = pveLive
      ? Number(pveLive.vmsTotal || 0) + Number(pveLive.lxcTotal || 0)
      : s.pveTotal !== undefined
        ? Number(s.pveTotal)
        : s.pveVmsTotal !== undefined
          ? Number(s.pveVmsTotal) + Number(s.pveLxcTotal || 0)
          : null;

    setBadge('vps-sub', s.vpsTotal !== undefined ? `${s.vpsOnline || 0}/${s.vpsTotal}` : '');
    setBadge('mesh', s.meshTotal !== undefined ? `${s.meshOnline || 0}/${s.meshTotal}` : '');
    setBadge('openlucky', s.proxyTotal !== undefined ? `${s.proxyTotal}` : '');
    setBadge('pve', pveRunning !== null && pveTotal !== null && pveTotal > 0 ? `${pveRunning}/${pveTotal}` : '');

    // Security & Anomaly Logs live hit-count badge + hover tip
    const logsBtn = shell.querySelector('[data-nav-view="logs"]');
    const logsBadge = shell.querySelector('[data-nav-badge="logs"]');
    if (logsBtn && logsBadge && s.anomalyHits24h !== undefined) {
      const totalHits = Number(s.anomalyHits24h || 0);
      const attackHits = Number(s.attackHits24h || 0);
      const proxyHits = Number(s.proxyErrors24h || 0);
      const infraAuthHits = Number(s.infraAuthErrors24h || 0);
      const permTotal = Number(s.permanentAttackTotal || 0);

      logsBadge.textContent = totalHits > 999 ? '999+' : String(totalHits);
      logsBadge.style.display = '';
      logsBadge.classList.remove('nav-badge-danger', 'nav-badge-warn', 'nav-badge-muted');
      if (attackHits > 0) logsBadge.classList.add('nav-badge-danger');
      else if (totalHits > 0) logsBadge.classList.add('nav-badge-warn');
      else logsBadge.classList.add('nav-badge-muted');

      logsBtn.dataset.navTipTitle = `近 24h 异常命中 ${totalHits} 次`;
      logsBtn.dataset.navTipDetail = `攻击拦截 ${attackHits} · 反代异常 ${proxyHits} · 节点/登录 ${infraAuthHits}`;
      logsBtn.dataset.navTipFoot =
        permTotal > 0 ? `已永久归档攻击事件 ${permTotal} 条 · 点击查看日志` : '点击查看异常与审计日志';
      logsBtn.dataset.navTipTone = attackHits > 0 ? 'danger' : totalHits > 0 ? 'warn' : 'muted';
    }
  } else if (state.pveSummary) {
    const pveRunning = Number(state.pveSummary.vmsRunning || 0) + Number(state.pveSummary.lxcRunning || 0);
    const pveTotal = Number(state.pveSummary.vmsTotal || 0) + Number(state.pveSummary.lxcTotal || 0);
    setBadge('pve', pveTotal > 0 ? `${pveRunning}/${pveTotal}` : '');
  }
}

function hideNavFloatTip() {
  const el = document.getElementById('navFloatTip');
  if (el) el.classList.remove('visible');
}

function showNavFloatTip(anchorEl) {
  const title = anchorEl?.dataset?.navTipTitle;
  if (!title) return;
  let tip = document.getElementById('navFloatTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'navFloatTip';
    tip.className = 'nav-float-tip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
  }
  const tone = anchorEl.dataset.navTipTone || 'muted';
  const dotCls = tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : '';
  tip.innerHTML = `
    <div class="nav-float-tip-head">
      <span class="pulse-dot ${dotCls}"></span>
      <span>${esc(title)}</span>
    </div>
    <div class="nav-float-tip-body">${esc(anchorEl.dataset.navTipDetail || '')}</div>
    <div class="nav-float-tip-foot">${esc(anchorEl.dataset.navTipFoot || '')}</div>
  `;
  const rect = anchorEl.getBoundingClientRect();
  const top = Math.max(12, Math.min(window.innerHeight - 96, rect.top + rect.height / 2 - 36));
  const left = Math.min(window.innerWidth - 292, rect.right + 12);
  tip.style.top = `${top}px`;
  tip.style.left = `${left}px`;
  tip.classList.add('visible');
}

function mountShell(state) {
  const rootEl = document.getElementById('appRoot');
  if (!rootEl) return;

  runCleanup(authCleanup);
  authCleanup = null;

  rootEl.innerHTML = buildShellHtml(state);
  shellMounted = true;

  const shell = document.getElementById('appShell');
  const scrim = document.getElementById('sidebarScrim');
  const dropdown = document.getElementById('userDropdown');
  const topbar = document.getElementById('appTopbar');

  const closeMobileNav = () => {
    shell?.classList.remove('mobile-nav-open');
    scrim?.classList.remove('open');
  };

  shell?.querySelectorAll('[data-toggle-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.getAttribute('data-toggle-group');
      const groupEl = shell.querySelector(`[data-nav-group="${gid}"]`);
      if (!groupEl) return;
      const nextCollapsed = !groupEl.classList.contains('collapsed');
      groupEl.classList.toggle('collapsed', nextCollapsed);
      btn.setAttribute('aria-expanded', String(!nextCollapsed));
      collapsedGroups[gid] = nextCollapsed;
      saveCollapsedGroups(collapsedGroups);
    });
  });

  shell?.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-nav-view');
      hideNavFloatTip();
      hideRichTooltip();
      closeMobileNav();
      store.navigate(target);
    });
    if (btn.getAttribute('data-nav-view') === 'logs') {
      btn.addEventListener('mouseenter', () => showNavFloatTip(btn));
      btn.addEventListener('mouseleave', hideNavFloatTip);
      btn.addEventListener('focus', () => showNavFloatTip(btn));
      btn.addEventListener('blur', hideNavFloatTip);
    }
  });

  document.getElementById('btnToggleSidebar')?.addEventListener('click', () => {
    const next = !store.get().sidebarCollapsed;
    localStorage.setItem('homenet.sidebarCollapsed', next ? '1' : '0');
    store.set({ sidebarCollapsed: next });
  });

  document.getElementById('btnMobileMenu')?.addEventListener('click', () => {
    const open = !shell.classList.contains('mobile-nav-open');
    shell.classList.toggle('mobile-nav-open', open);
    scrim.classList.toggle('open', open);
  });

  scrim?.addEventListener('click', closeMobileNav);

  document.getElementById('btnOpenCmdPalette')?.addEventListener('click', openCommandPalette);

  document.getElementById('btnTopbarTheme')?.addEventListener('click', () => {
    const next = toggleTheme();
    toast(next === 'dark' ? '已切换至 Apple Graphite 深色模式' : '已切换至 Apple Porcelain 浅色模式', 'info');
  });

  const userBtn = document.getElementById('btnUserMenu');
  userBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = dropdown.classList.toggle('open');
    userBtn.setAttribute('aria-expanded', String(isOpen));
  });

  if (shellDocClickHandler) {
    document.removeEventListener('click', shellDocClickHandler);
  }
  shellDocClickHandler = () => {
    dropdown?.classList.remove('open');
    userBtn?.setAttribute('aria-expanded', 'false');
  };
  document.addEventListener('click', shellDocClickHandler);

  if (shellScrollHandler) {
    window.removeEventListener('scroll', shellScrollHandler);
  }
  shellScrollHandler = () => {
    topbar?.classList.toggle('scrolled', window.scrollY > 10);
  };
  window.addEventListener('scroll', shellScrollHandler, { passive: true });
  shellScrollHandler();

  document.getElementById('menuGoSettings')?.addEventListener('click', () => {
    dropdown?.classList.remove('open');
    store.navigate('settings');
  });

  document.getElementById('menuForceRefresh')?.addEventListener('click', () => {
    dropdown?.classList.remove('open');
    renderedViewKey = null;
    mountCurrentView(true);
  });

  document.getElementById('menuLogout')?.addEventListener('click', () => {
    dropdown?.classList.remove('open');
    handleLogout();
  });

  syncThemeToggleButton();
  updateShellChrome(state);
}

async function mountCurrentView(force = false) {
  const state = store.get();
  if (!state.authenticated || !shellMounted) return;

  const viewKey = VIEW_LOADERS[state.currentView] ? state.currentView : 'home';
  if (!force && renderedViewKey === viewKey) return;

  const viewHost = document.getElementById('viewHost');
  if (!viewHost) return;

  const seq = ++renderSeq;
  renderedViewKey = viewKey;
  closeDrawer(true);
  closeModal(true);
  hideRichTooltip();

  runCleanup(currentCleanup);
  currentCleanup = null;

  viewHost.innerHTML = skeletonCardsHtml(4, 'kpi');

  try {
    const mod = await VIEW_LOADERS[viewKey]();
    if (seq !== renderSeq) return;

    if (typeof mod.renderView !== 'function') {
      throw new Error(`视图模块 ${viewKey}.js 未导出 renderView`);
    }

    const ctx = {
      store,
      navigate: (v, params) => store.navigate(v, params),
      consumeRouteParams: () => store.consumeRouteParams(),
      refreshAuth,
      refreshOverview,
      openCommandPalette,
      getTheme,
      applyTheme,
      toggleTheme,
    };

    const cleanup = await mod.renderView(viewHost, ctx);
    if (seq !== renderSeq) {
      runCleanup(cleanup);
      return;
    }
    currentCleanup = typeof cleanup === 'function' ? cleanup : null;
  } catch (err) {
    if (seq !== renderSeq) return;
    console.error(`[app] failed to render view "${viewKey}":`, err);
    viewHost.innerHTML = `
      <div class="bento-card">
        <div class="empty-state">
          <div class="empty-state-title">视图加载异常 (${esc(viewKey)})</div>
          <div class="empty-state-desc">${esc(err?.message || '模块加载失败，请刷新重试')}</div>
          <button class="btn btn-primary" type="button" id="btnRetryViewMount" style="margin-top:10px;">重新加载</button>
        </div>
      </div>
    `;
    viewHost.querySelector('#btnRetryViewMount')?.addEventListener('click', () => mountCurrentView(true));
  }
}

/* ============================================================================
 * Bootstrap & Global Event Bindings
 * ============================================================================ */
async function bootstrap() {
  const rootEl = document.getElementById('appRoot');
  try {
    await refreshAuth();
  } catch (err) {
    if (rootEl) {
      rootEl.innerHTML = `
        <div class="boot-screen">
          <div style="font-size:16px;font-weight:700;color:var(--text-primary);">无法连接到 HomeNet Hub 后端服务</div>
          <div class="muted" style="font-size:13px;">${esc(err?.message || '请检查服务是否已启动')}</div>
          <button class="btn btn-primary" type="button" id="btnBootRetry" style="margin-top:8px;">重试连接</button>
        </div>
      `;
      document.getElementById('btnBootRetry')?.addEventListener('click', bootstrap);
    }
    return;
  }

  const state = store.get();
  if (!state.authenticated || state.setupRequired) {
    shellMounted = false;
    renderedViewKey = null;
    runCleanup(currentCleanup);
    currentCleanup = null;
    runCleanup(authCleanup);
    authCleanup = renderAuthView(rootEl, {
      state,
      getTheme,
      toggleTheme,
      onAuthenticated: async () => {
        installUnifiedSelects();
        bootstrap();
      },
    });
    return;
  }

  mountShell(state);
  await mountCurrentView(true);

  if (state.currentView !== 'overview' && state.currentView !== 'home') {
    refreshOverview().catch(() => {});
  }
}

window.addEventListener('homenet:theme-change', syncThemeToggleButton);

store.subscribe((nextState) => {
  if (nextState.authenticated && shellMounted) {
    updateShellChrome(nextState);
    if (renderedViewKey !== nextState.currentView) {
      mountCurrentView(false);
    }
  }
});

window.addEventListener('hashchange', () => {
  const target = normalizeViewName(window.location.hash || '');
  if (VIEW_LOADERS[target] && store.get().currentView !== target) {
    store.set({ currentView: target });
  }
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const host = document.getElementById('cmdPaletteHost');
    if (host && host.innerHTML.trim()) closeCommandPalette();
    else openCommandPalette();
  }
});

let unauthHandling = false;
window.addEventListener('homenet:unauthorized', (e) => {
  const reqPath = e?.detail?.path || '';
  if (reqPath.startsWith('/api/auth/login') || reqPath.startsWith('/api/auth/setup')) return;
  if (!store.get().authenticated || unauthHandling) return;
  unauthHandling = true;
  toast('登录会话已失效，请重新验证身份', 'warn');
  closeDrawer(true);
  closeModal(true);
  closeCommandPalette();
  hideRichTooltip();
  shellMounted = false;
  renderedViewKey = null;
  runCleanup(currentCleanup);
  currentCleanup = null;
  store.set({ authenticated: false, user: null });
  bootstrap().finally(() => {
    unauthHandling = false;
  });
});

installUnifiedSelects();
bootstrap();
