import { esc } from './components.js';

const PAGE_SIZES = [10, 20, 50];
const MIN_PAGE_SIZE = Math.min(...PAGE_SIZES);

export function pageInfo(total, page = 1, size = 10) {
  total = Math.max(0, Number(total) || 0);
  size = PAGE_SIZES.includes(Number(size)) ? Number(size) : 10;
  const pages = Math.max(1, Math.ceil(total / size));
  page = Math.max(1, Math.min(pages, Math.floor(Number(page)) || 1));
  return { total, page, size, pages, offset: (page - 1) * size };
}

export function shouldShowPager(p, pageSizes = PAGE_SIZES) {
  if (!p) return false;
  const total = Math.max(0, Number(p.total) || 0);
  const pages = Math.max(1, Number(p.pages) || 1);
  const minSize = Array.isArray(pageSizes) && pageSizes.length ? Math.min(...pageSizes) : MIN_PAGE_SIZE;
  if (total <= 0) return false;
  if (pages <= 1 && total <= minSize) return false;
  return true;
}

function visiblePages(cur, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out = [1];
  const start = Math.max(2, cur - 1);
  const end = Math.min(total - 1, cur + 1);
  if (start > 2) out.push('…');
  for (let i = start; i <= end; i++) out.push(i);
  if (end < total - 1) out.push('…');
  out.push(total);
  return out;
}

export function pagerHtml(p, label = '列表分页') {
  if (!shouldShowPager(p)) return '';
  const from = p.total ? p.offset + 1 : 0;
  const to = Math.min(p.offset + p.size, p.total);
  const nums = visiblePages(p.page, p.pages);

  return `
    <nav class="list-pagination" aria-label="${esc(label)}">
      <span class="muted">共 <strong class="mono">${p.total}</strong> 条 · 第 ${from}–${to} 条</span>
      <div class="list-pagination-controls">
        <span class="list-page-size-pills" role="group" aria-label="每页条数">
          ${PAGE_SIZES
            .map(
              (n) =>
                `<button type="button" class="list-page-size-btn ${n === p.size ? 'active' : ''}" data-page-size-btn="${n}">${n}/页</button>`
            )
            .join('')}
        </span>
        <div class="list-page-btns">
          <button type="button" class="list-page-btn" data-page="1" ${p.page === 1 ? 'disabled' : ''} aria-label="首页">«</button>
          <button type="button" class="list-page-btn" data-page="${p.page - 1}" ${p.page === 1 ? 'disabled' : ''} aria-label="上一页">‹</button>
          ${nums
            .map((n) =>
              n === '…'
                ? `<span class="list-page-ellipsis">…</span>`
                : `<button type="button" class="list-page-btn ${n === p.page ? 'active' : ''}" data-page="${n}">${n}</button>`
            )
            .join('')}
          <button type="button" class="list-page-btn" data-page="${p.page + 1}" ${p.page === p.pages ? 'disabled' : ''} aria-label="下一页">›</button>
          <button type="button" class="list-page-btn" data-page="${p.pages}" ${p.page === p.pages ? 'disabled' : ''} aria-label="末页">»</button>
        </div>
      </div>
    </nav>
  `;
}

export function bindPager(host, p, change) {
  host.querySelectorAll('[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      const target = Number(b.dataset.page);
      if (Number.isFinite(target) && target !== p.page) {
        change(target, p.size);
      }
    })
  );
  host.querySelectorAll('[data-page-size-btn]').forEach((b) =>
    b.addEventListener('click', () => {
      const nextSize = Number(b.dataset.pageSizeBtn);
      if (Number.isFinite(nextSize) && nextSize !== p.size) {
        change(1, nextSize);
      }
    })
  );
  host.querySelector('[data-page-size]')?.addEventListener('change', (e) => change(1, Number(e.target.value)));
}

export function paginateElements(host, selector, key, memory, label) {
  const rows = [...host.querySelectorAll(selector)];
  if (!rows.length) return;
  const old = memory[key] || {};
  // Use stable identity attributes (never volatile latency/timestamp textContent!)
  const signature = rows
    .map(
      (r, idx) =>
        r.getAttribute('data-mesh-card') ||
        r.getAttribute('data-node-card') ||
        r.getAttribute('data-service-domain') ||
        r.getAttribute('data-card-key') ||
        r.getAttribute('data-row-id') ||
        r.querySelector('[data-toggle-node]')?.getAttribute('data-toggle-node') ||
        `row-${idx}`
    )
    .join('|');
  const keepPage = old.signature === signature || old.total === rows.length;
  const p = pageInfo(rows.length, keepPage ? old.page : 1, old.size);
  rows.forEach((r, i) => {
    r.hidden = i < p.offset || i >= p.offset + p.size;
  });
  host.querySelectorAll('.ol-subsec').forEach((group) => {
    const children = [...group.querySelectorAll('.ol-row')];
    if (children.length) group.hidden = children.every((r) => r.hidden);
  });
  host.querySelectorAll(':scope > .list-pagination-host').forEach((el) => el.remove());
  memory[key] = { ...p, signature };
  const html = pagerHtml(p, label);
  if (!html) return;
  const wrap = document.createElement('div');
  wrap.className = 'list-pagination-host';
  wrap.innerHTML = html;
  host.append(wrap);
  bindPager(wrap, p, (page, size) => {
    memory[key] = { page, size, total: rows.length, signature };
    wrap.remove();
    paginateElements(host, selector, key, memory, label);
  });
}
