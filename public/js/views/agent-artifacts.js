/**
 * HomeNet Hub — 📦 产物管理 (#/agent-artifacts)
 * 单屏零大滚动工作台：
 * - 分页 1：📦 产物库（Master-Detail，全站/跨频道/已解散频道产物统一检索、在线预览、下载、收藏、重命名与删除）
 * - 分页 2：🔌 外置存储协议与规则（默认归档路径模板 + local / webdav / s3 / http 目标增删改与连通测试）
 */

import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../api.js?v=20261205v8';
import { closeModal, esc, openModal, toast } from '../components.js?v=20261205v8';

const ART_ICONS = Object.freeze({
  package: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`,
  hardDrive: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/></svg>`,
  cloud: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  database: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>`,
  link: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  image: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`,
  code: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
  fileText: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>`,
  settings: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  paperclip: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
  sliders: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>`,
  download: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
  refresh: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
  plus: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>`,
  zap: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>`,
  eye: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  eyeOff: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`,
  star: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  starFilled: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
});

const PATH_PRESETS = Object.freeze([
  { id: 'room-date', label: '按频道 / 日期', tpl: '{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}' },
  { id: 'type-date', label: '按类型 / 日期', tpl: '{type}/{YYYY-MM-DD}/{title}-{shortId}.{ext}' },
  { id: 'date-room', label: '按日期 / 频道', tpl: '{YYYY-MM-DD}/{room}/{title}-{shortId}.{ext}' },
]);

const CATEGORY_TABS = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'report', label: '报告' },
  { id: 'code', label: '代码' },
  { id: 'image', label: '图片' },
  { id: 'file', label: '文件' },
  { id: 'config', label: '配置' },
]);

const PROTOCOL_META = Object.freeze({
  local: { label: '本地磁盘', tone: 'teal', icon: ART_ICONS.hardDrive },
  webdav: { label: 'WebDAV', tone: 'blue', icon: ART_ICONS.cloud },
  s3: { label: 'S3 对象存储', tone: 'indigo', icon: ART_ICONS.database },
  http: { label: 'HTTP / Webhook', tone: 'amber', icon: ART_ICONS.link },
});

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtTimeShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function categoryIcon(cat, mime = '') {
  const c = String(cat || '').toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (c === 'image' || m.startsWith('image/')) return ART_ICONS.image;
  if (c === 'code') return ART_ICONS.code;
  if (c === 'report') return ART_ICONS.fileText;
  if (c === 'config') return ART_ICONS.settings;
  return ART_ICONS.paperclip;
}

function resolveArtifactRoomLabel(art) {
  if (!art) return '未关联频道';
  const raw = String(art.roomTitle || art.roomName || '').trim();
  if (raw && !/^room[-_]/i.test(raw)) return raw;
  return art.roomDisbanded ? '原频道' : '未关联频道';
}

function isImageArtifact(art) {
  if (!art) return false;
  const m = String(art.mimeType || '').toLowerCase();
  const c = String(art.category || '').toLowerCase();
  return c === 'image' || m.startsWith('image/');
}

function copyTextSafe(text, okMsg = '已复制到剪贴板') {
  const s = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(s).then(
      () => toast(okMsg, 'ok'),
      () => toast('复制失败，请手动选中复制', 'warn')
    );
    return;
  }
  toast('当前浏览器不支持自动复制', 'warn');
}

function renderPreviewPathExample(tpl) {
  const raw = String(tpl || '{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}').trim();
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return raw
    .replace(/\{room\}/g, 'pve-ops')
    .replace(/\{type\}/g, 'report')
    .replace(/\{YYYY-MM-DD\}/g, `${yyyy}-${mm}-${dd}`)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{DD\}/g, dd)
    .replace(/\{title\}/g, 'pve-health-check')
    .replace(/\{shortId\}/g, 'a9f2c1')
    .replace(/\{ext\}/g, 'md');
}

export async function renderView(hostEl, ctx) {
  let destroyed = false;
  let activeTab = 'vault'; // 'vault' | 'storage'

  // Vault state
  let loading = true;
  let loadError = '';
  let artifacts = [];
  let stats = null;
  let filterQ = '';
  let filterRoomId = '';
  let filterCategory = 'all';
  let filterSource = 'all';
  let filterPinnedOnly = false;
  let selectedId = '';
  let detailLoading = false;
  let detailCache = new Map(); // id -> { artifact, textContent }
  let renamingId = '';
  let renamingDraft = '';
  let confirmDeleteId = '';

  // Storage & Rules state
  let targets = [];
  let rules = {
    defaultTargetId: 'local-default',
    pathTemplate: '{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}',
    autoArchiveGenerated: true,
    autoArchiveUploads: true,
    keepLocalMirror: true,
    dataArtifactsRoot: '',
    previewPath: '',
  };
  let rulesSaving = false;
  let testingTargetId = '';
  let confirmDeleteTargetId = '';
  let targetFormMode = ''; // '' | 'add' | 'edit'
  let targetFormEditingId = '';
  let targetFormBusy = false;
  let revealedSecrets = new Set();
  let targetDraft = createEmptyTargetDraft();

  function createEmptyTargetDraft(protocol = 'webdav') {
    return {
      name: '',
      protocol,
      enabled: true,
      isDefault: false,
      baseDir: '',
      endpoint: '',
      username: '',
      secret: '',
      bucket: '',
      region: 'us-east-1',
      prefix: 'homenet-artifacts',
      forcePathStyle: true,
      method: 'PUT',
      headerName: 'Authorization',
      tlsInsecure: true,
    };
  }

  function renderSecretInput({ id, name, value = '', placeholder = '' }) {
    const rev = revealedSecrets.has(id);
    return `
      <div class="ac-secret-field">
        <input
          type="text"
          class="ac-input mono ac-secret-input ${rev ? 'is-revealed' : 'ac-secret-mask'}"
          id="${esc(id)}"
          name="${esc(name)}"
          value="${esc(value)}"
          placeholder="${esc(placeholder)}"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          data-lpignore="true"
          data-1p-ignore="true"
        />
        <button
          type="button"
          class="ac-secret-eye"
          data-art-toggle-secret="${esc(id)}"
          title="${rev ? '隐藏明文' : '显示明文'}"
          aria-label="${rev ? '隐藏明文' : '显示明文'}"
        >${rev ? ART_ICONS.eyeOff : ART_ICONS.eye}</button>
      </div>
    `;
  }

  async function fetchVault({ silent = false } = {}) {
    if (!silent) {
      loading = true;
      loadError = '';
      render();
    }
    try {
      const qs = new URLSearchParams({ includeDisbanded: '1' });
      if (filterRoomId) qs.set('roomId', filterRoomId);
      if (filterCategory && filterCategory !== 'all') qs.set('category', filterCategory);
      if (filterSource && filterSource !== 'all') qs.set('source', filterSource);
      if (filterQ.trim()) qs.set('q', filterQ.trim());
      if (filterPinnedOnly) qs.set('pinned', '1');

      const data = await apiGet(`/api/agent-chat/artifacts?${qs.toString()}`);
      if (destroyed) return;
      artifacts = Array.isArray(data?.artifacts) ? data.artifacts : [];
      stats = data?.stats || null;
      if (!selectedId || !artifacts.some((a) => a.id === selectedId)) {
        selectedId = artifacts[0]?.id || '';
      }
      loading = false;
      loadError = '';
      render({ preserveFocus: silent });
      if (selectedId) {
        fetchArtifactDetail(selectedId);
      }
    } catch (err) {
      if (destroyed) return;
      loading = false;
      loadError = err?.message || '加载产物库失败';
      render();
    }
  }

  async function fetchArtifactDetail(id, { force = false } = {}) {
    if (!id) return;
    if (!force && detailCache.has(id)) return;
    detailLoading = true;
    render({ preserveFocus: true });
    try {
      const data = await apiGet(`/api/agent-chat/artifacts/${encodeURIComponent(id)}`);
      if (destroyed) return;
      if (data?.artifact) {
        const resolvedText =
          typeof data.textContent === 'string' && data.textContent.length > 0
            ? data.textContent
            : typeof data.artifact?.content === 'string' && data.artifact.content.length > 0
              ? data.artifact.content
              : null;
        detailCache.set(id, {
          artifact: data.artifact,
          textContent: resolvedText,
        });
      }
    } catch {
      // ignore preview error, metadata still visible
    } finally {
      detailLoading = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function fetchStorageAndRules() {
    try {
      const [tRes, rRes] = await Promise.all([
        apiGet('/api/agent-chat/storage-targets').catch(() => null),
        apiGet('/api/agent-chat/artifact-rules').catch(() => null),
      ]);
      if (destroyed) return;
      if (Array.isArray(tRes?.targets)) targets = tRes.targets;
      if (rRes && typeof rRes === 'object') {
        const src = rRes.rules && typeof rRes.rules === 'object' ? rRes.rules : rRes;
        rules = {
          ...rules,
          defaultTargetId: src.defaultTargetId || rules.defaultTargetId,
          pathTemplate: src.pathTemplate || rules.pathTemplate,
          autoArchiveGenerated: src.autoArchiveGenerated !== false,
          autoArchiveUploads: src.autoArchiveUploads !== false,
          keepLocalMirror: src.keepLocalMirror !== false,
          dataArtifactsRoot: src.dataArtifactsRoot || '',
          previewPath: src.previewPath || '',
        };
      }
      render({ preserveFocus: true });
    } catch {
      // ignore background fetch error
    }
  }

  async function handleSaveRules() {
    if (rulesSaving) return;
    const defEl = hostEl.querySelector('#acRuleDefaultTarget');
    const tplEl = hostEl.querySelector('#acRulePathTpl');
    const genEl = hostEl.querySelector('#acRuleAutoGen');
    const upEl = hostEl.querySelector('#acRuleAutoUp');
    const mirEl = hostEl.querySelector('#acRuleKeepMirror');
    const payload = {
      defaultTargetId: defEl?.value || rules.defaultTargetId || 'local-default',
      pathTemplate: tplEl?.value.trim() || '{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}',
      autoArchiveGenerated: Boolean(genEl?.checked),
      autoArchiveUploads: Boolean(upEl?.checked),
      keepLocalMirror: Boolean(mirEl?.checked),
    };
    rulesSaving = true;
    render({ preserveFocus: true });
    try {
      const res = await apiPut('/api/agent-chat/artifact-rules', payload);
      if (destroyed) return;
      const src = res?.rules && typeof res.rules === 'object' ? res.rules : res || payload;
      rules = { ...rules, ...payload, ...src };
      toast('产物归档规则已保存并生效', 'ok');
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存归档规则失败', 'danger');
    } finally {
      rulesSaving = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  function syncTargetDraftFromDom() {
    const map = [
      ['name', '#acTgName'],
      ['protocol', '#acTgProto'],
      ['baseDir', '#acTgBaseDir'],
      ['endpoint', '#acTgEndpoint'],
      ['username', '#acTgUser'],
      ['secret', '#acTgSecret'],
      ['bucket', '#acTgBucket'],
      ['region', '#acTgRegion'],
      ['prefix', '#acTgPrefix'],
      ['method', '#acTgMethod'],
      ['headerName', '#acTgHeaderName'],
    ];
    for (const [k, sel] of map) {
      const el = hostEl.querySelector(sel);
      if (el) targetDraft[k] = el.value;
    }
    const enEl = hostEl.querySelector('#acTgEnabled');
    const defEl = hostEl.querySelector('#acTgIsDefault');
    const tlsEl = hostEl.querySelector('#acTgTls');
    const psEl = hostEl.querySelector('#acTgPathStyle');
    if (enEl) targetDraft.enabled = Boolean(enEl.checked);
    if (defEl) targetDraft.isDefault = Boolean(defEl.checked);
    if (tlsEl) targetDraft.tlsInsecure = Boolean(tlsEl.checked);
    if (psEl) targetDraft.forcePathStyle = Boolean(psEl.checked);
  }

  async function handleSubmitTargetForm() {
    if (targetFormBusy) return;
    syncTargetDraftFromDom();
    const name = String(targetDraft.name || '').trim();
    const protocol = String(targetDraft.protocol || 'local').trim();
    if (!name) {
      toast('请填写存储目标名称', 'warn');
      return;
    }

    const config = {};
    if (protocol === 'local') {
      config.baseDir = String(targetDraft.baseDir || '').trim();
    } else if (protocol === 'webdav') {
      config.endpoint = String(targetDraft.endpoint || '').trim();
      config.username = String(targetDraft.username || '').trim();
      config.tlsInsecure = Boolean(targetDraft.tlsInsecure);
      if (!config.endpoint) {
        toast('请填写 WebDAV 地址', 'warn');
        return;
      }
    } else if (protocol === 's3') {
      config.endpoint = String(targetDraft.endpoint || '').trim();
      config.bucket = String(targetDraft.bucket || '').trim();
      config.region = String(targetDraft.region || 'us-east-1').trim();
      config.prefix = String(targetDraft.prefix || '').trim();
      config.accessKeyId = String(targetDraft.username || '').trim();
      config.forcePathStyle = Boolean(targetDraft.forcePathStyle);
      config.tlsInsecure = Boolean(targetDraft.tlsInsecure);
      if (!config.endpoint || !config.bucket) {
        toast('请填写 S3 Endpoint 与 Bucket 名称', 'warn');
        return;
      }
    } else if (protocol === 'http') {
      config.endpoint = String(targetDraft.endpoint || '').trim();
      config.method = String(targetDraft.method || 'PUT').trim();
      config.headerName = String(targetDraft.headerName || 'Authorization').trim();
      config.tlsInsecure = Boolean(targetDraft.tlsInsecure);
      if (!config.endpoint) {
        toast('请填写 HTTP / Webhook 接收地址', 'warn');
        return;
      }
    }

    const payload = {
      name,
      protocol,
      enabled: Boolean(targetDraft.enabled),
      isDefault: Boolean(targetDraft.isDefault),
      config,
      ...(String(targetDraft.secret || '').trim() ? { secret: String(targetDraft.secret).trim() } : {}),
    };

    targetFormBusy = true;
    render({ preserveFocus: false });
    try {
      if (targetFormMode === 'edit' && targetFormEditingId) {
        await apiPut(`/api/agent-chat/storage-targets/${encodeURIComponent(targetFormEditingId)}`, payload);
        toast(`已更新存储目标「${name}」`, 'ok');
      } else {
        await apiPost('/api/agent-chat/storage-targets', payload);
        toast(`已新增存储目标「${name}」`, 'ok');
      }
      if (destroyed) return;
      targetFormMode = '';
      targetFormEditingId = '';
      targetDraft = createEmptyTargetDraft();
      await fetchStorageAndRules();
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存存储目标失败', 'danger');
    } finally {
      targetFormBusy = false;
      if (!destroyed) render({ preserveFocus: false });
    }
  }

  async function handleTestTarget(id) {
    if (!id || testingTargetId) return;
    testingTargetId = id;
    render({ preserveFocus: true });
    try {
      const res = await apiPost(`/api/agent-chat/storage-targets/${encodeURIComponent(id)}/test`, {});
      if (destroyed) return;
      if (res?.ok) {
        toast(`连通成功（${res.latencyMs ?? 0}ms）· ${res.message || '协议可写'}`, 'ok');
      } else {
        toast(res?.message || res?.error || '连接测试失败', 'warn');
      }
    } catch (err) {
      if (!destroyed) toast(err?.message || '测试连接失败', 'danger');
    } finally {
      testingTargetId = '';
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleSetDefaultTarget(id) {
    if (!id) return;
    try {
      const res = await apiPut('/api/agent-chat/artifact-rules', {
        ...rules,
        defaultTargetId: id,
      });
      if (destroyed) return;
      rules = { ...rules, defaultTargetId: id, ...(res?.rules || {}) };
      toast('已设为默认产物归档目标', 'ok');
      await fetchStorageAndRules();
    } catch (err) {
      if (!destroyed) toast(err?.message || '设置默认目标失败', 'danger');
    }
  }

  async function handleDeleteTarget(id) {
    if (!id) return;
    try {
      await apiDelete(`/api/agent-chat/storage-targets/${encodeURIComponent(id)}`);
      if (destroyed) return;
      confirmDeleteTargetId = '';
      toast('已删除外置存储目标', 'ok');
      await fetchStorageAndRules();
    } catch (err) {
      if (!destroyed) toast(err?.message || '删除存储目标失败', 'danger');
    }
  }

  function openLightbox(url, title = '图片预览') {
    openModal({
      title,
      width: 780,
      contentHtml: `
        <div class="ac-lightbox-wrap">
          <img class="ac-lightbox-img" src="${esc(url)}" alt="${esc(title)}" />
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <a class="ac-btn primary sm" href="${esc(url)}?download=1" download style="text-decoration:none;">${ART_ICONS.download}<span>下载原图</span></a>
            <button type="button" class="ac-btn subtle sm" id="acLightboxClose">关闭</button>
          </div>
        </div>
      `,
      onMount(body, { close }) {
        body.querySelector('#acLightboxClose')?.addEventListener('click', () => close());
      },
    });
  }

  function renderVaultTab() {
    const roomsMap = new Map();
    const knownRooms = ctx?.store?.get?.()?.channelsList || [];
    for (const rm of knownRooms) {
      if (rm?.id) roomsMap.set(rm.id, { id: rm.id, name: rm.name || rm.id, disbanded: false });
    }
    for (const a of artifacts) {
      if (a.roomId && !roomsMap.has(a.roomId)) {
        roomsMap.set(a.roomId, {
          id: a.roomId,
          name: resolveArtifactRoomLabel(a),
          disbanded: Boolean(a.roomDisbanded),
        });
      }
    }
    const roomOpts = Array.from(roomsMap.values());

    const activeArt = artifacts.find((a) => a.id === selectedId) || artifacts[0] || null;
    const detailEntry = activeArt ? detailCache.get(activeArt.id) || null : null;
    const fullArt = detailEntry?.artifact || activeArt;
    const effectiveTextContent =
      typeof textContent === 'string' && textContent.length > 0
        ? textContent
        : typeof fullArt?.content === 'string' && fullArt.content.length > 0
          ? fullArt.content
          : null;

    const listHtml = artifacts.length
      ? artifacts
          .map((a) => {
            const isSel = activeArt && a.id === activeArt.id;
            const pMeta = PROTOCOL_META[a.protocol] || PROTOCOL_META.local;
            return `
              <button
                type="button"
                class="ac-art-list-item ${isSel ? 'active' : ''}"
                data-art-select="${esc(a.id)}"
              >
                <span class="ac-art-list-ic">${categoryIcon(a.category, a.mimeType)}</span>
                <div class="ac-art-list-main">
                  <div class="ac-art-list-top">
                    <span class="ac-art-list-title">${esc(a.title || a.filename || a.id)}</span>
                    ${a.pinned ? `<span class="ac-art-star" title="已收藏">${ART_ICONS.starFilled}</span>` : ''}
                  </div>
                  <div class="ac-art-list-meta">
                    <span class="ac-pill ${pMeta.tone}">${esc(pMeta.label)}</span>
                    ${
                      a.roomDisbanded
                        ? `<span class="ac-hash-label is-muted" title="原频道已解散，产物完整保留"><span class="ac-hash-sym">#</span><span class="ac-hash-txt">${esc(resolveArtifactRoomLabel(a))} · 已解散</span></span>`
                        : a.roomTitle || a.roomName
                          ? `<span class="ac-hash-label"><span class="ac-hash-sym">#</span><span class="ac-hash-txt">${esc(resolveArtifactRoomLabel(a))}</span></span>`
                          : ''
                    }
                    <span class="mono">${esc(fmtBytes(a.sizeBytes))}</span>
                  </div>
                  ${
                    a.storagePath
                      ? `<div class="ac-art-list-path mono" title="${esc(a.storagePath)}">${esc(a.storagePath)}</div>`
                      : ''
                  }
                </div>
              </button>
            `;
          })
          .join('')
      : `<div class="ac-roles-list-empty">${loading ? '正在加载产物…' : '暂无符合条件的产物'}</div>`;

    let previewHtml = `<div class="ac-roles-editor-empty">请从左侧选择一件产物查看在线预览与元数据</div>`;
    if (fullArt) {
      const pMeta = PROTOCOL_META[fullArt.protocol] || PROTOCOL_META.local;
      const contentUrl = fullArt.previewUrl || `/api/agent-chat/artifacts/${encodeURIComponent(fullArt.id)}/content`;
      const downloadUrl = `${contentUrl}${contentUrl.includes('?') ? '&' : '?'}download=1`;
      const isImg = isImageArtifact(fullArt);
      const isRenaming = renamingId === fullArt.id;
      const isDeleting = confirmDeleteId === fullArt.id;

      let mediaPreviewHtml = '';
      if (isImg) {
        mediaPreviewHtml = `
          <div class="ac-art-img-stage">
            <img
              class="ac-art-preview-img"
              src="${esc(contentUrl)}"
              alt="${esc(fullArt.title || fullArt.filename || '图片产物')}"
              data-art-lightbox="${esc(contentUrl)}"
              data-art-lightbox-title="${esc(fullArt.title || fullArt.filename || '图片预览')}"
              title="点击查看大图"
            />
          </div>
        `;
      } else if (detailLoading && effectiveTextContent === null) {
        mediaPreviewHtml = `<div class="ac-art-preview-empty">正在加载文件内容预览…</div>`;
      } else if (typeof effectiveTextContent === 'string' && effectiveTextContent.length > 0) {
        mediaPreviewHtml = `<pre class="ac-code ac-art-code-preview">${esc(effectiveTextContent)}</pre>`;
      } else {
        mediaPreviewHtml = `
          <div class="ac-art-preview-empty">
            <div style="margin-bottom:8px;opacity:0.7;">${categoryIcon(fullArt.category, fullArt.mimeType)}</div>
            <div style="font-weight:700;color:var(--text-primary);">${esc(fullArt.filename || fullArt.title || '二进制文件')}</div>
            <div class="mono" style="font-size:11px;margin-top:3px;">${esc(fullArt.mimeType || 'application/octet-stream')} · ${esc(fmtBytes(fullArt.sizeBytes))}</div>
            <a class="ac-btn primary sm" href="${esc(downloadUrl)}" download style="text-decoration:none;margin-top:10px;">${ART_ICONS.download}<span>下载原文件查看</span></a>
          </div>
        `;
      }

      previewHtml = `
        <div class="ac-art-detail-head">
          <div class="ac-art-detail-title-col">
            ${
              isRenaming
                ? `
              <div style="display:flex;align-items:center;gap:6px;flex:1;">
                <input class="ac-input" id="acArtRenameInput" value="${esc(renamingDraft)}" maxlength="120" style="height:28px;font-size:12.5px;" />
                <button type="button" class="ac-btn primary sm" id="acBtnArtRenameSave">保存</button>
                <button type="button" class="ac-btn subtle sm" id="acBtnArtRenameCancel">取消</button>
              </div>
            `
                : `
              <div class="ac-art-detail-title">
                <span class="ac-title-with-ico">${categoryIcon(fullArt.category, fullArt.mimeType)}<strong>${esc(fullArt.title || fullArt.filename || fullArt.id)}</strong></span>
                <span class="ac-pill ${pMeta.tone} ac-title-with-ico">${pMeta.icon}<span>${esc(pMeta.label)}</span></span>
                ${fullArt.roomDisbanded ? '<span class="ac-pill">原频道已解散</span>' : ''}
              </div>
            `
            }
            <div class="ac-art-detail-sub mono">
              <span>${esc(fullArt.filename || '')}</span>
              <span>· ${esc(fmtBytes(fullArt.sizeBytes))}</span>
              <span>· ${esc(fmtTimeShort(fullArt.createdAt))}</span>
            </div>
          </div>

          <div class="ac-art-detail-actions">
            <a class="ac-btn primary sm" href="${esc(downloadUrl)}" download style="text-decoration:none;">${ART_ICONS.download}<span>下载</span></a>
            <button type="button" class="ac-btn subtle sm" data-art-copy-path="${esc(fullArt.storagePath || '')}">复制路径</button>
            <button type="button" class="ac-btn ${fullArt.pinned ? 'warn' : 'subtle'} sm" data-art-pin="${esc(fullArt.id)}" data-next-pin="${fullArt.pinned ? '0' : '1'}">${fullArt.pinned ? `${ART_ICONS.starFilled}<span>已收藏</span>` : `${ART_ICONS.star}<span>收藏</span>`}</button>
            <button type="button" class="ac-btn subtle sm" data-art-rename-start="${esc(fullArt.id)}" data-cur-title="${esc(fullArt.title || fullArt.filename || '')}">重命名</button>
            ${
              isDeleting
                ? `
              <span class="ac-gw-del-confirm">
                <button type="button" class="ac-btn danger sm" data-art-del-confirm="${esc(fullArt.id)}" data-keep-file="0">删索引+文件</button>
                <button type="button" class="ac-btn subtle sm" data-art-del-confirm="${esc(fullArt.id)}" data-keep-file="1">仅删索引</button>
                <button type="button" class="ac-btn subtle sm" data-art-del-cancel="1">取消</button>
              </span>
            `
                : `<button type="button" class="ac-btn danger sm" data-art-del-ask="${esc(fullArt.id)}">删除</button>`
            }
          </div>
        </div>

        <div class="ac-art-meta-strip">
          <div class="ac-art-meta-item">
            <span class="ac-art-meta-k">落盘路径</span>
            <span class="ac-art-meta-v mono" title="${esc(fullArt.storagePath || '')}">${esc(fullArt.storagePath || '—')}</span>
          </div>
          <div class="ac-art-meta-item">
            <span class="ac-art-meta-k">来源 / 频道</span>
            <span class="ac-art-meta-v">${fullArt.source === 'upload' ? '用户上传' : 'AI 生成'} · ${esc(resolveArtifactRoomLabel(fullArt))}${fullArt.roomDisbanded ? '（已解散）' : ''}</span>
          </div>
          <div class="ac-art-meta-item">
            <span class="ac-art-meta-k">SHA-256</span>
            <span class="ac-art-meta-v mono">${esc(fullArt.sha256 ? String(fullArt.sha256).slice(0, 16) : '—')}</span>
          </div>
        </div>

        <div class="ac-art-preview-body">
          ${mediaPreviewHtml}
        </div>
      `;
    }

    return `
      <div class="ac-art-filters">
        <input
          type="text"
          class="ac-input ac-art-search"
          id="acArtSearch"
          name="homenet_art_search_q"
          autocomplete="off"
          value="${esc(filterQ)}"
          placeholder="搜索产物标题、文件名或路径…"
        />
        <select class="ac-input ac-compact-select" data-native-select="true" id="acArtRoomFilter" style="width:154px;">
          <option value="">全部频道（含已解散）</option>
          ${roomOpts
            .map(
              (rm) =>
                `<option value="${esc(rm.id)}" ${filterRoomId === rm.id ? 'selected' : ''}>${esc(rm.name)}${rm.disbanded ? ' (原频道已解散)' : ''}</option>`
            )
            .join('')}
        </select>
        <div class="ac-seg" role="group" aria-label="产物分类">
          ${CATEGORY_TABS.map(
            (c) =>
              `<button type="button" class="ac-seg-btn ${filterCategory === c.id ? 'active' : ''}" data-art-cat="${esc(c.id)}">${esc(c.label)}</button>`
          ).join('')}
        </div>
        <select class="ac-input ac-compact-select" data-native-select="true" id="acArtSourceFilter" style="width:104px;">
          <option value="all" ${filterSource === 'all' ? 'selected' : ''}>全部来源</option>
          <option value="generated" ${filterSource === 'generated' ? 'selected' : ''}>AI 生成</option>
          <option value="upload" ${filterSource === 'upload' ? 'selected' : ''}>用户上传</option>
        </select>
        <button type="button" class="ac-btn ${filterPinnedOnly ? 'warn' : 'subtle'} sm" id="acArtPinnedOnly">${filterPinnedOnly ? `${ART_ICONS.starFilled}<span>仅看收藏</span>` : `${ART_ICONS.star}<span>仅看收藏</span>`}</button>
        <button type="button" class="ac-btn subtle sm" id="acBtnArtRefresh">${ART_ICONS.refresh}<span>刷新</span></button>
      </div>

      <div class="ac-art-md">
        <aside class="ac-pane ac-art-list-pane" aria-label="产物列表">
          <div class="ac-art-list-scroll" id="acArtListScroll">
            ${listHtml}
          </div>
        </aside>

        <section class="ac-pane ac-art-preview-pane" aria-label="产物预览与管理">
          ${previewHtml}
        </section>
      </div>
    `;
  }

  function renderStorageTab() {
    const previewPath = renderPreviewPathExample(rules.pathTemplate);
    const p = targetDraft.protocol || 'local';

    const targetFormHtml = targetFormMode
      ? `
        <div class="ac-tg-form" id="acTgFormBox">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:12.5px;">${targetFormMode === 'edit' ? '编辑存储目标' : '新增外置存储目标'}</strong>
            <button type="button" class="ac-btn subtle sm" id="acBtnTgCancel">取消</button>
          </div>
          <div class="ac-re-row-2">
            <div>
              <label class="ac-field-label" for="acTgName">目标名称 *</label>
              <input class="ac-input" id="acTgName" name="homenet_tg_name" autocomplete="off" value="${esc(targetDraft.name)}" placeholder="例如：群晖 WebDAV" />
            </div>
            <div>
              <label class="ac-field-label" for="acTgProto">存储协议</label>
              <select class="ac-input" id="acTgProto">
                <option value="local" ${p === 'local' ? 'selected' : ''}>本地磁盘目录 (local)</option>
                <option value="webdav" ${p === 'webdav' ? 'selected' : ''}>WebDAV (NAS / Alist / Nextcloud)</option>
                <option value="s3" ${p === 's3' ? 'selected' : ''}>S3 兼容对象存储 (MinIO / R2 / OSS)</option>
                <option value="http" ${p === 'http' ? 'selected' : ''}>自定义外置 HTTP / Webhook</option>
              </select>
            </div>
          </div>
          ${
            p === 'local'
              ? `
            <div>
              <label class="ac-field-label" for="acTgBaseDir">本地落盘目录路径</label>
              <input class="ac-input mono" id="acTgBaseDir" name="homenet_tg_basedir" autocomplete="off" spellcheck="false" value="${esc(targetDraft.baseDir)}" placeholder="/data/artifacts（留空使用默认目录）" />
            </div>
          `
              : p === 'webdav'
                ? `
            <div>
              <label class="ac-field-label" for="acTgEndpoint">WebDAV 服务地址 *</label>
              <input class="ac-input mono" id="acTgEndpoint" name="homenet_endpoint_addr_noautofill_dav" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.endpoint)}" placeholder="https://192.168.31.10:5006/homenet-artifacts" />
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgUser">账号 (可选)</label>
                <input class="ac-input mono" id="acTgUser" name="homenet_tg_dav_account" autocomplete="off" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.username)}" placeholder="dav-user" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgSecret">密码 / 应用令牌</label>
                ${renderSecretInput({ id: 'acTgSecret', name: 'homenet_tg_dav_secret', value: targetDraft.secret, placeholder: targetFormMode === 'edit' ? '留空保持原密钥不变' : '输入 WebDAV 密码或 Token' })}
              </div>
            </div>
          `
                : p === 's3'
                  ? `
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgEndpoint">S3 Endpoint *</label>
                <input class="ac-input mono" id="acTgEndpoint" name="homenet_endpoint_addr_noautofill_s3" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.endpoint)}" placeholder="https://s3.home.lan:9000" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgBucket">Bucket 名称 *</label>
                <input class="ac-input mono" id="acTgBucket" name="homenet_tg_s3_bucket" autocomplete="off" value="${esc(targetDraft.bucket)}" placeholder="homenet-artifacts" />
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgUser">Access Key ID</label>
                <input class="ac-input mono" id="acTgUser" name="homenet_tg_s3_ak" autocomplete="off" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.username)}" placeholder="AKIA..." />
              </div>
              <div>
                <label class="ac-field-label" for="acTgSecret">Secret Access Key</label>
                ${renderSecretInput({ id: 'acTgSecret', name: 'homenet_tg_s3_sk', value: targetDraft.secret, placeholder: targetFormMode === 'edit' ? '留空保持原密钥不变' : '输入 S3 Secret Key' })}
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgRegion">Region</label>
                <input class="ac-input mono" id="acTgRegion" autocomplete="off" value="${esc(targetDraft.region || 'us-east-1')}" placeholder="us-east-1" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgPrefix">对象前缀 (可选)</label>
                <input class="ac-input mono" id="acTgPrefix" autocomplete="off" value="${esc(targetDraft.prefix)}" placeholder="homenet-artifacts" />
              </div>
            </div>
          `
                  : `
            <div>
              <label class="ac-field-label" for="acTgEndpoint">HTTP / Webhook 接收地址 *</label>
              <input class="ac-input mono" id="acTgEndpoint" name="homenet_endpoint_addr_noautofill_http" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.endpoint)}" placeholder="https://192.168.31.12:8090/upload/{path}" />
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgHeaderName">鉴权 Header 名</label>
                <input class="ac-input mono" id="acTgHeaderName" autocomplete="off" value="${esc(targetDraft.headerName || 'Authorization')}" placeholder="Authorization / X-API-Key" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgSecret">Bearer Token / API Key</label>
                ${renderSecretInput({ id: 'acTgSecret', name: 'homenet_tg_http_secret', value: targetDraft.secret, placeholder: targetFormMode === 'edit' ? '留空保持原密钥不变' : '输入鉴权凭据' })}
              </div>
            </div>
          `
          }
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:4px;">
            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
              <label class="ac-inline-chk"><input type="checkbox" id="acTgEnabled" ${targetDraft.enabled ? 'checked' : ''} /><span>启用</span></label>
              <label class="ac-inline-chk"><input type="checkbox" id="acTgIsDefault" ${targetDraft.isDefault ? 'checked' : ''} /><span>设为默认目标</span></label>
              ${p !== 'local' ? `<label class="ac-inline-chk"><input type="checkbox" id="acTgTls" ${targetDraft.tlsInsecure !== false ? 'checked' : ''} /><span>信任自签证书</span></label>` : ''}
            </div>
            <button type="button" class="ac-btn primary sm" id="acBtnTgSave" ${targetFormBusy ? 'disabled' : ''}>${targetFormBusy ? '保存中…' : '保存目标'}</button>
          </div>
        </div>
      `
      : '';

    return `
      <div class="ac-storage-grid">
        <!-- Left: Default Archive Rules -->
        <section class="ac-pane ac-storage-pane">
          <div class="ac-engine-card-head">
            <div class="ac-engine-card-title ac-title-with-ico">${ART_ICONS.sliders}<span>默认归档规则与目录模板</span></div>
            <button type="button" class="ac-btn primary sm" id="acBtnSaveArtRules" ${rulesSaving ? 'disabled' : ''}>${rulesSaving ? '保存中…' : '保存归档规则'}</button>
          </div>

          <div class="ac-engine-fields">
            <div>
              <label class="ac-field-label" for="acRuleDefaultTarget">默认落盘存储目标</label>
              <select class="ac-input" id="acRuleDefaultTarget">
                ${
                  targets.length
                    ? targets
                        .map(
                          (t) =>
                            `<option value="${esc(t.id)}" ${rules.defaultTargetId === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(t.protocol)})</option>`
                        )
                        .join('')
                    : `<option value="local-default">本地默认产物目录 (local)</option>`
                }
              </select>
            </div>

            <div>
              <label class="ac-field-label" for="acRulePathTpl">落盘路径模板</label>
              <div class="ac-gw-tpl-row" style="margin-bottom:6px;">
                ${PATH_PRESETS.map(
                  (pr) =>
                    `<button type="button" class="ac-gw-tpl-btn" data-art-path-preset="${esc(pr.tpl)}">${esc(pr.label)}</button>`
                ).join('')}
              </div>
              <input
                type="text"
                class="ac-input mono"
                id="acRulePathTpl"
                name="homenet_rule_path_tpl"
                autocomplete="off"
                spellcheck="false"
                value="${esc(rules.pathTemplate)}"
              />
              <div class="ac-rule-preview mono" id="acRulePathPreview">
                示例落盘：${esc(previewPath)}
              </div>
            </div>

            <div class="ac-rule-toggles">
              <label class="ac-rd-switch-row is-compact">
                <input type="checkbox" id="acRuleAutoGen" ${rules.autoArchiveGenerated ? 'checked' : ''} />
                <span>自动归档 AI 生成的报告 / 代码 / 配置产物</span>
              </label>
              <label class="ac-rd-switch-row is-compact">
                <input type="checkbox" id="acRuleAutoUp" ${rules.autoArchiveUploads ? 'checked' : ''} />
                <span>自动归档聊天室与小黑抽屉上传的图片与文件</span>
              </label>
              <label class="ac-rd-switch-row is-compact">
                <input type="checkbox" id="acRuleKeepMirror" ${rules.keepLocalMirror ? 'checked' : ''} />
                <span>写入外置存储时保留本地磁盘镜像（离线仍可秒开预览）</span>
              </label>
            </div>
          </div>

          ${
            rules.dataArtifactsRoot
              ? `<div class="ac-engine-card-foot"><span class="mono ac-engine-foot-hint">本地根目录：${esc(rules.dataArtifactsRoot)}</span></div>`
              : ''
          }
        </section>

        <!-- Right: External Storage Protocol Targets -->
        <section class="ac-pane ac-storage-pane">
          <div class="ac-engine-card-head">
            <div class="ac-engine-card-title ac-title-with-ico">${ART_ICONS.hardDrive}<span>外置存储协议目标 (${targets.length})</span></div>
            <button type="button" class="ac-btn primary sm" id="acBtnAddTarget">${targetFormMode === 'add' ? '收起表单' : `${ART_ICONS.plus}<span>新增目标</span>`}</button>
          </div>

          ${targetFormHtml}

          <div class="ac-tg-list">
            ${
              targets.length
                ? targets
                    .map((t) => {
                      const pMeta = PROTOCOL_META[t.protocol] || PROTOCOL_META.local;
                      const isDef = rules.defaultTargetId === t.id || Boolean(t.isDefault);
                      const isDel = confirmDeleteTargetId === t.id;
                      const isTesting = testingTargetId === t.id;
                      const summaryLoc = t.config?.endpoint || t.config?.baseDir || '默认产物目录';
                      return `
                        <div class="ac-tg-card ${isDef ? 'is-default' : ''}">
                          <div class="ac-tg-top">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                              <strong class="ac-title-with-ico" style="font-size:12.5px;">${pMeta.icon}<span>${esc(t.name)}</span></strong>
                              <span class="ac-pill ${pMeta.tone}">${esc(pMeta.label)}</span>
                              ${isDef ? '<span class="ac-pill ok">默认落盘</span>' : ''}
                              ${t.enabled === false ? '<span class="ac-pill">已停用</span>' : ''}
                              ${t.hasSecret ? '<span class="ac-pill indigo">已配密钥</span>' : ''}
                            </div>
                          </div>
                          <div class="ac-tg-loc mono" title="${esc(summaryLoc)}">${esc(summaryLoc)}${t.config?.bucket ? ` / ${esc(t.config.bucket)}` : ''}</div>
                          <div class="ac-tg-actions">
                            <button type="button" class="ac-btn subtle sm" data-tg-test="${esc(t.id)}" ${isTesting ? 'disabled' : ''}>${isTesting ? '测试中…' : `${ART_ICONS.zap}<span>测试连接</span>`}</button>
                            ${!isDef ? `<button type="button" class="ac-btn subtle sm" data-tg-default="${esc(t.id)}">设为默认</button>` : ''}
                            <button type="button" class="ac-btn subtle sm" data-tg-edit="${esc(t.id)}">编辑</button>
                            ${
                              !t.builtin && t.id !== 'local-default'
                                ? isDel
                                  ? `
                                <span class="ac-gw-del-confirm">
                                  <button type="button" class="ac-btn danger sm" data-tg-del-confirm="${esc(t.id)}">确认删除</button>
                                  <button type="button" class="ac-btn subtle sm" data-tg-del-cancel="1">取消</button>
                                </span>
                              `
                                  : `<button type="button" class="ac-btn danger sm" data-tg-del-ask="${esc(t.id)}">删除</button>`
                                : ''
                            }
                          </div>
                        </div>
                      `;
                    })
                    .join('')
                : `<div class="ac-roles-list-empty">暂无存储目标配置</div>`
            }
          </div>
        </section>
      </div>
    `;
  }

  function bindEvents() {
    hostEl.querySelectorAll('[data-art-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-art-tab') || 'vault';
        activeTab = next === 'storage' ? 'storage' : 'vault';
        if (activeTab === 'storage') {
          fetchStorageAndRules();
        }
        render({ preserveFocus: false });
      });
    });

    hostEl.querySelector('#acArtSearch')?.addEventListener('input', (e) => {
      filterQ = e.target.value;
      fetchVault({ silent: true });
    });

    hostEl.querySelector('#acArtRoomFilter')?.addEventListener('change', (e) => {
      filterRoomId = e.target.value || '';
      fetchVault({ silent: true });
    });

    hostEl.querySelectorAll('[data-art-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterCategory = btn.getAttribute('data-art-cat') || 'all';
        fetchVault({ silent: true });
      });
    });

    hostEl.querySelector('#acArtSourceFilter')?.addEventListener('change', (e) => {
      filterSource = e.target.value || 'all';
      fetchVault({ silent: true });
    });

    hostEl.querySelector('#acArtPinnedOnly')?.addEventListener('click', () => {
      filterPinnedOnly = !filterPinnedOnly;
      fetchVault({ silent: true });
    });

    hostEl.querySelector('#acBtnArtRefresh')?.addEventListener('click', () => {
      detailCache.clear();
      fetchVault({ silent: false });
    });

    hostEl.querySelectorAll('[data-art-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-art-select') || '';
        if (!id || id === selectedId) return;
        selectedId = id;
        renamingId = '';
        confirmDeleteId = '';
        render({ preserveFocus: true });
        fetchArtifactDetail(id);
      });
    });

    hostEl.querySelectorAll('[data-art-lightbox]').forEach((img) => {
      img.addEventListener('click', () => {
        openLightbox(
          img.getAttribute('data-art-lightbox') || '',
          img.getAttribute('data-art-lightbox-title') || '图片预览'
        );
      });
    });

    hostEl.querySelectorAll('[data-art-copy-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        copyTextSafe(btn.getAttribute('data-art-copy-path') || '', '已复制产物落盘路径');
      });
    });

    hostEl.querySelectorAll('[data-art-pin]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-art-pin') || '';
        const nextPin = btn.getAttribute('data-next-pin') === '1';
        try {
          const res = await apiPatch(`/api/agent-chat/artifacts/${encodeURIComponent(id)}`, { pinned: nextPin });
          if (destroyed) return;
          const updated = res?.artifact || null;
          artifacts = artifacts.map((a) => (a.id === id ? { ...a, ...(updated || {}), pinned: nextPin } : a));
          if (detailCache.has(id)) {
            const cur = detailCache.get(id);
            detailCache.set(id, { ...cur, artifact: { ...cur.artifact, ...(updated || {}), pinned: nextPin } });
          }
          toast(nextPin ? '已收藏产物' : '已取消收藏', 'ok');
          render({ preserveFocus: true });
        } catch (err) {
          toast(err?.message || '更新收藏状态失败', 'danger');
        }
      });
    });

    hostEl.querySelectorAll('[data-art-rename-start]').forEach((btn) => {
      btn.addEventListener('click', () => {
        renamingId = btn.getAttribute('data-art-rename-start') || '';
        renamingDraft = btn.getAttribute('data-cur-title') || '';
        render({ preserveFocus: false });
        hostEl.querySelector('#acArtRenameInput')?.focus();
      });
    });

    hostEl.querySelector('#acBtnArtRenameCancel')?.addEventListener('click', () => {
      renamingId = '';
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acBtnArtRenameSave')?.addEventListener('click', async () => {
      const id = renamingId;
      const nextTitle = hostEl.querySelector('#acArtRenameInput')?.value.trim() || '';
      if (!id || !nextTitle) return;
      try {
        const res = await apiPatch(`/api/agent-chat/artifacts/${encodeURIComponent(id)}`, { title: nextTitle });
        if (destroyed) return;
        const updated = res?.artifact || { title: nextTitle };
        artifacts = artifacts.map((a) => (a.id === id ? { ...a, ...updated, title: nextTitle } : a));
        if (detailCache.has(id)) {
          const cur = detailCache.get(id);
          detailCache.set(id, { ...cur, artifact: { ...cur.artifact, ...updated, title: nextTitle } });
        }
        renamingId = '';
        toast('产物标题已更新', 'ok');
        render({ preserveFocus: false });
      } catch (err) {
        toast(err?.message || '重命名产物失败', 'danger');
      }
    });

    hostEl.querySelectorAll('[data-art-del-ask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        confirmDeleteId = btn.getAttribute('data-art-del-ask') || '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-art-del-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        confirmDeleteId = '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-art-del-confirm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-art-del-confirm') || '';
        const keepFile = btn.getAttribute('data-keep-file') === '1';
        try {
          await apiDelete(`/api/agent-chat/artifacts/${encodeURIComponent(id)}${keepFile ? '?keepFile=1' : ''}`);
          if (destroyed) return;
          confirmDeleteId = '';
          detailCache.delete(id);
          artifacts = artifacts.filter((a) => a.id !== id);
          selectedId = artifacts[0]?.id || '';
          toast(keepFile ? '已移除产物索引（原文件保留）' : '已删除产物及存储文件', 'ok');
          render({ preserveFocus: false });
          if (selectedId) fetchArtifactDetail(selectedId);
        } catch (err) {
          toast(err?.message || '删除产物失败', 'danger');
        }
      });
    });

    // Storage & Rules events
    hostEl.querySelectorAll('[data-art-toggle-secret]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-art-toggle-secret') || '';
        const inp = hostEl.querySelector(`#${CSS.escape(id)}`);
        if (!inp) return;
        const nextRev = !revealedSecrets.has(id);
        if (nextRev) revealedSecrets.add(id);
        else revealedSecrets.delete(id);
        inp.classList.toggle('is-revealed', nextRev);
        inp.classList.toggle('ac-secret-mask', !nextRev);
        btn.innerHTML = nextRev ? ART_ICONS.eyeOff : ART_ICONS.eye;
      });
    });

    hostEl.querySelectorAll('[data-art-path-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = btn.getAttribute('data-art-path-preset') || '';
        rules.pathTemplate = tpl;
        const inp = hostEl.querySelector('#acRulePathTpl');
        if (inp) inp.value = tpl;
        const prev = hostEl.querySelector('#acRulePathPreview');
        if (prev) prev.textContent = `示例落盘：${renderPreviewPathExample(tpl)}`;
      });
    });

    hostEl.querySelector('#acRulePathTpl')?.addEventListener('input', (e) => {
      rules.pathTemplate = e.target.value;
      const prev = hostEl.querySelector('#acRulePathPreview');
      if (prev) prev.textContent = `示例落盘：${renderPreviewPathExample(e.target.value)}`;
    });

    hostEl.querySelector('#acBtnSaveArtRules')?.addEventListener('click', handleSaveRules);

    hostEl.querySelector('#acBtnAddTarget')?.addEventListener('click', () => {
      if (targetFormMode === 'add') {
        targetFormMode = '';
      } else {
        targetFormMode = 'add';
        targetFormEditingId = '';
        targetDraft = createEmptyTargetDraft('webdav');
      }
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acBtnTgCancel')?.addEventListener('click', () => {
      targetFormMode = '';
      targetFormEditingId = '';
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acTgProto')?.addEventListener('change', (e) => {
      syncTargetDraftFromDom();
      targetDraft.protocol = e.target.value || 'local';
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acBtnTgSave')?.addEventListener('click', handleSubmitTargetForm);

    hostEl.querySelectorAll('[data-tg-test]').forEach((btn) => {
      btn.addEventListener('click', () => handleTestTarget(btn.getAttribute('data-tg-test') || ''));
    });

    hostEl.querySelectorAll('[data-tg-default]').forEach((btn) => {
      btn.addEventListener('click', () => handleSetDefaultTarget(btn.getAttribute('data-tg-default') || ''));
    });

    hostEl.querySelectorAll('[data-tg-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-tg-edit') || '';
        const t = targets.find((x) => x.id === id);
        if (!t) return;
        targetFormMode = 'edit';
        targetFormEditingId = t.id;
        targetDraft = {
          name: t.name || '',
          protocol: t.protocol || 'local',
          enabled: t.enabled !== false,
          isDefault: Boolean(t.isDefault || rules.defaultTargetId === t.id),
          baseDir: t.config?.baseDir || '',
          endpoint: t.config?.endpoint || '',
          username: t.config?.username || t.config?.accessKeyId || '',
          secret: '',
          bucket: t.config?.bucket || '',
          region: t.config?.region || 'us-east-1',
          prefix: t.config?.prefix || '',
          forcePathStyle: t.config?.forcePathStyle !== false,
          method: t.config?.method || 'PUT',
          headerName: t.config?.headerName || 'Authorization',
          tlsInsecure: t.config?.tlsInsecure !== false,
        };
        render({ preserveFocus: false });
      });
    });

    hostEl.querySelectorAll('[data-tg-del-ask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        confirmDeleteTargetId = btn.getAttribute('data-tg-del-ask') || '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-tg-del-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        confirmDeleteTargetId = '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-tg-del-confirm]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteTarget(btn.getAttribute('data-tg-del-confirm') || ''));
    });
  }

  function render({ preserveFocus = false } = {}) {
    if (destroyed) return;
    const activeEl = document.activeElement;
    const prevId =
      preserveFocus && activeEl && hostEl.contains(activeEl) && activeEl.id && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
        ? activeEl.id
        : null;
    const prevSel = prevId && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const prevListScroll = hostEl.querySelector('#acArtListScroll')?.scrollTop ?? null;

    if (loadError && !artifacts.length && activeTab === 'vault') {
      hostEl.innerHTML = `
        <div class="ac-root ac-root-page">
          <div class="ac-pane" style="padding:36px;text-align:center;gap:12px;align-items:center;">
            <div style="font-size:14px;font-weight:700;color:var(--danger-text);">${esc(loadError)}</div>
            <button type="button" class="ac-btn primary" id="acBtnArtRetry">重试加载</button>
          </div>
        </div>
      `;
      hostEl.querySelector('#acBtnArtRetry')?.addEventListener('click', () => fetchVault());
      return;
    }

    const totalCount = Number(stats?.total ?? artifacts.length);
    hostEl.innerHTML = `
      <div class="ac-root ac-root-page">
        <div class="ac-artifacts-hub">
          <div class="ac-head-bar ac-artifacts-subbar">
            <div class="ac-head-left">
              <div class="ac-seg" role="tablist" aria-label="产物管理分页">
                <button type="button" class="ac-seg-btn ${activeTab === 'vault' ? 'active' : ''}" data-art-tab="vault">
                  ${ART_ICONS.package}
                  <span>产物库</span>
                  <span class="ac-tab-count mono">${totalCount}</span>
                </button>
                <button type="button" class="ac-seg-btn ${activeTab === 'storage' ? 'active' : ''}" data-art-tab="storage">
                  ${ART_ICONS.hardDrive}
                  <span>外置存储协议与规则</span>
                  <span class="ac-tab-count mono">${targets.length || 1}</span>
                </button>
              </div>
            </div>
            <div class="ac-head-right">
              ${
                stats?.totalBytes
                  ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">累计 ${esc(fmtBytes(stats.totalBytes))}</span>`
                  : ''
              }
            </div>
          </div>

          <div class="ac-tab-panel-anim">
            ${activeTab === 'vault' ? renderVaultTab() : renderStorageTab()}
          </div>
        </div>
      </div>
    `;

    bindEvents();

    const nextListScroll = hostEl.querySelector('#acArtListScroll');
    if (nextListScroll && prevListScroll !== null) nextListScroll.scrollTop = prevListScroll;

    if (prevId) {
      const el = hostEl.querySelector(`#${CSS.escape(prevId)}`);
      if (el) {
        el.focus();
        if (typeof prevSel === 'number' && typeof el.setSelectionRange === 'function') {
          try {
            el.setSelectionRange(prevSel, prevSel);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  await Promise.all([fetchVault({ silent: false }), fetchStorageAndRules()]);

  return () => {
    destroyed = true;
    closeModal();
  };
}
