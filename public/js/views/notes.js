/**
 * HomeNet Hub — 随手记 (Personal Notes · Desktop 2-Column Glass Workbench)
 * Left Rail (~296px): Search, Status Switch, Interactive Month Calendar, Markdown/JSON Export
 * Right Stage: Always-on Rich Composer (Text + Options + up to 9 Images) & Timeline Stream
 */

import { apiDelete, apiGet, apiPost, apiPut } from '../api.js';
import {
  confirmAction,
  emptyStateHtml,
  esc,
  fmtRelative,
  openDrawer,
  safeUrl,
  toast,
} from '../components.js';
import {
  currentYearMonth,
  downloadAuthedFile,
  fmtNoteDateTime,
  isoToLocalDateTimeValue,
  localDateTimeValueToIso,
  openImageLightbox,
  todayIsoDate,
  uploadPersonalImage,
} from '../personal-utils.js';
import { bindPager, pageInfo, pagerHtml } from '../pagination.js';

const MAX_NOTE_IMAGES = 9;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const NOTE_SVG_IMAGE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
const NOTE_SVG_PIN = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';

function shiftYearMonth(ym, delta) {
  const [yStr, mStr] = String(ym || currentYearMonth()).split('-');
  const d = new Date(Number(yStr) || new Date().getFullYear(), (Number(mStr) || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function buildMonthCells(ym) {
  const [yStr, mStr] = String(ym || currentYearMonth()).split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const monthIdx = (Number(mStr) || 1) - 1;
  const firstDay = new Date(year, monthIdx, 1);
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  // Monday = 0 ... Sunday = 6
  const leadBlanks = (firstDay.getDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < leadBlanks; i++) {
    cells.push({ empty: true });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ empty: false, day, iso });
  }
  return { year, month: monthIdx + 1, cells };
}

function noteDayKey(occurredAt) {
  return String(occurredAt || '').slice(0, 10);
}

function renderNoteBodyWithHashTags(rawText) {
  const str = String(rawText || '');
  if (!str) return '';
  const re = /(^|[\s,，。；;、()（）【】「」])#([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9_-]{0,23})(?=$|[\s,，。；;、()（）【】「」!?！？])/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    if (/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(m[2])) {
      continue;
    }
    out += esc(str.slice(last, m.index));
    out += esc(m[1]);
    out += `<span class="hn-hash-label is-tag"><span class="hn-hash-mark">#</span>${esc(m[2])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(str.slice(last));
  return out;
}

export async function renderView(hostEl, ctx) {
  let destroyed = false;
  let reqSeq = 0;
  let searchTimer = null;

  // Query & filter state
  let queryText = '';
  let statusFilter = 'active'; // active | archived | all
  let viewMonth = currentYearMonth();
  let filterByMonth = false;
  let selectedDate = ''; // '' or 'YYYY-MM-DD'
  let currentPage = 1;
  let pageSize = 10;

  // Fetched data
  let loading = true;
  let loadError = '';
  let notes = [];
  let totalCount = 0;
  let archivedCount = 0;
  let calendarCounts = {};

  // Composer state
  let composerBody = '';
  let composerTitle = '';
  let composerLocation = '';
  let composerOccurredAt = '';
  let composerImages = [];
  let composerExtrasOpen = false;
  let composerUploading = false;
  let composerSubmitting = false;

  async function fetchNotes({ silent = false, resetPage = false, scrollTop = false } = {}) {
    if (resetPage) currentPage = 1;
    const seq = ++reqSeq;
    if (!silent) {
      loading = true;
      loadError = '';
      render();
    }
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        limit: String(pageSize),
        offset: String((currentPage - 1) * pageSize),
      });
      if (queryText.trim()) params.set('q', queryText.trim());
      if (selectedDate) {
        params.set('month', selectedDate.slice(0, 7));
        params.set('date', selectedDate);
      } else if (filterByMonth) {
        params.set('month', viewMonth);
      }
      const res = await apiGet(`/api/personal/notes?${params.toString()}`);
      if (destroyed || seq !== reqSeq) return;
      totalCount = Number(res?.total || 0);
      archivedCount = Number(res?.archivedCount || 0);
      const maxPage = Math.max(1, Math.ceil(totalCount / pageSize));
      if (currentPage > maxPage) {
        currentPage = maxPage;
        return fetchNotes({ silent: true, scrollTop });
      }
      notes = Array.isArray(res?.notes) ? res.notes : [];
      calendarCounts = res?.calendarCounts && typeof res.calendarCounts === 'object' ? res.calendarCounts : {};

      if (statusFilter === 'active' && !queryText.trim() && !filterByMonth && !selectedDate) {
        ctx.store.set({ personalNotesSummary: { total: totalCount } });
      }
      loading = false;
      loadError = '';
      render({ scrollTop });
    } catch (err) {
      if (destroyed || seq !== reqSeq) return;
      loading = false;
      loadError = err?.message || '加载随手记失败';
      render({ scrollTop });
    }
  }

  async function uploadFilesIntoComposer(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (!files.length) return;
    const remain = MAX_NOTE_IMAGES - composerImages.length;
    if (remain <= 0) {
      toast(`单条随手记最多附带 ${MAX_NOTE_IMAGES} 张图片`, 'warn');
      return;
    }
    const picked = files.slice(0, remain);
    if (files.length > remain) {
      toast(`最多只能再添加 ${remain} 张图片，已截取前 ${remain} 张`, 'warn');
    }
    composerUploading = true;
    render();
    let okCount = 0;
    for (const file of picked) {
      try {
        const url = await uploadPersonalImage(file, 'notes');
        if (destroyed) return;
        composerImages.push(url);
        okCount++;
      } catch (err) {
        toast(err?.message || `上传 ${file.name} 失败`, 'danger');
      }
    }
    composerUploading = false;
    if (okCount > 0) {
      toast(`已上传 ${okCount} 张图片`, 'ok');
    }
    if (!destroyed) render();
  }

  async function submitComposer() {
    if (composerSubmitting || composerUploading) return;
    const bodyText = composerBody;
    const titleText = composerTitle.trim();
    const locText = composerLocation.trim();
    if (bodyText.trim().length === 0 && composerImages.length === 0) {
      toast('请填写随手记正文或至少上传一张图片', 'warn');
      hostEl.querySelector('#psComposerBody')?.focus();
      return;
    }
    if (titleText.length > 80) {
      toast('标题不能超过 80 个字符', 'warn');
      return;
    }
    composerSubmitting = true;
    render();
    try {
      const payload = {
        title: titleText,
        body: bodyText,
        location: locText,
        images: composerImages.slice(),
      };
      if (composerOccurredAt) {
        payload.occurredAt = localDateTimeValueToIso(composerOccurredAt);
      }
      await apiPost('/api/personal/notes', payload);
      composerBody = '';
      composerTitle = '';
      composerLocation = '';
      composerOccurredAt = '';
      composerImages = [];
      toast('随手记已发布', 'ok');
      await fetchNotes({ silent: true, resetPage: true, scrollTop: true });
    } catch (err) {
      toast(err?.message || '发布随手记失败', 'danger');
    } finally {
      composerSubmitting = false;
      if (!destroyed) render();
    }
  }

  function openEditNoteDrawer(note) {
    if (!note || note.archived) return;
    let editImages = Array.isArray(note.images) ? note.images.slice() : [];
    let uploading = false;

    const renderThumbsHtml = () => {
      if (!editImages.length) {
        return `<div class="muted" style="font-size:12px;">暂未附带图片（最多 ${MAX_NOTE_IMAGES} 张）</div>`;
      }
      return `
        <div class="ps-upload-thumbs">
          ${editImages
            .map((rawUrl, idx) => {
              const src = safeUrl(rawUrl, { allowRelative: true });
              return `
                <div class="ps-thumb-chip">
                  <img src="${esc(src)}" alt="图片 ${idx + 1}" data-edit-preview-idx="${idx}" />
                  <button type="button" class="ps-thumb-remove" data-edit-remove-idx="${idx}" aria-label="移除图片">×</button>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    };

    openDrawer({
      title: '编辑随手记',
      subtitle: `创建于 ${fmtNoteDateTime(note.createdAt)}`,
      width: 560,
      contentHtml: `
        <form id="psEditNoteForm" style="display:flex;flex-direction:column;gap:14px;">
          <div class="field">
            <label for="psEditTitle">标题 <span class="hint">可选，最多 80 字</span></label>
            <input id="psEditTitle" type="text" maxlength="80" placeholder="给这条记录起个简短标题" value="${esc(note.title)}" />
          </div>
          <div class="field">
            <label for="psEditBody">正文</label>
            <textarea id="psEditBody" rows="7" placeholder="写下内容…">${esc(note.body)}</textarea>
          </div>
          <div class="ps-form-row-2">
            <div class="field">
              <label for="psEditTime">发生时间</label>
              <input id="psEditTime" type="datetime-local" value="${esc(isoToLocalDateTimeValue(note.occurredAt))}" />
            </div>
            <div class="field">
              <label for="psEditLoc">地点 <span class="hint">可选</span></label>
              <input id="psEditLoc" type="text" maxlength="160" placeholder="例如：上海静安" value="${esc(note.location)}" />
            </div>
          </div>
          <div class="field">
            <label>图片附件 <span class="hint mono" id="psEditImgCount">${editImages.length} / ${MAX_NOTE_IMAGES}</span></label>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
              <input id="psEditImgInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none;" />
              <button type="button" class="btn btn-tonal btn-sm" id="btnEditAddImg">+ 添加图片</button>
              <span class="muted" style="font-size:11.5px;">支持 PNG/JPEG/WebP/GIF，单张 ≤ 5MB</span>
            </div>
            <div id="psEditImgThumbs">${renderThumbsHtml()}</div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--ios-divider);">
            <button type="button" class="btn btn-tonal" id="btnEditCancel">取消</button>
            <button type="submit" class="btn btn-primary" id="btnEditSave">保存修改</button>
          </div>
        </form>
      `,
      onMount(bodyEl, { close }) {
        const thumbsHost = bodyEl.querySelector('#psEditImgThumbs');
        const countEl = bodyEl.querySelector('#psEditImgCount');
        const fileInput = bodyEl.querySelector('#psEditImgInput');
        const addBtn = bodyEl.querySelector('#btnEditAddImg');

        const syncThumbs = () => {
          if (countEl) countEl.textContent = `${editImages.length} / ${MAX_NOTE_IMAGES}`;
          if (!thumbsHost) return;
          thumbsHost.innerHTML = renderThumbsHtml();
          thumbsHost.querySelectorAll('[data-edit-remove-idx]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-edit-remove-idx'));
              if (Number.isInteger(idx) && idx >= 0) {
                editImages.splice(idx, 1);
                syncThumbs();
              }
            });
          });
          thumbsHost.querySelectorAll('[data-edit-preview-idx]').forEach((img) => {
            img.addEventListener('click', () => {
              openImageLightbox(editImages, Number(img.getAttribute('data-edit-preview-idx')) || 0);
            });
          });
        };

        syncThumbs();

        addBtn?.addEventListener('click', () => {
          if (uploading) return;
          if (editImages.length >= MAX_NOTE_IMAGES) {
            toast(`最多只能附带 ${MAX_NOTE_IMAGES} 张图片`, 'warn');
            return;
          }
          fileInput?.click();
        });

        fileInput?.addEventListener('change', async () => {
          const picked = Array.from(fileInput.files || []).slice(0, MAX_NOTE_IMAGES - editImages.length);
          fileInput.value = '';
          if (!picked.length) return;
          uploading = true;
          if (addBtn) {
            addBtn.disabled = true;
            addBtn.textContent = '上传中…';
          }
          for (const f of picked) {
            try {
              const url = await uploadPersonalImage(f, 'notes');
              editImages.push(url);
            } catch (err) {
              toast(err?.message || '图片上传失败', 'danger');
            }
          }
          uploading = false;
          if (addBtn) {
            addBtn.disabled = false;
            addBtn.textContent = '+ 添加图片';
          }
          syncThumbs();
        });

        bodyEl.querySelector('#btnEditCancel')?.addEventListener('click', close);

        bodyEl.querySelector('#psEditNoteForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (uploading) return;
          const title = bodyEl.querySelector('#psEditTitle')?.value.trim() || '';
          const body = bodyEl.querySelector('#psEditBody')?.value || '';
          const timeVal = bodyEl.querySelector('#psEditTime')?.value || '';
          const location = bodyEl.querySelector('#psEditLoc')?.value.trim() || '';

          if (body.trim().length === 0 && editImages.length === 0) {
            toast('正文或图片至少保留一项', 'warn');
            return;
          }
          const saveBtn = bodyEl.querySelector('#btnEditSave');
          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = '保存中…';
          }
          try {
            await apiPut(`/api/personal/notes/${encodeURIComponent(note.id)}`, {
              title,
              body,
              occurredAt: timeVal ? localDateTimeValueToIso(timeVal) : note.occurredAt,
              location,
              images: editImages,
            });
            toast('随手记已更新', 'ok');
            close();
            await fetchNotes({ silent: true });
          } catch (err) {
            toast(err?.message || '保存修改失败', 'danger');
            if (saveBtn) {
              saveBtn.disabled = false;
              saveBtn.textContent = '保存修改';
            }
          }
        });
      },
    });
  }

  function render({ scrollTop = false } = {}) {
    if (destroyed) return;

    const todayStr = todayIsoDate();
    const curYm = currentYearMonth();
    const cal = buildMonthCells(viewMonth);
    const monthPrefix = `${viewMonth}-`;
    let monthNoteTotal = 0;
    for (const [dayKey, cnt] of Object.entries(calendarCounts)) {
      if (dayKey.startsWith(monthPrefix)) monthNoteTotal += Number(cnt || 0);
    }

    const visibleNotes = notes;
    const pager = pageInfo(totalCount, currentPage, pageSize);
    const prevViewportScroll = scrollTop ? 0 : hostEl.querySelector('#psTimelineViewport')?.scrollTop || 0;

    const hasActiveFilter = Boolean(queryText.trim() || selectedDate || filterByMonth);

    const activeFocusId = document.activeElement?.id || '';
    const prevSelStart =
      activeFocusId === 'psNotesSearch' || activeFocusId === 'psComposerBody'
        ? document.activeElement.selectionStart
        : null;
    const prevSelEnd =
      activeFocusId === 'psNotesSearch' || activeFocusId === 'psComposerBody'
        ? document.activeElement.selectionEnd
        : null;

    hostEl.innerHTML = `
      <div class="ps-notes-layout">
        <!-- LEFT RAIL (~296px Sticky Tools) -->
        <aside class="ps-notes-rail" aria-label="随手记筛选与日历">
          <section class="bento-card ps-rail-card">
            <div class="ps-search-box">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                type="text"
                id="psNotesSearch"
                placeholder="搜索标题、正文或地点…"
                value="${esc(queryText)}"
                autocomplete="off"
              />
              ${queryText ? `<button type="button" class="ps-search-clear" id="btnClearNoteSearch" aria-label="清空搜索">×</button>` : ''}
            </div>

            <div class="ios-segmented ps-notes-status-seg" role="tablist" aria-label="状态切换">
              <button type="button" class="ios-seg-btn ${statusFilter === 'active' ? 'active' : ''}" data-note-status="active">使用中</button>
              <button type="button" class="ios-seg-btn ${statusFilter === 'archived' ? 'active' : ''}" data-note-status="archived">已归档${archivedCount > 0 ? ` (${archivedCount})` : ''}</button>
              <button type="button" class="ios-seg-btn ${statusFilter === 'all' ? 'active' : ''}" data-note-status="all">全部</button>
            </div>
          </section>

          <!-- Interactive Month Calendar Card -->
          <section class="bento-card ps-rail-card" aria-label="月份日历筛选">
            <div class="ps-cal-head">
              <span class="ps-cal-month-label">${cal.year} 年 ${cal.month} 月</span>
              <div class="ps-cal-nav">
                ${viewMonth !== curYm ? `<button type="button" class="btn btn-ghost btn-sm" id="btnCalToday" style="height:26px;padding:0 8px;font-size:11px;">本月</button>` : ''}
                <button type="button" class="ps-cal-nav-btn" id="btnCalPrev" aria-label="上一月">‹</button>
                <button type="button" class="ps-cal-nav-btn" id="btnCalNext" aria-label="下一月">›</button>
              </div>
            </div>

            <div class="ps-cal-weekdays">
              ${WEEKDAYS.map((w) => `<span class="ps-cal-weekday">${w}</span>`).join('')}
            </div>

            <div class="ps-cal-grid">
              ${cal.cells
                .map((cell) => {
                  if (cell.empty) {
                    return `<span class="ps-cal-cell is-empty" aria-hidden="true"></span>`;
                  }
                  const cnt = Number(calendarCounts[cell.iso] || 0);
                  const isToday = cell.iso === todayStr;
                  const isSelected = cell.iso === selectedDate;
                  return `
                    <button
                      type="button"
                      class="ps-cal-cell ${isToday ? 'is-today' : ''} ${cnt > 0 ? 'has-notes' : ''} ${isSelected ? 'is-selected' : ''}"
                      data-cal-date="${esc(cell.iso)}"
                      title="${esc(cell.iso)}${cnt > 0 ? ` · ${cnt} 条记录` : ''}"
                    >
                      <span>${cell.day}</span>
                      ${
                        cnt > 0
                          ? `<span class="ps-cal-dot-row"><span class="ps-cal-dot"></span>${cnt > 1 ? `<span class="ps-cal-cnt">${cnt}</span>` : ''}</span>`
                          : ''
                      }
                    </button>
                  `;
                })
                .join('')}
            </div>

            <div class="ps-cal-foot">
              <span>本月有 <strong class="mono">${monthNoteTotal}</strong> 条</span>
              <div style="display:inline-flex;gap:6px;align-items:center;">
                ${
                  selectedDate
                    ? `<button type="button" class="btn btn-ghost btn-sm" id="btnCalClearDate" style="height:24px;padding:0 7px;font-size:11px;">清除日期</button>`
                    : `<button type="button" class="btn btn-ghost btn-sm" id="btnCalToggleMonth" style="height:24px;padding:0 7px;font-size:11px;">${filterByMonth ? '显示全部月份' : '仅看本月'}</button>`
                }
              </div>
            </div>
          </section>

          <!-- Export Actions -->
          <section class="bento-card ps-rail-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:12.5px;font-weight:650;color:var(--text-primary);">备份与导出</span>
              <span class="mono muted" style="font-size:11px;">共 ${totalCount} 条</span>
            </div>
            <div class="ps-export-row">
              <button type="button" class="btn btn-tonal btn-sm" id="btnExportNotesMd">导出 Markdown</button>
              <button type="button" class="btn btn-tonal btn-sm" id="btnExportNotesJson">导出 JSON</button>
            </div>
          </section>
        </aside>

        <!-- RIGHT COLUMN: Composer + Timeline -->
        <div class="ps-notes-main">
          <!-- Always-On Desktop Composer -->
          <section class="bento-card ps-composer-card" aria-label="记一条随手记">
            <div class="ps-composer-head">
              <span class="ps-composer-title">
                <span class="pulse-dot ok"></span>
                <span>记一条</span>
              </span>
              <span class="muted" style="font-size:11.5px;">支持粘贴图片 · <span class="mono">Ctrl + Enter</span> 发布</span>
            </div>

            <textarea
              class="ps-composer-textarea"
              id="psComposerBody"
              placeholder="记录此刻的想法、工作灵感、摘录或日常备忘…"
            >${esc(composerBody)}</textarea>

            ${
              composerExtrasOpen
                ? `
              <div class="ps-composer-extras">
                <div class="ps-composer-extra-field">
                  <label for="psComposerTitle">标题（可选）</label>
                  <input id="psComposerTitle" type="text" maxlength="80" placeholder="简短标题" value="${esc(composerTitle)}" />
                </div>
                <div class="ps-composer-extra-field">
                  <label for="psComposerTime">发生时间（留空为当前）</label>
                  <input id="psComposerTime" type="datetime-local" value="${esc(composerOccurredAt)}" />
                </div>
                <div class="ps-composer-extra-field">
                  <label for="psComposerLocation">地点（可选）</label>
                  <input id="psComposerLocation" type="text" maxlength="160" placeholder="例如：上海静安" value="${esc(composerLocation)}" />
                </div>
              </div>
            `
                : ''
            }

            ${
              composerImages.length
                ? `
              <div class="ps-upload-thumbs">
                ${composerImages
                  .map((rawUrl, idx) => {
                    const src = safeUrl(rawUrl, { allowRelative: true });
                    return `
                      <div class="ps-thumb-chip">
                        <img src="${esc(src)}" alt="已上传图片 ${idx + 1}" data-comp-preview-idx="${idx}" />
                        <button type="button" class="ps-thumb-remove" data-comp-remove-idx="${idx}" aria-label="移除图片">×</button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
                : ''
            }

            <div class="ps-composer-foot">
              <div class="ps-composer-tools">
                <input id="psComposerFileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none;" />
                <button type="button" class="btn btn-tonal btn-sm" id="btnComposerPickImg" ${composerUploading ? 'disabled' : ''}>
                  ${composerUploading ? '上传图片中…' : `${NOTE_SVG_IMAGE}<span>添加图片${composerImages.length ? ` (${composerImages.length}/${MAX_NOTE_IMAGES})` : ''}</span>`}
                </button>
                <button type="button" class="btn ${composerExtrasOpen ? 'btn-accent-outline' : 'btn-ghost'} btn-sm" id="btnComposerExtras">
                  ${composerExtrasOpen ? '收起附加项' : '+ 标题 / 时间 / 地点'}
                </button>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btnComposerSubmit" ${composerSubmitting || composerUploading ? 'disabled' : ''}>
                ${composerSubmitting ? '发布中…' : '发布随手记'}
              </button>
            </div>
          </section>

          ${
            hasActiveFilter
              ? `
            <div class="ps-filter-banner">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>当前筛选：</strong>
                ${selectedDate ? `<span class="badge badge-accent mono">日期 ${esc(selectedDate)}</span>` : ''}
                ${!selectedDate && filterByMonth ? `<span class="badge badge-accent mono">月份 ${esc(viewMonth)}</span>` : ''}
                ${queryText.trim() ? `<span class="badge badge-indigo">关键词「${esc(queryText.trim())}」</span>` : ''}
                <span class="mono">匹配 ${totalCount} 条</span>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" id="btnClearAllNoteFilters">清除筛选</button>
            </div>
          `
              : ''
          }

          <!-- Timeline Stage (Bounded Viewport + Pager) -->
          <div class="ps-timeline-stage">
            <div class="ps-timeline-viewport" id="psTimelineViewport">
              ${
                loading
                  ? `<div class="bento-card" style="padding:36px;text-align:center;color:var(--text-muted);font-size:13px;">正在加载随手记时间线…</div>`
                  : loadError
                    ? `<div class="bento-card">${emptyStateHtml({
                        title: '加载随手记失败',
                        desc: loadError,
                        actionHtml: `<button type="button" class="btn btn-primary btn-sm" id="btnRetryNotesLoad">重试</button>`,
                      })}</div>`
                    : visibleNotes.length
                      ? `<div class="ps-timeline">
                          ${visibleNotes
                            .map((n) => {
                              const imgs = (Array.isArray(n.images) ? n.images : [])
                                .map((u) => safeUrl(u, { allowRelative: true }))
                                .filter(Boolean);
                              const gridCols = imgs.length === 1 ? '1' : imgs.length === 2 || imgs.length === 4 ? '2' : '3';
                              return `
                                <div class="ps-timeline-item ${n.archived ? 'is-archived' : ''}" data-note-item-id="${esc(n.id)}">
                                  <div class="ps-timeline-node">
                                    <span class="ps-timeline-time mono">${esc(fmtNoteDateTime(n.occurredAt))}</span>
                                    <span class="ps-timeline-rel">${esc(fmtRelative(n.occurredAt))}</span>
                                    ${n.location ? `<span class="ps-timeline-loc">${NOTE_SVG_PIN}<span>${esc(n.location)}</span></span>` : ''}
                                    ${n.archived ? `<span class="badge badge-neutral">已归档</span>` : ''}
                                  </div>
                                  <article class="ps-note-card ${n.archived ? 'is-archived' : ''}" data-note-card-id="${esc(n.id)}">
                                    <div class="ps-note-card-content">
                                      ${n.title ? `<h3 class="ps-note-card-title">${esc(n.title)}</h3>` : ''}
                                      ${n.body ? `<div class="ps-note-card-body">${renderNoteBodyWithHashTags(n.body)}</div>` : ''}
                                      ${
                                        imgs.length
                                          ? `<div class="ps-note-images ps-note-images-cols-${gridCols}">
                                              ${imgs
                                                .map(
                                                  (src, idx) => `
                                                <button type="button" class="ps-note-img-btn" data-note-img-note="${esc(n.id)}" data-note-img-idx="${idx}" aria-label="查看大图 ${idx + 1}">
                                                  <img src="${esc(src)}" alt="附件图片 ${idx + 1}" loading="lazy" />
                                                </button>
                                              `
                                                )
                                                .join('')}
                                            </div>`
                                          : ''
                                      }
                                    </div>
                                    <footer class="ps-note-card-foot">
                                      <div class="ps-note-card-actions">
                                        ${
                                          n.archived
                                            ? `
                                              <button type="button" class="btn btn-tonal btn-sm" data-note-restore="${esc(n.id)}">恢复</button>
                                              <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger-text);" data-note-delete="${esc(n.id)}" data-note-archived="1">删除</button>
                                            `
                                            : `
                                              <button type="button" class="btn btn-ghost btn-sm" data-note-edit="${esc(n.id)}">编辑</button>
                                              <button type="button" class="btn btn-ghost btn-sm" data-note-archive="${esc(n.id)}">归档</button>
                                              <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger-text);" data-note-delete="${esc(n.id)}" data-note-archived="0">删除</button>
                                            `
                                        }
                                      </div>
                                    </footer>
                                  </article>
                                </div>
                              `;
                            })
                            .join('')}
                        </div>`
                      : `<div class="bento-card">${emptyStateHtml({
                          title: hasActiveFilter ? '没有符合筛选条件的随手记' : statusFilter === 'archived' ? '归档箱为空' : '还没有随手记',
                          desc: hasActiveFilter
                            ? '尝试清除日期或关键词筛选条件，或切换到「全部」状态查看。'
                            : '在上方输入框中写下你的第一条灵感或图文笔记吧。',
                          actionHtml: hasActiveFilter
                            ? `<button type="button" class="btn btn-tonal btn-sm" id="btnEmptyClearFilters">清除筛选</button>`
                            : '',
                        })}</div>`
              }
            </div>
            ${
              !loading && !loadError && totalCount > 0
                ? `<div class="ps-timeline-pager" id="psNotesPager">${pagerHtml(pager, '随手记分页')}</div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    const vpEl = hostEl.querySelector('#psTimelineViewport');
    if (vpEl && prevViewportScroll > 0) {
      vpEl.scrollTop = prevViewportScroll;
    }

    const pagerHost = hostEl.querySelector('#psNotesPager');
    if (pagerHost && totalCount > 0) {
      bindPager(pagerHost, pager, (nextPage, nextSize) => {
        currentPage = nextPage;
        pageSize = nextSize;
        fetchNotes({ silent: true, scrollTop: true });
      });
    }

    // Restore focus for search or composer textarea if re-rendered while typing
    if (activeFocusId === 'psNotesSearch' || activeFocusId === 'psComposerBody') {
      const el = hostEl.querySelector(`#${activeFocusId}`);
      if (el) {
        el.focus({ preventScroll: true });
        if (typeof prevSelStart === 'number' && typeof prevSelEnd === 'number') {
          try {
            el.setSelectionRange(prevSelStart, prevSelEnd);
          } catch {
            // ignore
          }
        }
      }
    }

    bindEvents();
  }

  function bindEvents() {
    // Search input
    const searchEl = hostEl.querySelector('#psNotesSearch');
    searchEl?.addEventListener('input', () => {
      queryText = searchEl.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => fetchNotes({ silent: true, resetPage: true, scrollTop: true }), 260);
    });

    hostEl.querySelector('#btnClearNoteSearch')?.addEventListener('click', () => {
      queryText = '';
      fetchNotes({ resetPage: true, scrollTop: true });
    });

    // Status segmented control
    hostEl.querySelectorAll('[data-note-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-note-status') || 'active';
        if (next === statusFilter) return;
        statusFilter = next;
        fetchNotes({ resetPage: true, scrollTop: true });
      });
    });

    // Calendar navigation & date click
    hostEl.querySelector('#btnCalPrev')?.addEventListener('click', () => {
      const hadSelected = Boolean(selectedDate);
      viewMonth = shiftYearMonth(viewMonth, -1);
      if (selectedDate && !selectedDate.startsWith(viewMonth)) selectedDate = '';
      if (filterByMonth || hadSelected) fetchNotes({ silent: true, resetPage: true, scrollTop: true });
      else render();
    });

    hostEl.querySelector('#btnCalNext')?.addEventListener('click', () => {
      const hadSelected = Boolean(selectedDate);
      viewMonth = shiftYearMonth(viewMonth, 1);
      if (selectedDate && !selectedDate.startsWith(viewMonth)) selectedDate = '';
      if (filterByMonth || hadSelected) fetchNotes({ silent: true, resetPage: true, scrollTop: true });
      else render();
    });

    hostEl.querySelector('#btnCalToday')?.addEventListener('click', () => {
      const hadSelected = Boolean(selectedDate);
      viewMonth = currentYearMonth();
      if (selectedDate && !selectedDate.startsWith(viewMonth)) selectedDate = '';
      if (filterByMonth || hadSelected) fetchNotes({ silent: true, resetPage: true, scrollTop: true });
      else render();
    });

    hostEl.querySelectorAll('[data-cal-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const iso = btn.getAttribute('data-cal-date') || '';
        selectedDate = selectedDate === iso ? '' : iso;
        fetchNotes({ silent: true, resetPage: true, scrollTop: true });
      });
    });

    hostEl.querySelector('#btnCalClearDate')?.addEventListener('click', () => {
      selectedDate = '';
      fetchNotes({ silent: true, resetPage: true, scrollTop: true });
    });

    hostEl.querySelector('#btnCalToggleMonth')?.addEventListener('click', () => {
      filterByMonth = !filterByMonth;
      fetchNotes({ resetPage: true, scrollTop: true });
    });

    const clearAll = () => {
      queryText = '';
      selectedDate = '';
      filterByMonth = false;
      fetchNotes({ resetPage: true, scrollTop: true });
    };
    hostEl.querySelector('#btnClearAllNoteFilters')?.addEventListener('click', clearAll);
    hostEl.querySelector('#btnEmptyClearFilters')?.addEventListener('click', clearAll);
    hostEl.querySelector('#btnRetryNotesLoad')?.addEventListener('click', () => fetchNotes());

    // Exports
    hostEl.querySelector('#btnExportNotesMd')?.addEventListener('click', async () => {
      try {
        await downloadAuthedFile('/api/personal/notes/export?format=md', 'personal-notes.md');
        toast('已导出 Markdown 文件', 'ok');
      } catch (err) {
        toast(err?.message || '导出 Markdown 失败', 'danger');
      }
    });

    hostEl.querySelector('#btnExportNotesJson')?.addEventListener('click', async () => {
      try {
        await downloadAuthedFile('/api/personal/notes/export?format=json', 'personal-notes.json');
        toast('已导出 JSON 备份文件', 'ok');
      } catch (err) {
        toast(err?.message || '导出 JSON 失败', 'danger');
      }
    });

    // Composer bindings
    const bodyInput = hostEl.querySelector('#psComposerBody');
    bodyInput?.addEventListener('input', (e) => {
      composerBody = e.target.value;
    });
    bodyInput?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        submitComposer();
      }
    });
    bodyInput?.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles = items
        .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (imgFiles.length) {
        e.preventDefault();
        uploadFilesIntoComposer(imgFiles);
      }
    });

    hostEl.querySelector('#psComposerTitle')?.addEventListener('input', (e) => {
      composerTitle = e.target.value;
    });
    hostEl.querySelector('#psComposerTime')?.addEventListener('input', (e) => {
      composerOccurredAt = e.target.value;
    });
    hostEl.querySelector('#psComposerLocation')?.addEventListener('input', (e) => {
      composerLocation = e.target.value;
    });

    hostEl.querySelector('#btnComposerExtras')?.addEventListener('click', () => {
      composerExtrasOpen = !composerExtrasOpen;
      render();
    });

    const fileInput = hostEl.querySelector('#psComposerFileInput');
    hostEl.querySelector('#btnComposerPickImg')?.addEventListener('click', () => {
      if (composerImages.length >= MAX_NOTE_IMAGES) {
        toast(`最多只能附带 ${MAX_NOTE_IMAGES} 张图片`, 'warn');
        return;
      }
      fileInput?.click();
    });
    fileInput?.addEventListener('change', () => {
      const files = fileInput.files;
      fileInput.value = '';
      uploadFilesIntoComposer(files);
    });

    hostEl.querySelectorAll('[data-comp-remove-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-comp-remove-idx'));
        if (Number.isInteger(idx) && idx >= 0) {
          composerImages.splice(idx, 1);
          render();
        }
      });
    });

    hostEl.querySelectorAll('[data-comp-preview-idx]').forEach((img) => {
      img.addEventListener('click', () => {
        openImageLightbox(composerImages, Number(img.getAttribute('data-comp-preview-idx')) || 0);
      });
    });

    hostEl.querySelector('#btnComposerSubmit')?.addEventListener('click', submitComposer);

    // Note item actions
    hostEl.querySelectorAll('[data-note-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-note-edit');
        const note = notes.find((x) => x.id === id);
        if (note) openEditNoteDrawer(note);
      });
    });

    hostEl.querySelectorAll('[data-note-archive]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-note-archive');
        try {
          await apiPost(`/api/personal/notes/${encodeURIComponent(id)}/archive`);
          toast('已归档该条随手记', 'ok');
          await fetchNotes({ silent: true });
        } catch (err) {
          toast(err?.message || '归档失败', 'danger');
        }
      });
    });

    hostEl.querySelectorAll('[data-note-restore]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-note-restore');
        try {
          await apiPost(`/api/personal/notes/${encodeURIComponent(id)}/restore`);
          toast('已恢复到使用中列表', 'ok');
          await fetchNotes({ silent: true });
        } catch (err) {
          toast(err?.message || '恢复失败', 'danger');
        }
      });
    });

    hostEl.querySelectorAll('[data-note-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-note-delete');
        const isArchived = btn.getAttribute('data-note-archived') === '1';
        const ok = await confirmAction({
          title: isArchived ? '删除已归档随手记' : '删除随手记',
          message: isArchived
            ? '确认删除这条已归档随手记吗？删除后将无法在列表中恢复。'
            : '这条随手记仍在使用中，确定要直接删除吗？（也可先归档保留）',
          confirmLabel: '确认删除',
          danger: true,
        });
        if (!ok) return;
        try {
          const url = isArchived
            ? `/api/personal/notes/${encodeURIComponent(id)}`
            : `/api/personal/notes/${encodeURIComponent(id)}?force=1`;
          await apiDelete(url);
          toast('已删除随手记', 'ok');
          await fetchNotes({ silent: true });
        } catch (err) {
          toast(err?.message || '删除失败', 'danger');
        }
      });
    });

    hostEl.querySelectorAll('[data-note-img-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-note-img-note');
        const idx = Number(btn.getAttribute('data-note-img-idx')) || 0;
        const note = notes.find((x) => x.id === id);
        if (note && Array.isArray(note.images)) {
          openImageLightbox(note.images, idx);
        }
      });
    });
  }

  await fetchNotes();

  return () => {
    destroyed = true;
    clearTimeout(searchTimer);
  };
}
