/**
 * HomeNet Hub — Lightweight Reactive Store
 */

import { apiGet } from './api.js';

const VIEW_ALIASES = {
  services: 'homepage',
  portal: 'home',
  icons: 'iconhub',
};

const VALID_VIEWS = new Set([
  'home',
  'homepage',
  'iconhub',
  'overview',
  'pve',
  'vps-sub',
  'mesh',
  'openlucky',
  'logs',
  'settings',
]);

export function normalizeViewName(raw) {
  const key = String(raw || '').replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  const mapped = VIEW_ALIASES[key] || key;
  return VALID_VIEWS.has(mapped) ? mapped : 'home';
}

function readInitialView() {
  const hash = (window.location.hash || '').trim();
  if (!hash) return 'home';
  return normalizeViewName(hash);
}

let state = {
  authLoaded: false,
  authenticated: false,
  setupRequired: false,
  user: null,
  oidc: { enabled: false, providerName: 'SSO', loginUrl: '/auth/oidc/login' },
  app: {
    name: 'HomeNet Hub',
    version: '1.0.0',
    baseUrl: '',
    openluckyPublicUrl: '',
    headplanePublicUrl: '',
    pvePublicUrl: '',
    demoMode: false,
  },
  currentView: readInitialView(),
  routeParams: null,
  overview: null,
  overviewLoading: false,
  pveSummary: null,
  portalSummary: null,
  iconhubSummary: null,
  sidebarCollapsed: localStorage.getItem('homenet.sidebarCollapsed') === '1',
};

const listeners = new Set();

function emit() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (err) {
      console.error('[store] listener error:', err);
    }
  }
}

export const store = {
  get() {
    return state;
  },

  set(partial) {
    state = { ...state, ...partial };
    emit();
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  consumeRouteParams() {
    const p = state.routeParams;
    if (p !== null) {
      state = { ...state, routeParams: null };
    }
    return p;
  },

  navigate(view, params = null) {
    const target = normalizeViewName(view);
    const nextHash = `#/${target}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    state = { ...state, currentView: target, routeParams: params || null };
    emit();
  },
};

export async function refreshAuth() {
  const data = await apiGet('/api/auth/status');
  store.set({
    authLoaded: true,
    authenticated: Boolean(data?.authenticated),
    setupRequired: Boolean(data?.setupRequired),
    user: data?.user || null,
    oidc: {
      enabled: Boolean(data?.oidc?.enabled),
      providerName: data?.oidc?.providerName || 'SSO',
      loginUrl: data?.oidc?.loginUrl || '/auth/oidc/login',
    },
    app: {
      name: data?.app?.name || 'HomeNet Hub',
      version: data?.app?.version || '1.0.0',
      baseUrl: data?.app?.baseUrl || '',
      openluckyPublicUrl: data?.app?.openluckyPublicUrl || '',
      headplanePublicUrl: data?.app?.headplanePublicUrl || '',
      pvePublicUrl: data?.app?.pvePublicUrl || '',
      demoMode: Boolean(data?.app?.demoMode),
    },
  });
  return data;
}

export async function refreshOverview() {
  store.set({ overviewLoading: true });
  try {
    const overview = await apiGet('/api/overview');
    const nextApp = { ...state.app };
    if (overview?.integrations?.openlucky?.publicUrl) {
      nextApp.openluckyPublicUrl = overview.integrations.openlucky.publicUrl;
    }
    if (overview?.integrations?.pve?.publicUrl) {
      nextApp.pvePublicUrl = overview.integrations.pve.publicUrl;
    }
    store.set({
      overview,
      overviewLoading: false,
      app: nextApp,
    });
    return overview;
  } catch (err) {
    store.set({ overviewLoading: false });
    throw err;
  }
}
