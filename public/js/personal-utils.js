/**
 * HomeNet Hub — Personal Space Shared Utilities
 * Currency (cents <-> yuan), date/time formatting, attachment upload,
 * authenticated file download & Apple Glass image lightbox.
 */

import { esc, safeUrl } from './components.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function formatYuan(cents, { withSymbol = true, signed = false } = {}) {
  const n = Math.trunc(Number(cents || 0));
  if (!Number.isFinite(n)) return withSymbol ? '¥0.00' : '0.00';
  const abs = Math.abs(n);
  const yuanInt = Math.floor(abs / 100);
  const fenStr = String(abs % 100).padStart(2, '0');
  const formattedInt = yuanInt.toLocaleString('zh-CN');
  const prefix = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  const sym = withSymbol ? '¥' : '';
  return `${prefix}${sym}${formattedInt}.${fenStr}`;
}

export function formatYuanPlain(cents) {
  const n = Math.trunc(Number(cents || 0));
  if (!Number.isFinite(n) || n <= 0) return '';
  const yuan = Math.floor(n / 100);
  const fen = String(n % 100).padStart(2, '0');
  return `${yuan}.${fen}`;
}

export function parseYuanToCents(raw) {
  const str = String(raw ?? '').trim().replace(/,/g, '');
  if (!str) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(str)) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return null;
  const cents = Math.round(num * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100_000_000_00) return null;
  return cents;
}

export function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentYearMonth() {
  return todayIsoDate().slice(0, 7);
}

export function isoToLocalDateTimeValue(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

export function localDateTimeValueToIso(val) {
  const s = String(val || '').trim();
  if (!s) return new Date().toISOString();
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

export function fmtNoteDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function fmtShortNoteTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(5, 16).replace('T', ' ');
  const nowYear = new Date().getFullYear();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return y === nowYear ? `${m}-${day} ${hh}:${mm}` : `${y}-${m}-${day} ${hh}:${mm}`;
}

export function validatePinInput(pin) {
  if (typeof pin !== 'string') return false;
  if (pin.length < 4 || pin.length > 20) return false;
  return !/[\s\x00-\x1f\x7f]/.test(pin);
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('未选择文件'));
      return;
    }
    if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type)) {
      reject(new Error('仅支持 PNG、JPEG、WebP 或 GIF 图片'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error(`图片「${file.name || '未命名'}」超过 5 MB 上限`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片文件失败'));
    reader.readAsDataURL(file);
  });
}

export async function uploadPersonalImage(file, moduleName) {
  if (!file) throw new Error('未选择文件');
  if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('仅支持 PNG、JPEG、WebP 或 GIF 图片');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`图片「${file.name || '未命名'}」超过 5 MB 上限`);
  }

  const form = new FormData();
  const safeName = file.name || `image-${Date.now()}.png`;
  form.append('module', String(moduleName || 'notes'));
  form.append('filename', safeName);
  form.append('file', file, safeName);

  let res;
  try {
    res = await fetch('/api/personal/attachments', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      body: form,
    });
  } catch (networkErr) {
    const err = new Error('上传图片失败：无法连接到 HomeNet Hub 服务');
    err.cause = networkErr;
    err.status = 0;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  } else {
    const text = await res.text().catch(() => '');
    const isHtml = /^\s*<!doctype|^\s*<html/i.test(text);
    data = { message: isHtml ? `图片上传被网关/WAF 拦截 (${res.status})` : text || `上传失败 (${res.status})` };
  }

  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent('homenet:unauthorized', { detail: { path: '/api/personal/attachments' } }));
  }

  if (!res.ok) {
    const err = new Error((data && (data.error || data.message)) || `上传图片失败 (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  const url = data?.attachment?.url;
  if (!url) throw new Error('上传成功但未返回附件地址');
  return url;
}

export async function downloadAuthedFile(url, fallbackFilename) {
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    let data = null;
    try {
      data = await res.json();
    } catch {
      // ignore non-json
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('homenet:unauthorized', { detail: { path: url } }));
    }
    const err = new Error((data && (data.error || data.message)) || `导出失败 (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const match = cd.match(/filename="?([^";\r\n]+)"?/i);
  const filename = (match && match[1]) || fallbackFilename;
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
}

/* ============================================================================
 * Apple Glass Image Lightbox
 * ============================================================================ */
let activeLightboxCleanup = null;

export function closeImageLightbox() {
  if (typeof activeLightboxCleanup === 'function') {
    activeLightboxCleanup();
    activeLightboxCleanup = null;
  }
}

export function openImageLightbox(images = [], startIndex = 0) {
  const list = (Array.isArray(images) ? images : [])
    .map((u) => safeUrl(u, { allowRelative: true }))
    .filter(Boolean);
  if (!list.length) return;

  closeImageLightbox();

  let index = Math.max(0, Math.min(list.length - 1, Number(startIndex) || 0));

  const overlay = document.createElement('div');
  overlay.className = 'ps-lightbox-backdrop';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '图片预览');

  const renderInner = () => {
    const src = list[index];
    overlay.innerHTML = `
      <div class="ps-lightbox-topbar">
        <span class="ps-lightbox-counter mono">${index + 1} / ${list.length}</span>
        <div class="ps-lightbox-actions">
          <a class="btn btn-ghost btn-sm ps-lightbox-btn" href="${esc(src)}" target="_blank" rel="noopener noreferrer">原图 ↗</a>
          <button type="button" class="btn btn-ghost btn-sm ps-lightbox-btn" id="psLbClose" aria-label="关闭预览">关闭 (ESC)</button>
        </div>
      </div>
      <div class="ps-lightbox-stage">
        ${
          list.length > 1
            ? `<button type="button" class="ps-lightbox-nav prev" id="psLbPrev" aria-label="上一张">‹</button>`
            : ''
        }
        <img class="ps-lightbox-img" src="${esc(src)}" alt="附件图片 ${index + 1}" />
        ${
          list.length > 1
            ? `<button type="button" class="ps-lightbox-nav next" id="psLbNext" aria-label="下一张">›</button>`
            : ''
        }
      </div>
    `;

    overlay.querySelector('#psLbClose')?.addEventListener('click', () => closeImageLightbox());
    overlay.querySelector('#psLbPrev')?.addEventListener('click', (e) => {
      e.stopPropagation();
      index = (index - 1 + list.length) % list.length;
      renderInner();
    });
    overlay.querySelector('#psLbNext')?.addEventListener('click', (e) => {
      e.stopPropagation();
      index = (index + 1) % list.length;
      renderInner();
    });
    overlay.querySelector('.ps-lightbox-stage')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeImageLightbox();
    });
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeImageLightbox();
    } else if (e.key === 'ArrowLeft' && list.length > 1) {
      e.preventDefault();
      index = (index - 1 + list.length) % list.length;
      renderInner();
    } else if (e.key === 'ArrowRight' && list.length > 1) {
      e.preventDefault();
      index = (index + 1) % list.length;
      renderInner();
    }
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeImageLightbox();
  });

  document.body.appendChild(overlay);
  window.addEventListener('keydown', onKeyDown, true);
  renderInner();

  activeLightboxCleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
  };
}
