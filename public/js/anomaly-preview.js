import { apiGet } from './api.js';
import { esc, fmtDate } from './components.js';

// A body-mounted preview avoids clipping inside a horizontally scrolling table.
export function bindAnomalyPreviews(root) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const cache = new Map();
  let popup, anchor, openTimer, closeTimer, requestId = 0;
  const id = `ol-anomaly-preview-${Math.random().toString(36).slice(2)}`;
  function position() {
    if (!popup || !anchor?.isConnected) { hide(); return; }
    const rect = anchor.getBoundingClientRect();
    const height = popup.getBoundingClientRect().height;
    popup.style.left = `${Math.max(12, Math.min(rect.right - popup.offsetWidth, innerWidth - popup.offsetWidth - 12))}px`;
    popup.style.top = `${Math.max(12, rect.bottom + 8 + height <= innerHeight - 12 ? rect.bottom + 8 : rect.top - height - 8)}px`;
  }
  function hide() {
    clearTimeout(openTimer); clearTimeout(closeTimer); requestId++;
    anchor?.removeAttribute('aria-describedby');
    popup?.remove(); popup = null; anchor = null;
  }
  function scheduleClose() { clearTimeout(closeTimer); closeTimer = setTimeout(hide, 160); }
  function draw(domain, content) {
    if (!popup) return;
    popup.innerHTML = `<div class="ol-anomaly-preview-head"><strong class="mono">${esc(domain)}</strong><span>近 24 小时</span></div>${content}<button type="button" class="ol-anomaly-preview-more">查看该域名全部异常 →</button>`;
    popup.querySelector('button').onclick = () => { sessionStorage.setItem('homenet.logHost', domain); location.hash = '/logs'; hide(); };
    position();
  }
  function eventsHtml(data, domain) {
    // Match the backend's exact host filter; never show another site's events.
    const items = (Array.isArray(data?.items) ? data.items : []).filter(e => String(e.host).toLowerCase() === domain.toLowerCase()).slice(0, 5);
    if (!items.length) return '<div class="ol-anomaly-preview-empty">近 24 小时无异常</div>';
    return `<div class="ol-anomaly-preview-items">${items.map(event => `<article>
      <div class="ol-anomaly-preview-meta"><time>${esc(fmtDate(event.createdAt))}</time><span class="badge badge-${event.category === 'attack' ? 'danger' : 'neutral'}">${esc(event.statusCode ? `HTTP ${event.statusCode}` : event.category === 'attack' ? '已记录攻击' : '异常记录')}</span></div>
      <strong>${esc(event.title || '服务异常')}</strong>
      ${event.detail ? `<p>${esc(event.detail)}</p>` : ''}
      <div class="ol-anomaly-preview-source"><span>来源 ${esc(event.clientIp || '未知')}</span><span>${esc(event.source || '')}</span></div>
      ${event.path ? `<div class="mono ol-anomaly-preview-path">${esc(event.method || '')} ${esc(event.path)}</div>` : ''}
    </article>`).join('')}</div>`;
  }
  async function show(button) {
    hide(); anchor = button;
    const domain = button.dataset.anomalyHost;
    const current = ++requestId;
    popup = document.createElement('div'); popup.id = id; popup.className = 'ol-anomaly-preview';
    popup.setAttribute('role', 'dialog'); popup.setAttribute('aria-label', `${domain} 近24小时异常`);
    anchor.setAttribute('aria-describedby', id);
    popup.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    popup.addEventListener('pointerleave', scheduleClose);
    popup.addEventListener('focusout', e => { if (!popup?.contains(e.relatedTarget) && e.relatedTarget !== anchor) scheduleClose(); });
    document.body.append(popup);
    draw(domain, '<div class="ol-anomaly-preview-empty" role="status">正在读取该域名异常…</div>');
    try {
      const saved = cache.get(domain);
      const data = saved && Date.now() - saved.at < 15000 ? saved.data : await apiGet(`/api/logs/unified?host=${encodeURIComponent(domain)}&hours=24&limit=5&page=1`);
      if (current !== requestId || !anchor?.isConnected) return;
      cache.set(domain, { at: Date.now(), data });
      draw(domain, eventsHtml(data, domain));
    } catch {
      if (current === requestId) draw(domain, '<div class="ol-anomaly-preview-empty">读取失败，可点击查看完整日志</div>');
    }
  }
  root.querySelectorAll('[data-anomaly-host]').forEach(button => {
    // Replace the native title with a readable, accessible hover/focus preview.
    button.removeAttribute('title'); button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('pointerenter', () => { clearTimeout(closeTimer); clearTimeout(openTimer); openTimer = setTimeout(() => show(button), 180); }, options);
    button.addEventListener('pointerleave', () => { clearTimeout(openTimer); scheduleClose(); }, options);
    button.addEventListener('focus', () => show(button), options);
    button.addEventListener('blur', e => { if (!popup?.contains(e.relatedTarget)) scheduleClose(); }, options);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, options);
  window.addEventListener('resize', position, options);
  window.addEventListener('scroll', () => { if (popup) position(); }, { ...options, capture: true });
  return () => { controller.abort(); hide(); };
}
