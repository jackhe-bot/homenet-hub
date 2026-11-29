/**
 * HomeNet Hub — IconHub Embed Bridge
 * Runs inside /iconhub-embed/ right before original ./app.js and ./manager.js.
 *  - Rewrites /api/* fetch calls to /iconhub-embed/api/* with credentials: 'same-origin'
 *  - Rewrites <a href="/api/..."> (e.g. /api/backup/export) to /iconhub-embed/api/...
 *  - Prevents .brand href="#" hash mutation and selects the "all" category cleanly
 *  - Syncs Apple Porcelain (light) / Apple Graphite (dark) theme from parent HomeNet Hub
 *  - Notifies parent shell on successful mutating API requests so sidebar badge stays fresh
 */
(function initIconHubEmbedBridge() {
  if (window.__homenetIconHubEmbedBridge) return;
  window.__homenetIconHubEmbedBridge = true;

  const EMBED_PREFIX = '/iconhub-embed';
  const API_PATH_RE = /^\/api(?:\/|\?|$)/;
  const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

  function normalizeTheme(raw) {
    return raw === 'dark' ? 'dark' : 'light';
  }

  function applyTheme(rawTheme) {
    const theme = normalizeTheme(rawTheme);
    document.documentElement.dataset.theme = theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B0E14' : '#F2F5FA');
    }
  }

  function readParentTheme() {
    try {
      if (window.parent && window.parent !== window) {
        const parentTheme = window.parent.document?.documentElement?.dataset?.theme;
        if (parentTheme === 'dark' || parentTheme === 'light') {
          return parentTheme;
        }
      }
    } catch {
      // Fall back to light theme when parent document cannot be inspected
    }
    return 'light';
  }

  function rewriteApiUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) {
      return { url: rawUrl, rewritten: false };
    }
    if (rawUrl.startsWith(EMBED_PREFIX + '/api')) {
      return { url: rawUrl, rewritten: false };
    }
    if (API_PATH_RE.test(rawUrl)) {
      return { url: EMBED_PREFIX + rawUrl, rewritten: true };
    }
    const origin = window.location.origin;
    if (rawUrl.startsWith(origin + '/api')) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.origin === origin && API_PATH_RE.test(parsed.pathname)) {
          return {
            url: `${origin}${EMBED_PREFIX}${parsed.pathname}${parsed.search}${parsed.hash}`,
            rewritten: true,
          };
        }
      } catch {
        // Ignore malformed URLs and pass through untouched
      }
    }
    return { url: rawUrl, rewritten: false };
  }

  function isEmbedApiUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return false;
    try {
      const parsed = new URL(rawUrl, window.location.href);
      return (
        parsed.origin === window.location.origin &&
        (parsed.pathname === `${EMBED_PREFIX}/api` || parsed.pathname.startsWith(`${EMBED_PREFIX}/api/`))
      );
    } catch {
      return false;
    }
  }

  function notifyParentLibraryUpdated() {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'iconhub-library-updated' }, window.location.origin);
      }
    } catch {
      // Ignore postMessage failure in standalone contexts
    }
  }

  // 1. Apply initial theme synchronously and subscribe to live theme updates
  applyTheme(readParentTheme());

  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (!event.data || event.data.type !== 'homenet-theme') return;
    applyTheme(event.data.theme);
  });

  // 2. Wrap window.fetch cleanly before original app.js & manager.js execute
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function bridgedFetch(input, init) {
    let nextInput = input;
    let targetUrl = '';
    let rewritten = false;

    if (typeof input === 'string') {
      const res = rewriteApiUrl(input);
      nextInput = res.url;
      targetUrl = res.url;
      rewritten = res.rewritten;
    } else if (typeof URL !== 'undefined' && input instanceof URL) {
      const res = rewriteApiUrl(input.href);
      nextInput = res.rewritten ? res.url : input;
      targetUrl = res.url;
      rewritten = res.rewritten;
    } else if (typeof Request !== 'undefined' && input instanceof Request) {
      const res = rewriteApiUrl(input.url);
      if (res.rewritten) {
        nextInput = new Request(res.url, input);
        targetUrl = res.url;
        rewritten = true;
      } else {
        targetUrl = input.url;
      }
    }

    const hitsEmbedApi = rewritten || isEmbedApiUrl(targetUrl);
    const nextInit = hitsEmbedApi
      ? Object.assign({}, init || {}, { credentials: 'same-origin' })
      : init;

    const method = String(
      (nextInit && nextInit.method) ||
        (typeof Request !== 'undefined' && nextInput instanceof Request ? nextInput.method : 'GET')
    ).toUpperCase();

    const fetchPromise = nativeFetch(nextInput, nextInit);

    if (hitsEmbedApi && MUTATING_METHODS.has(method)) {
      return fetchPromise.then((response) => {
        if (response && response.ok) {
          notifyParentLibraryUpdated();
        }
        return response;
      });
    }

    return fetchPromise;
  };

  // 3. Rewrite <a href="/api/..."> links (e.g. /api/backup/export) and handle .brand clicks
  function rewriteAnchorIfNeeded(anchor) {
    if (!anchor) return false;
    const rawHref = anchor.getAttribute('href') || '';
    const res = rewriteApiUrl(rawHref);
    if (res.rewritten) {
      anchor.setAttribute('href', res.url);
      return true;
    }
    return false;
  }

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
      if (!anchor) return;

      if (anchor.classList.contains('brand')) {
        event.preventDefault();
        const allCategoryBtn = document.querySelector('.nav-item[data-category="all"]');
        if (allCategoryBtn && typeof allCategoryBtn.click === 'function') {
          allCategoryBtn.click();
        }
        return;
      }

      rewriteAnchorIfNeeded(anchor);
    },
    true
  );

  // Also rewrite before context-menu / middle-click so "Save link as" targets /iconhub-embed/api/...
  for (const evtName of ['auxclick', 'contextmenu']) {
    document.addEventListener(
      evtName,
      (event) => {
        const target = event.target;
        const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
        if (anchor) rewriteAnchorIfNeeded(anchor);
      },
      true
    );
  }
})();
