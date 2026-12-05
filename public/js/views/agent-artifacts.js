/**
 * Kuro Hub — 📦 产物管理 (#/agent-artifacts)
 * 全视口高密度工作台：
 * - 分页 1：📦 产物库（角色 & 对话双向联动、时间流/按角色/按对话分组、HTML 沙箱 / Markdown / 代码 / 图片富预览、一键回跳原消息、导出为笔记）
 * - 分页 2：🗄️ 存储与定时清理（本地/挂载目录健康度、子目录路径模板与变量芯片、自动清理策略 + 预演/立即执行、local/webdav/s3/http 存储目标管理）
 */

import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../api.js?v=20261205v9';
import { closeModal, esc, openModal, toast } from '../components.js?v=20261205v9';
import {
  renderRoleAvatar,
  bindAvatarImageFallback,
  renderMarkdownLite,
} from './agent-chat.js?v=20261206v36';

const ART_ICONS = Object.freeze({
  package: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`,
  hardDrive: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/></svg>`,
  cloud: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  database: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>`,
  link: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  globe: `<svg class="ac-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`,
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
  copy: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  externalLink: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
  messageSquare: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  book: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`,
  trash: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
  clock: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  monitor: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>`,
  smartphone: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg>`,
  folder: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
  sparkles: `<svg class="ac-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>`,
  check: `<svg class="ac-ico" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 9.8 17.5 19.5 7"/></svg>`,
});

const DEFAULT_PATH_TEMPLATE = '{role}/{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}';

const PATH_PRESETS = Object.freeze([
  { id: 'role-room-date', label: '角色 / 对话 / 日期', tpl: '{role}/{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}' },
  { id: 'room-date', label: '对话 / 日期', tpl: '{room}/{YYYY-MM-DD}/{title}-{shortId}.{ext}' },
  { id: 'cat-date', label: '分类 / 日期', tpl: '{category}/{YYYY-MM-DD}/{title}-{shortId}.{ext}' },
  { id: 'date-role', label: '日期 / 角色', tpl: '{YYYY-MM-DD}/{role}/{title}-{shortId}.{ext}' },
]);

const PATH_VAR_CHIPS = Object.freeze([
  { token: '{role}', hint: '角色名' },
  { token: '{room}', hint: '对话/频道' },
  { token: '{YYYY-MM-DD}', hint: '日期' },
  { token: '{category}', hint: '分类' },
  { token: '{title}', hint: '标题' },
  { token: '{shortId}', hint: '短ID' },
  { token: '{ext}', hint: '扩展名' },
]);

const RETENTION_PRESETS = Object.freeze([
  { days: 7, label: '7天' },
  { days: 14, label: '14天' },
  { days: 30, label: '30天 (默认)' },
  { days: 90, label: '90天' },
]);

const CATEGORY_TABS = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'html', label: 'HTML 页面' },
  { id: 'report', label: '报告' },
  { id: 'code', label: '代码' },
  { id: 'image', label: '图片' },
  { id: 'config', label: '配置' },
  { id: 'file', label: '文件' },
]);

const CATEGORY_META = Object.freeze({
  html: { label: 'HTML', tone: 'indigo', icon: ART_ICONS.globe },
  report: { label: '报告', tone: 'blue', icon: ART_ICONS.fileText },
  code: { label: '代码', tone: 'teal', icon: ART_ICONS.code },
  image: { label: '图片', tone: 'amber', icon: ART_ICONS.image },
  config: { label: '配置', tone: 'slate', icon: ART_ICONS.settings },
  file: { label: '文件', tone: 'slate', icon: ART_ICONS.paperclip },
});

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

function fmtRelativeTime(iso) {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return fmtTimeShort(iso);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  if (diffSec < 86400 * 2) return '昨天';
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`;
  return fmtTimeShort(iso);
}

function getArtifactExt(art) {
  if (!art) return '';
  const rawExt = String(art.ext || '').trim().toLowerCase().replace(/^\.+/, '');
  if (rawExt) return rawExt;
  const fn = String(art.filename || art.storagePath || '').trim();
  const idx = fn.lastIndexOf('.');
  if (idx > 0 && idx < fn.length - 1) {
    return fn.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  return '';
}

function isHtmlOrSvgArtifact(art) {
  if (!art) return false;
  const cat = String(art.category || '').toLowerCase();
  const ext = getArtifactExt(art);
  const mime = String(art.mimeType || '').toLowerCase();
  return (
    cat === 'html' ||
    ext === 'html' ||
    ext === 'htm' ||
    ext === 'svg' ||
    mime.includes('text/html') ||
    mime.includes('image/svg+xml')
  );
}

function isSvgArtifact(art) {
  if (!art) return false;
  const ext = getArtifactExt(art);
  const mime = String(art.mimeType || '').toLowerCase();
  return ext === 'svg' || mime.includes('image/svg+xml');
}

function isImageArtifact(art) {
  if (!art) return false;
  if (isSvgArtifact(art)) return false; // SVG gets rich HTML/SVG sandboxed preview + source toggle
  const m = String(art.mimeType || '').toLowerCase();
  const c = String(art.category || '').toLowerCase();
  return c === 'image' || m.startsWith('image/');
}

function isMarkdownArtifact(art) {
  if (!art || isHtmlOrSvgArtifact(art) || isImageArtifact(art)) return false;
  const cat = String(art.category || '').toLowerCase();
  const ext = getArtifactExt(art);
  const mime = String(art.mimeType || '').toLowerCase();
  return cat === 'report' || ext === 'md' || ext === 'markdown' || mime.includes('markdown');
}

function categoryMetaFor(art) {
  if (isHtmlOrSvgArtifact(art)) return CATEGORY_META.html;
  const c = String(art?.category || '').toLowerCase();
  const m = String(art?.mimeType || '').toLowerCase();
  if (c === 'image' || m.startsWith('image/')) return CATEGORY_META.image;
  if (CATEGORY_META[c]) return CATEGORY_META[c];
  return CATEGORY_META.file;
}

function resolveRoomKind(art) {
  if (!art) return 'channel';
  if (art.roomDisbanded || art.roomKind === 'disbanded') return 'disbanded';
  const k = String(art.roomKind || '').toLowerCase();
  if (k === 'assistant' || k === 'dm' || k === 'channel') return k;
  const rid = String(art.roomId || '');
  if (rid === 'room-assistant' || rid === 'assistant') return 'assistant';
  if (rid.startsWith('room-dm-')) return 'dm';
  return 'channel';
}

function resolveArtifactRoomLabel(art) {
  if (!art) return '未关联对话';
  const kind = resolveRoomKind(art);
  const raw = String(art.roomTitle || art.roomName || '').trim();
  if (kind === 'assistant') return raw || '主助理小黑';
  if (raw && !/^room[-_]/i.test(raw)) return raw;
  if (kind === 'dm') return art.roleName ? `${art.roleName} · 私聊` : '1v1 私聊';
  return art.roomDisbanded ? '已解散频道' : '未关联频道';
}

function renderRoomKindBadge(art, { compact = false } = {}) {
  const kind = resolveRoomKind(art);
  const label = resolveArtifactRoomLabel(art);
  if (kind === 'disbanded') {
    return `<span class="ac-art-room-chip is-disbanded" title="原频道已解散，产物已保留">${esc(label)} · 已解散</span>`;
  }
  if (kind === 'assistant') {
    return `<span class="ac-art-room-chip is-assistant" title="${esc(label)}">${compact ? '主助理' : esc(label)}</span>`;
  }
  if (kind === 'dm') {
    return `<span class="ac-art-room-chip is-dm" title="私聊 · ${esc(label)}">私聊${compact ? '' : ` · ${esc(label)}`}</span>`;
  }
  return `<span class="ac-art-room-chip is-channel" title="#${esc(label)}"># ${esc(label)}</span>`;
}

function resolveRoleObj(art) {
  if (!art) return { id: 'chief', name: '主助理', avatar: 'chief', tone: 'blue' };
  const id = String(art.roleId || '').trim();
  const name = String(art.roleName || '').trim() || (art.source === 'upload' ? '用户上传' : id || 'AI 助理');
  return {
    id: id || (art.source === 'upload' ? 'user' : 'chief'),
    name,
    avatar: art.roleAvatar || id || 'chief',
    tone: art.roleTone || (art.source === 'upload' ? 'teal' : ''),
  };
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

function isProtectedLocalTarget(t) {
  if (!t) return false;
  return Boolean(t.builtin || t.id === 'target-local-default' || t.id === 'local-default');
}

function renderPreviewPathExample(tpl, rootDir = '/app/kuro-cache') {
  const raw = String(tpl || DEFAULT_PATH_TEMPLATE).trim() || DEFAULT_PATH_TEMPLATE;
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rel = raw
    .replace(/\{role\}/g, '开发员')
    .replace(/\{room\}/g, '主助理')
    .replace(/\{category\}/g, 'html')
    .replace(/\{type\}/g, 'html')
    .replace(/\{YYYY-MM-DD\}/g, `${yyyy}-${mm}-${dd}`)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{DD\}/g, dd)
    .replace(/\{title\}/g, '内容收集App')
    .replace(/\{shortId\}/g, 'a1b2c3d4')
    .replace(/\{ext\}/g, 'html')
    .replace(/^\/+/, '');
  const base = String(rootDir || '/app/kuro-cache').replace(/[\\/]+$/, '');
  return `${base}/${rel}`;
}

function buildHtmlSandboxDoc(art, rawText) {
  const s = String(rawText || '');
  if (isSvgArtifact(art)) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>html,body{margin:0;padding:16px;min-height:100vh;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:#f8fafc;}svg{max-width:100%;height:auto;display:block;}</style></head><body>${s}</body></html>`;
  }
  return s;
}

function isFileOnlyDeleteMode(mode) {
  const m = String(mode || '').toLowerCase();
  return m === 'file_only' || m === 'files_only' || m === 'keep_record' || m === 'keep_index' || m === 'index_only';
}

export async function renderView(hostEl, ctx) {
  let destroyed = false;
  const unbindAvatarErr = bindAvatarImageFallback(hostEl);
  const createdBlobUrls = new Set();

  // Consume route params on mount (e.g. from agent-chat right-inspector click)
  const initialRouteParams = ctx?.consumeRouteParams?.() || null;
  let activeTab = initialRouteParams?.tab === 'storage' ? 'storage' : 'vault';

  // Vault state
  let loading = true;
  let loadError = '';
  let artifacts = [];
  let stats = null;
  let filterQ = '';
  let filterRoleId = initialRouteParams?.roleId ? String(initialRouteParams.roleId) : '';
  let filterRoomId = initialRouteParams?.roomId ? String(initialRouteParams.roomId) : '';
  let filterCategory = initialRouteParams?.category ? String(initialRouteParams.category) : 'all';
  let filterSource = 'all';
  let filterPinnedOnly = false;
  let filterSort = 'newest'; // newest | largest | oldest | pinned
  let groupMode = 'timeline'; // timeline | role | room
  let selectedId = initialRouteParams?.artifactId ? String(initialRouteParams.artifactId) : '';
  let pendingScrollArtifactId = selectedId;
  let detailLoading = false;
  let detailCache = new Map(); // id -> { artifact, textContent }
  let renamingId = '';
  let renamingDraft = '';
  let confirmDeleteId = '';
  let exportingNoteId = '';
  let searchDebounceTimer = null;

  // Per-artifact preview preferences
  let previewModeById = new Map(); // id -> 'render' | 'source'
  let htmlViewportById = new Map(); // id -> 'desktop' | 'mobile'

  // Storage, Rules & Auto-Cleanup state
  let targets = [];
  let defaultLocalRoot = '/app/kuro-cache';
  let storageHealth = null;
  let rules = {
    defaultTargetId: 'target-local-default',
    pathTemplate: DEFAULT_PATH_TEMPLATE,
    autoArchiveGenerated: true,
    autoArchiveUploads: true,
    keepLocalMirror: true,
    retentionEnabled: true,
    retentionDays: 30,
    retentionProtectPinned: true,
    retentionDeleteMode: 'file_and_record',
    retentionLastRunAt: '',
    retentionLastSummary: '',
  };
  let deleteModeAllToken = 'file_and_record';
  let deleteModeFileOnlyToken = 'file_only';
  let rulesSaving = false;
  let cleanupPreviewLoading = false;
  let cleanupPreview = null;
  let cleanupRunning = false;
  let cleanupConfirmOpen = false;
  let pendingScrollToCleanup = false;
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
      rootDir: '',
      baseUrl: '',
      rootPrefix: '',
      username: '',
      password: '',
      bearerToken: '',
      endpoint: '',
      region: 'us-east-1',
      bucket: '',
      accessKeyId: '',
      secretAccessKey: '',
      keyPrefix: 'kuro-artifacts',
      forcePathStyle: true,
      uploadUrl: '',
      uploadMethod: 'PUT',
      authHeader: '',
      publicBaseUrl: '',
    };
  }

  function absorbRulesPayload(src, extra = {}) {
    if (!src || typeof src !== 'object') return;
    if (typeof extra.defaultLocalRoot === 'string' && extra.defaultLocalRoot.trim()) {
      defaultLocalRoot = extra.defaultLocalRoot.trim();
    } else if (typeof src.defaultLocalRoot === 'string' && src.defaultLocalRoot.trim()) {
      defaultLocalRoot = src.defaultLocalRoot.trim();
    } else if (typeof src.dataArtifactsRoot === 'string' && src.dataArtifactsRoot.trim()) {
      defaultLocalRoot = src.dataArtifactsRoot.trim();
    }
    if (extra.storageHealth && typeof extra.storageHealth === 'object') {
      storageHealth = extra.storageHealth;
    } else if (src.storageHealth && typeof src.storageHealth === 'object') {
      storageHealth = src.storageHealth;
    }
    if (src.retentionDeleteMode) {
      const m = String(src.retentionDeleteMode);
      if (isFileOnlyDeleteMode(m)) {
        deleteModeFileOnlyToken = m;
      } else {
        deleteModeAllToken = m;
      }
    }
    rules = {
      ...rules,
      defaultTargetId: src.defaultTargetId || rules.defaultTargetId || 'target-local-default',
      pathTemplate: src.pathTemplate || rules.pathTemplate || DEFAULT_PATH_TEMPLATE,
      autoArchiveGenerated: src.autoArchiveGenerated !== undefined ? Boolean(src.autoArchiveGenerated) : rules.autoArchiveGenerated,
      autoArchiveUploads: src.autoArchiveUploads !== undefined ? Boolean(src.autoArchiveUploads) : rules.autoArchiveUploads,
      keepLocalMirror: src.keepLocalMirror !== undefined ? Boolean(src.keepLocalMirror) : rules.keepLocalMirror,
      retentionEnabled: src.retentionEnabled !== undefined ? Boolean(src.retentionEnabled) : rules.retentionEnabled,
      retentionDays: Number.isFinite(Number(src.retentionDays)) && Number(src.retentionDays) > 0 ? Math.round(Number(src.retentionDays)) : rules.retentionDays,
      retentionProtectPinned: src.retentionProtectPinned !== undefined ? Boolean(src.retentionProtectPinned) : rules.retentionProtectPinned,
      retentionDeleteMode: src.retentionDeleteMode || rules.retentionDeleteMode,
      retentionLastRunAt: src.retentionLastRunAt ?? rules.retentionLastRunAt ?? '',
      retentionLastSummary: src.retentionLastSummary ?? rules.retentionLastSummary ?? '',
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
      if (filterRoleId) qs.set('roleId', filterRoleId);
      if (filterCategory && filterCategory !== 'all') qs.set('category', filterCategory);
      if (filterSource && filterSource !== 'all') qs.set('source', filterSource);
      if (filterQ.trim()) qs.set('q', filterQ.trim());
      if (filterPinnedOnly) qs.set('pinned', '1');
      if (filterSort) qs.set('sort', filterSort);

      const data = await apiGet(`/api/agent-chat/artifacts?${qs.toString()}`);
      if (destroyed) return;
      artifacts = Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.artifacts)
          ? data.artifacts
          : [];
      stats = data?.stats || null;
      if (data?.rules) {
        absorbRulesPayload(data.rules, data);
      }

      if (selectedId && !artifacts.some((a) => a.id === selectedId)) {
        // If route param specifically asked for an artifact that is not in the current list, try loading its detail once
        if (pendingScrollArtifactId && pendingScrollArtifactId === selectedId) {
          try {
            const direct = await apiGet(`/api/agent-chat/artifacts/${encodeURIComponent(selectedId)}`);
            if (!destroyed && direct?.artifact) {
              const directText =
                typeof direct.textContent === 'string' && direct.textContent.length > 0
                  ? direct.textContent
                  : typeof direct.artifact?.content === 'string' && direct.artifact.content.length > 0
                    ? direct.artifact.content
                    : null;
              detailCache.set(selectedId, { artifact: direct.artifact, textContent: directText });
              artifacts = [direct.artifact, ...artifacts];
            } else {
              selectedId = artifacts[0]?.id || '';
            }
          } catch {
            selectedId = artifacts[0]?.id || '';
          }
        } else {
          selectedId = artifacts[0]?.id || '';
        }
      } else if (!selectedId) {
        selectedId = artifacts[0]?.id || '';
      }

      loading = false;
      loadError = '';
      render({ preserveFocus: silent });

      if (pendingScrollArtifactId && selectedId === pendingScrollArtifactId) {
        const targetId = pendingScrollArtifactId;
        pendingScrollArtifactId = '';
        requestAnimationFrame(() => {
          const itemEl = hostEl.querySelector(`[data-art-select="${CSS.escape(targetId)}"]`);
          itemEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      }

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
      if (typeof tRes?.defaultLocalRoot === 'string' && tRes.defaultLocalRoot.trim()) {
        defaultLocalRoot = tRes.defaultLocalRoot.trim();
      }
      if (rRes && typeof rRes === 'object') {
        const src = rRes.rules && typeof rRes.rules === 'object' ? rRes.rules : rRes;
        absorbRulesPayload(src, rRes);
      }
      render({ preserveFocus: true });
      if (pendingScrollToCleanup && activeTab === 'storage') {
        pendingScrollToCleanup = false;
        requestAnimationFrame(() => {
          hostEl.querySelector('#acArtCleanupCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    } catch {
      // ignore background fetch error
    }
  }

  function readRulesFromDom() {
    const defEl = hostEl.querySelector('#acRuleDefaultTarget');
    const tplEl = hostEl.querySelector('#acRulePathTpl');
    const genEl = hostEl.querySelector('#acRuleAutoGen');
    const upEl = hostEl.querySelector('#acRuleAutoUp');
    const mirEl = hostEl.querySelector('#acRuleKeepMirror');
    const retEnEl = hostEl.querySelector('#acRuleRetEnabled');
    const retDaysEl = hostEl.querySelector('#acRuleRetDays');
    const retPinEl = hostEl.querySelector('#acRuleRetProtectPinned');
    const retModeEl = hostEl.querySelector('#acRuleRetDeleteMode');

    const rawDays = Number(retDaysEl?.value ?? rules.retentionDays ?? 30);
    const clampedDays = Number.isFinite(rawDays) ? Math.max(1, Math.min(3650, Math.round(rawDays))) : 30;

    return {
      defaultTargetId: defEl?.value || rules.defaultTargetId || 'target-local-default',
      pathTemplate: tplEl?.value.trim() || rules.pathTemplate || DEFAULT_PATH_TEMPLATE,
      autoArchiveGenerated: genEl ? Boolean(genEl.checked) : rules.autoArchiveGenerated,
      autoArchiveUploads: upEl ? Boolean(upEl.checked) : rules.autoArchiveUploads,
      keepLocalMirror: mirEl ? Boolean(mirEl.checked) : rules.keepLocalMirror,
      retentionEnabled: retEnEl ? Boolean(retEnEl.checked) : rules.retentionEnabled,
      retentionDays: clampedDays,
      retentionProtectPinned: retPinEl ? Boolean(retPinEl.checked) : rules.retentionProtectPinned,
      retentionDeleteMode: retModeEl?.value || rules.retentionDeleteMode || deleteModeAllToken,
    };
  }

  async function handleSaveRules(okToast = '存储与自动清理规则已保存并生效') {
    if (rulesSaving) return;
    const payload = readRulesFromDom();
    rulesSaving = true;
    render({ preserveFocus: true });
    try {
      const res = await apiPut('/api/agent-chat/artifact-rules', payload);
      if (destroyed) return;
      const src = res?.rules && typeof res.rules === 'object' ? res.rules : res || payload;
      absorbRulesPayload({ ...payload, ...src }, res || {});
      cleanupPreview = null;
      toast(okToast, 'ok');
      fetchVault({ silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存规则失败', 'danger');
    } finally {
      rulesSaving = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleCleanupPreview() {
    if (cleanupPreviewLoading) return;
    cleanupPreviewLoading = true;
    cleanupConfirmOpen = false;
    render({ preserveFocus: true });
    try {
      const current = readRulesFromDom();
      const res = await apiPost('/api/agent-chat/artifacts/cleanup/preview', {
        retentionDays: current.retentionDays,
        protectPinned: current.retentionProtectPinned,
        deleteMode: current.retentionDeleteMode,
      });
      if (destroyed) return;
      cleanupPreview = {
        count: Number(res?.count ?? (Array.isArray(res?.items) ? res.items.length : 0)),
        totalBytes: Number(res?.totalBytes ?? 0),
        items: Array.isArray(res?.items) ? res.items : [],
      };
      if (cleanupPreview.count === 0) {
        toast('当前没有符合清理条件的过期产物', 'ok');
      }
    } catch (err) {
      if (!destroyed) toast(err?.message || '预演待清理清单失败', 'danger');
    } finally {
      cleanupPreviewLoading = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleCleanupRun() {
    if (cleanupRunning) return;
    cleanupRunning = true;
    cleanupConfirmOpen = false;
    render({ preserveFocus: true });
    try {
      const current = readRulesFromDom();
      const res = await apiPost('/api/agent-chat/artifacts/cleanup/run', {
        retentionDays: current.retentionDays,
        protectPinned: current.retentionProtectPinned,
        deleteMode: current.retentionDeleteMode,
      });
      if (destroyed) return;
      const deletedCount = Number(res?.deletedCount ?? 0);
      const freedBytes = Number(res?.freedBytes ?? 0);
      const errCount = Array.isArray(res?.errors) ? res.errors.length : 0;
      if (res?.lastRunAt) rules.retentionLastRunAt = res.lastRunAt;
      if (res?.summary) rules.retentionLastSummary = res.summary;
      cleanupPreview = null;
      detailCache.clear();
      if (deletedCount > 0) {
        toast(
          `已清理 ${deletedCount} 件过期产物，释放 ${fmtBytes(freedBytes)}${errCount ? `（${errCount} 项异常）` : ''}`,
          errCount ? 'warn' : 'ok'
        );
      } else {
        toast('执行完成：当前无需清理的过期产物', 'ok');
      }
      await Promise.all([fetchVault({ silent: true }), fetchStorageAndRules()]);
    } catch (err) {
      if (!destroyed) toast(err?.message || '执行清理失败', 'danger');
    } finally {
      cleanupRunning = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleExportToNote(art) {
    if (!art?.id || exportingNoteId) return;
    exportingNoteId = art.id;
    render({ preserveFocus: true });
    try {
      const res = await apiPost(`/api/agent-chat/artifacts/${encodeURIComponent(art.id)}/export-note`, {});
      if (destroyed) return;
      const noteId = res?.noteId || res?.note?.id || res?.artifact?.exportedNoteId || 'exported';
      const updated = res?.artifact || { exportedNoteId: noteId };
      artifacts = artifacts.map((a) => (a.id === art.id ? { ...a, ...updated, exportedNoteId: noteId } : a));
      if (detailCache.has(art.id)) {
        const cur = detailCache.get(art.id);
        detailCache.set(art.id, {
          ...cur,
          artifact: { ...cur.artifact, ...updated, exportedNoteId: noteId },
        });
      }
      toast('已导出到个人随手记', 'ok');
    } catch (err) {
      if (!destroyed) toast(err?.message || '导出为笔记失败', 'danger');
    } finally {
      exportingNoteId = '';
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  function syncTargetDraftFromDom() {
    const map = [
      ['name', '#acTgName'],
      ['protocol', '#acTgProto'],
      ['rootDir', '#acTgRootDir'],
      ['baseUrl', '#acTgBaseUrl'],
      ['rootPrefix', '#acTgRootPrefix'],
      ['username', '#acTgUser'],
      ['password', '#acTgPassword'],
      ['bearerToken', '#acTgBearerToken'],
      ['endpoint', '#acTgEndpoint'],
      ['region', '#acTgRegion'],
      ['bucket', '#acTgBucket'],
      ['accessKeyId', '#acTgAccessKeyId'],
      ['secretAccessKey', '#acTgSecretAccessKey'],
      ['keyPrefix', '#acTgKeyPrefix'],
      ['uploadUrl', '#acTgUploadUrl'],
      ['uploadMethod', '#acTgUploadMethod'],
      ['authHeader', '#acTgAuthHeader'],
      ['publicBaseUrl', '#acTgPublicBaseUrl'],
    ];
    for (const [k, sel] of map) {
      const el = hostEl.querySelector(sel);
      if (el) targetDraft[k] = el.value;
    }
    const enEl = hostEl.querySelector('#acTgEnabled');
    const defEl = hostEl.querySelector('#acTgIsDefault');
    const psEl = hostEl.querySelector('#acTgPathStyle');
    if (enEl) targetDraft.enabled = Boolean(enEl.checked);
    if (defEl) targetDraft.isDefault = Boolean(defEl.checked);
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
      config.rootDir = String(targetDraft.rootDir || '').trim();
    } else if (protocol === 'webdav') {
      config.baseUrl = String(targetDraft.baseUrl || '').trim();
      config.username = String(targetDraft.username || '').trim();
      const rp = String(targetDraft.rootPrefix || '').trim();
      config.rootPrefix = rp;
      config.rootPath = rp;
      if (String(targetDraft.password || '').trim()) {
        config.password = String(targetDraft.password).trim();
      }
      if (String(targetDraft.bearerToken || '').trim()) {
        config.bearerToken = String(targetDraft.bearerToken).trim();
      }
      if (!config.baseUrl) {
        toast('请填写 WebDAV Base URL', 'warn');
        return;
      }
    } else if (protocol === 's3') {
      config.endpoint = String(targetDraft.endpoint || '').trim();
      config.region = String(targetDraft.region || 'us-east-1').trim() || 'us-east-1';
      config.bucket = String(targetDraft.bucket || '').trim();
      config.accessKeyId = String(targetDraft.accessKeyId || '').trim();
      const kp = String(targetDraft.keyPrefix || '').trim();
      config.keyPrefix = kp;
      config.prefix = kp;
      config.forcePathStyle = Boolean(targetDraft.forcePathStyle);
      if (String(targetDraft.secretAccessKey || '').trim()) {
        config.secretAccessKey = String(targetDraft.secretAccessKey).trim();
      }
      if (!config.endpoint || !config.bucket) {
        toast('请填写 S3 Endpoint 与 Bucket 名称', 'warn');
        return;
      }
      if (targetFormMode !== 'edit' && (!config.accessKeyId || !config.secretAccessKey)) {
        toast('请填写 S3 Access Key ID 与 Secret Access Key', 'warn');
        return;
      }
    } else if (protocol === 'http') {
      config.uploadUrl = String(targetDraft.uploadUrl || '').trim();
      config.uploadMethod = String(targetDraft.uploadMethod || 'PUT').toUpperCase() === 'POST' ? 'POST' : 'PUT';
      const pubUrl = String(targetDraft.publicBaseUrl || '').trim();
      if (pubUrl) {
        config.publicBaseUrl = pubUrl;
        config.downloadUrlTemplate = pubUrl;
      }
      if (String(targetDraft.authHeader || '').trim()) {
        config.authHeader = String(targetDraft.authHeader).trim();
      }
      if (!config.uploadUrl) {
        toast('请填写 HTTP 上传地址 (uploadUrl)', 'warn');
        return;
      }
    }

    const payload = {
      name,
      protocol,
      enabled: Boolean(targetDraft.enabled),
      isDefault: Boolean(targetDraft.isDefault),
      config,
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
      const inner = res?.result && typeof res.result === 'object' ? res.result : null;
      const testOk = inner ? Boolean(inner.ok) : Boolean(res?.ok);
      const latencyMs = inner?.latencyMs ?? res?.latencyMs ?? 0;
      const message = inner?.message ?? res?.message ?? res?.error ?? (testOk ? '协议可写' : '连接测试失败');
      if (testOk) {
        toast(`连通成功（${latencyMs}ms）· ${message}`, 'ok');
      } else {
        toast(message || '连接测试失败', 'warn');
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
      const src = res?.rules && typeof res.rules === 'object' ? res.rules : { defaultTargetId: id };
      absorbRulesPayload({ ...src, defaultTargetId: id }, res || {});
      toast('已设为默认产物归档目标', 'ok');
      await fetchStorageAndRules();
    } catch (err) {
      if (!destroyed) toast(err?.message || '设置默认目标失败', 'danger');
    }
  }

  async function handleDeleteTarget(id) {
    if (!id || id === 'target-local-default' || id === 'local-default') return;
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

  function openHtmlInNewTab(art, rawText) {
    const contentUrl = art?.previewUrl || `/api/agent-chat/artifacts/${encodeURIComponent(art.id)}/content`;
    if (typeof rawText === 'string' && rawText.length > 0) {
      const isSvg = isSvgArtifact(art);
      const blob = new Blob([isSvg ? buildHtmlSandboxDoc(art, rawText) : rawText], {
        type: 'text/html;charset=utf-8',
      });
      const blobUrl = URL.createObjectURL(blob);
      createdBlobUrls.add(blobUrl);
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    window.open(contentUrl, '_blank', 'noopener,noreferrer');
  }

  function openLightbox(url, title = '图片预览') {
    openModal({
      title,
      width: 820,
      contentHtml: `
        <div class="ac-lightbox-wrap">
          <img class="ac-lightbox-img" src="${esc(url)}" alt="${esc(title)}" />
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <a class="ac-btn primary sm" href="${esc(url)}${url.includes('?') ? '&' : '?'}download=1" download style="text-decoration:none;">${ART_ICONS.download}<span>下载原图</span></a>
            <button type="button" class="ac-btn subtle sm" id="acLightboxClose">关闭</button>
          </div>
        </div>
      `,
      onMount(body, { close }) {
        body.querySelector('#acLightboxClose')?.addEventListener('click', () => close());
      },
    });
  }

  function buildRoleFilterOptions() {
    const map = new Map();
    if (Array.isArray(stats?.byRole)) {
      for (const r of stats.byRole) {
        if (!r?.roleId) continue;
        map.set(r.roleId, {
          roleId: r.roleId,
          roleName: r.roleName || r.roleId,
          count: Number(r.count || 0),
        });
      }
    }
    for (const a of artifacts) {
      const rid = String(a.roleId || '').trim();
      if (!rid) continue;
      if (!map.has(rid)) {
        map.set(rid, {
          roleId: rid,
          roleName: a.roleName || rid,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }

  function buildRoomFilterOptions() {
    const map = new Map();
    if (Array.isArray(stats?.byRoom)) {
      for (const rm of stats.byRoom) {
        if (!rm?.roomId) continue;
        map.set(rm.roomId, {
          roomId: rm.roomId,
          roomTitle: rm.roomTitle || rm.roomId,
          roomKind: rm.roomDisbanded ? 'disbanded' : rm.roomKind || 'channel',
          roomDisbanded: Boolean(rm.roomDisbanded),
          count: Number(rm.count || 0),
        });
      }
    }
    const knownRooms = ctx?.store?.get?.()?.channelsList || [];
    for (const rm of knownRooms) {
      if (rm?.id && !map.has(rm.id)) {
        const kind =
          rm.kind === 'assistant' || rm.id === 'room-assistant'
            ? 'assistant'
            : rm.kind === 'dm' || String(rm.id).startsWith('room-dm-')
              ? 'dm'
              : 'channel';
        map.set(rm.id, {
          roomId: rm.id,
          roomTitle: rm.name || rm.id,
          roomKind: kind,
          roomDisbanded: false,
          count: 0,
        });
      }
    }
    for (const a of artifacts) {
      if (a.roomId && !map.has(a.roomId)) {
        map.set(a.roomId, {
          roomId: a.roomId,
          roomTitle: resolveArtifactRoomLabel(a),
          roomKind: resolveRoomKind(a),
          roomDisbanded: Boolean(a.roomDisbanded),
          count: 1,
        });
      }
    }
    const kindOrder = { assistant: 0, dm: 1, channel: 2, disbanded: 3 };
    return Array.from(map.values()).sort((a, b) => {
      const oa = kindOrder[a.roomKind] ?? 2;
      const ob = kindOrder[b.roomKind] ?? 2;
      if (oa !== ob) return oa - ob;
      return (b.count || 0) - (a.count || 0);
    });
  }

  function formatRoomOptionLabel(rm) {
    const countSuffix = rm.count > 0 ? ` (${rm.count})` : '';
    if (rm.roomKind === 'assistant') return `主助理 · ${rm.roomTitle}${countSuffix}`;
    if (rm.roomKind === 'dm') return `私聊 · ${rm.roomTitle}${countSuffix}`;
    if (rm.roomKind === 'disbanded' || rm.roomDisbanded) return `已解散 · ${rm.roomTitle}${countSuffix}`;
    return `# ${rm.roomTitle}${countSuffix}`;
  }

  function renderExpiryPill(a, { detailed = false } = {}) {
    if (!a) return '';
    if (a.pinned && rules.retentionProtectPinned) {
      return `<span class="ac-art-exp-pill is-permanent" title="已收藏，自动清理时永久保留">★ 永久</span>`;
    }
    if (!rules.retentionEnabled) return '';
    if (a.isExpired) {
      return `<span class="ac-art-exp-pill is-expired" title="已超过保留期，将在下次清理时移除">已到期</span>`;
    }
    if (typeof a.daysRemaining === 'number' && Number.isFinite(a.daysRemaining)) {
      const days = Math.max(0, Math.ceil(a.daysRemaining));
      if (days <= 10 || detailed) {
        const cls = days <= 3 ? 'is-expired' : days <= 7 ? 'is-soon' : 'is-calm';
        return `<span class="ac-art-exp-pill ${cls}" title="距离自动清理约剩 ${days} 天">${days <= 0 ? '即将清理' : `剩余 ${days} 天`}</span>`;
      }
    }
    return '';
  }

  function renderArtifactListItem(a, activeArt) {
    const isSel = activeArt && a.id === activeArt.id;
    const cMeta = categoryMetaFor(a);
    const roleObj = resolveRoleObj(a);
    const expiryHtml = renderExpiryPill(a, { compact: true });
    return `
      <button
        type="button"
        class="ac-art-list-item ${isSel ? 'active' : ''}"
        data-art-select="${esc(a.id)}"
      >
        <span class="ac-art-list-ic is-${esc(cMeta.tone)}">${cMeta.icon}</span>
        <div class="ac-art-list-main">
          <div class="ac-art-list-top">
            <span class="ac-art-list-title" title="${esc(a.title || a.filename || a.id)}">${esc(a.title || a.filename || a.id)}</span>
            <div class="ac-art-list-top-right">
              ${a.pinned ? `<span class="ac-art-star" title="已收藏">${ART_ICONS.starFilled}</span>` : ''}
              <span class="ac-art-list-time mono">${esc(fmtRelativeTime(a.createdAt))}</span>
            </div>
          </div>
          <div class="ac-art-list-meta">
            <span class="ac-art-role-pill" title="产出角色：${esc(roleObj.name)}">
              ${renderRoleAvatar(roleObj, 'xs')}
              <span>${esc(roleObj.name)}</span>
            </span>
            ${renderRoomKindBadge(a, { compact: true })}
          </div>
          <div class="ac-art-list-foot">
            <span class="ac-art-cat-tag is-${esc(cMeta.tone)}">${esc(cMeta.label)}</span>
            <span class="mono">${esc(fmtBytes(a.sizeBytes))}</span>
            ${expiryHtml}
          </div>
        </div>
      </button>
    `;
  }

  function renderGroupedArtifactList(activeArt) {
    if (!artifacts.length) {
      return `
        <div class="ac-roles-list-empty ac-art-empty-state">
          <div class="ac-art-empty-ico">${ART_ICONS.package}</div>
          <div>${loading ? '正在加载产物…' : '暂无符合条件的产物'}</div>
          ${
            !loading && (filterQ || filterRoleId || filterRoomId || filterCategory !== 'all' || filterPinnedOnly)
              ? `<button type="button" class="ac-btn subtle sm" id="acBtnArtResetFilters">重置筛选条件</button>`
              : ''
          }
        </div>
      `;
    }

    if (groupMode === 'timeline') {
      return artifacts.map((a) => renderArtifactListItem(a, activeArt)).join('');
    }

    const groups = new Map();
    for (const a of artifacts) {
      let key = '';
      let headerHtml = '';
      if (groupMode === 'role') {
        const roleObj = resolveRoleObj(a);
        key = `role:${roleObj.id || roleObj.name}`;
        if (!groups.has(key)) {
          headerHtml = `
            <span class="ac-art-group-title">
              ${renderRoleAvatar(roleObj, 'xs')}
              <span>${esc(roleObj.name)}</span>
            </span>
          `;
        }
      } else {
        const kind = resolveRoomKind(a);
        const label = resolveArtifactRoomLabel(a);
        key = `room:${a.roomId || label}`;
        if (!groups.has(key)) {
          const prefix = kind === 'assistant' ? '主助理' : kind === 'dm' ? '私聊' : kind === 'disbanded' ? '已解散' : '#';
          headerHtml = `
            <span class="ac-art-group-title">
              <span class="ac-art-group-kind is-${esc(kind)}">${esc(prefix)}</span>
              <span>${esc(label)}</span>
            </span>
          `;
        }
      }
      if (!groups.has(key)) {
        groups.set(key, { headerHtml, items: [], totalBytes: 0 });
      }
      const g = groups.get(key);
      g.items.push(a);
      g.totalBytes += Number(a.sizeBytes || 0);
    }

    return Array.from(groups.values())
      .map(
        (g) => `
        <div class="ac-art-group">
          <div class="ac-art-group-head">
            ${g.headerHtml}
            <span class="ac-art-group-meta mono">${g.items.length} 项 · ${esc(fmtBytes(g.totalBytes))}</span>
          </div>
          <div class="ac-art-group-body">
            ${g.items.map((a) => renderArtifactListItem(a, activeArt)).join('')}
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderRichPreview(fullArt, effectiveTextContent, contentUrl, downloadUrl) {
    const ext = getArtifactExt(fullArt);
    const isHtml = isHtmlOrSvgArtifact(fullArt);
    const isImg = isImageArtifact(fullArt);
    const isMd = isMarkdownArtifact(fullArt);

    if (isImg) {
      return `
        <div class="ac-art-preview-toolbar">
          <span class="ac-art-preview-badge mono">${esc(fullArt.mimeType || 'image/*')} · ${esc(fmtBytes(fullArt.sizeBytes))}</span>
          <span class="ac-art-preview-badge mono" id="acArtImgDims">加载尺寸中…</span>
          <div class="ac-art-preview-toolbar-right">
            <a class="ac-btn subtle sm" href="${esc(contentUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">${ART_ICONS.externalLink}<span>新标签打开</span></a>
          </div>
        </div>
        <div class="ac-art-img-stage">
          <img
            class="ac-art-preview-img"
            id="acArtPreviewImg"
            src="${esc(contentUrl)}"
            alt="${esc(fullArt.title || fullArt.filename || '图片产物')}"
            data-art-lightbox="${esc(contentUrl)}"
            data-art-lightbox-title="${esc(fullArt.title || fullArt.filename || '图片预览')}"
            title="点击放大查看"
          />
        </div>
      `;
    }

    if (detailLoading && effectiveTextContent === null) {
      return `<div class="ac-art-preview-empty">正在加载文件内容预览…</div>`;
    }

    if (isHtml && typeof effectiveTextContent === 'string' && effectiveTextContent.length > 0) {
      const mode = previewModeById.get(fullArt.id) || 'render';
      const viewport = htmlViewportById.get(fullArt.id) || 'desktop';
      const lineCount = effectiveTextContent.split('\n').length;
      const srcDoc = buildHtmlSandboxDoc(fullArt, effectiveTextContent);

      return `
        <div class="ac-art-preview-toolbar">
          <div class="ac-seg" role="group" aria-label="HTML 预览模式">
            <button type="button" class="ac-seg-btn ${mode === 'render' ? 'active' : ''}" data-art-preview-mode="render" data-art-id="${esc(fullArt.id)}">${ART_ICONS.eye}<span>预览</span></button>
            <button type="button" class="ac-seg-btn ${mode === 'source' ? 'active' : ''}" data-art-preview-mode="source" data-art-id="${esc(fullArt.id)}">${ART_ICONS.code}<span>源码</span></button>
          </div>
          ${
            mode === 'render'
              ? `
            <div class="ac-seg" role="group" aria-label="视口宽度">
              <button type="button" class="ac-seg-btn ${viewport === 'desktop' ? 'active' : ''}" data-art-html-vp="desktop" data-art-id="${esc(fullArt.id)}">${ART_ICONS.monitor}<span>桌面</span></button>
              <button type="button" class="ac-seg-btn ${viewport === 'mobile' ? 'active' : ''}" data-art-html-vp="mobile" data-art-id="${esc(fullArt.id)}">${ART_ICONS.smartphone}<span>手机 390px</span></button>
            </div>
          `
              : `<span class="ac-art-preview-badge mono">${esc((ext || 'html').toUpperCase())} · ${lineCount} 行</span>`
          }
          <div class="ac-art-preview-toolbar-right">
            <button type="button" class="ac-btn subtle sm" id="acBtnOpenHtmlNewTab">${ART_ICONS.externalLink}<span>新标签打开</span></button>
          </div>
        </div>
        ${
          mode === 'render'
            ? `
          <div class="ac-art-html-stage ${viewport === 'mobile' ? 'is-mobile' : 'is-desktop'}">
            <iframe
              class="ac-art-html-frame"
              sandbox="allow-scripts allow-forms allow-modals allow-popups"
              referrerpolicy="no-referrer"
              title="${esc(fullArt.title || 'HTML 产物预览')}"
              srcdoc="${esc(srcDoc)}"
            ></iframe>
          </div>
        `
            : `<pre class="ac-code ac-art-code-preview">${esc(effectiveTextContent)}</pre>`
        }
      `;
    }

    if (isMd && typeof effectiveTextContent === 'string' && effectiveTextContent.length > 0) {
      const mode = previewModeById.get(fullArt.id) || 'render';
      const lineCount = effectiveTextContent.split('\n').length;
      return `
        <div class="ac-art-preview-toolbar">
          <div class="ac-seg" role="group" aria-label="Markdown 预览模式">
            <button type="button" class="ac-seg-btn ${mode === 'render' ? 'active' : ''}" data-art-preview-mode="render" data-art-id="${esc(fullArt.id)}">${ART_ICONS.fileText}<span>渲染</span></button>
            <button type="button" class="ac-seg-btn ${mode === 'source' ? 'active' : ''}" data-art-preview-mode="source" data-art-id="${esc(fullArt.id)}">${ART_ICONS.code}<span>源码</span></button>
          </div>
          <span class="ac-art-preview-badge mono">Markdown · ${lineCount} 行 · ${effectiveTextContent.length} 字符</span>
        </div>
        ${
          mode === 'render'
            ? `<div class="ac-art-md-doc ac-md">${renderMarkdownLite(effectiveTextContent)}</div>`
            : `<pre class="ac-code ac-art-code-preview">${esc(effectiveTextContent)}</pre>`
        }
      `;
    }

    if (typeof effectiveTextContent === 'string' && effectiveTextContent.length > 0) {
      const lineCount = effectiveTextContent.split('\n').length;
      const langBadge = (ext || fullArt.category || 'text').toUpperCase();
      return `
        <div class="ac-art-preview-toolbar">
          <span class="ac-art-preview-badge mono">${esc(langBadge)}</span>
          <span class="ac-art-preview-badge mono">${lineCount} 行 · ${effectiveTextContent.length} 字符</span>
        </div>
        <pre class="ac-code ac-art-code-preview">${esc(effectiveTextContent)}</pre>
      `;
    }

    return `
      <div class="ac-art-preview-empty">
        <div style="margin-bottom:8px;opacity:0.75;">${categoryMetaFor(fullArt).icon}</div>
        <div style="font-weight:700;color:var(--text-primary);">${esc(fullArt.filename || fullArt.title || '二进制文件')}</div>
        <div class="mono" style="font-size:11px;margin-top:4px;">${esc(fullArt.mimeType || 'application/octet-stream')} · ${esc(fmtBytes(fullArt.sizeBytes))}</div>
        <a class="ac-btn primary sm" href="${esc(downloadUrl)}" download style="text-decoration:none;margin-top:12px;">${ART_ICONS.download}<span>下载原文件查看</span></a>
      </div>
    `;
  }

  function renderVaultTab() {
    const roleOpts = buildRoleFilterOptions();
    const roomOpts = buildRoomFilterOptions();
    const activeArt = artifacts.find((a) => a.id === selectedId) || artifacts[0] || null;
    const detailEntry = activeArt ? detailCache.get(activeArt.id) || null : null;
    const fullArt = detailEntry?.artifact || activeArt;
    const textContent = detailEntry?.textContent ?? null;
    const effectiveTextContent =
      typeof textContent === 'string' && textContent.length > 0
        ? textContent
        : typeof fullArt?.content === 'string' && fullArt.content.length > 0
          ? fullArt.content
          : null;

    const listHtml = renderGroupedArtifactList(activeArt);

    let previewHtml = `
      <div class="ac-roles-editor-empty ac-art-empty-state">
        <div class="ac-art-empty-ico">${ART_ICONS.package}</div>
        <div>请从左侧选择一件产物查看来源上下文与在线预览</div>
      </div>
    `;

    if (fullArt) {
      const cMeta = categoryMetaFor(fullArt);
      const pMeta = PROTOCOL_META[fullArt.protocol] || PROTOCOL_META.local;
      const roleObj = resolveRoleObj(fullArt);
      const contentUrl = fullArt.previewUrl || `/api/agent-chat/artifacts/${encodeURIComponent(fullArt.id)}/content`;
      const downloadUrl =
        fullArt.downloadUrl || `${contentUrl}${contentUrl.includes('?') ? '&' : '?'}download=1`;
      const isRenaming = renamingId === fullArt.id;
      const isDeleting = confirmDeleteId === fullArt.id;
      const isExporting = exportingNoteId === fullArt.id;
      const canJumpRoom = Boolean(fullArt.roomId && !fullArt.roomDisbanded);
      const msgExcerpt = String(fullArt.messagePreview || fullArt.summary || fullArt.excerpt || '').trim();
      const expiryPill = renderExpiryPill(fullArt, { detailed: true });

      previewHtml = `
        <div class="ac-art-detail-head">
          <div class="ac-art-detail-title-col">
            ${
              isRenaming
                ? `
              <div style="display:flex;align-items:center;gap:6px;flex:1;">
                <input class="ac-input" id="acArtRenameInput" value="${esc(renamingDraft)}" maxlength="120" style="height:29px;font-size:12.5px;" />
                <button type="button" class="ac-btn primary sm" id="acBtnArtRenameSave">保存</button>
                <button type="button" class="ac-btn subtle sm" id="acBtnArtRenameCancel">取消</button>
              </div>
            `
                : `
              <div class="ac-art-detail-title">
                <span class="ac-art-cat-ic-badge is-${esc(cMeta.tone)}">${cMeta.icon}</span>
                <strong>${esc(fullArt.title || fullArt.filename || fullArt.id)}</strong>
                <span class="ac-pill ${pMeta.tone} ac-title-with-ico">${pMeta.icon}<span>${esc(pMeta.label)}</span></span>
                ${expiryPill}
              </div>
            `
            }
            <div class="ac-art-detail-sub mono">
              <span>${esc(fullArt.filename || fullArt.id)}</span>
              <span>· ${esc(fmtBytes(fullArt.sizeBytes))}</span>
              <span>· ${esc(fmtTimeShort(fullArt.createdAt))}</span>
              ${fullArt.sha256 ? `<span title="SHA-256: ${esc(fullArt.sha256)}">· #${esc(String(fullArt.sha256).slice(0, 8))}</span>` : ''}
            </div>
          </div>

          <div class="ac-art-detail-actions">
            ${
              canJumpRoom
                ? `<button type="button" class="ac-btn primary sm" data-art-jump-room="${esc(fullArt.roomId)}" data-art-jump-msg="${esc(fullArt.messageId || '')}">${ART_ICONS.messageSquare}<span>定位原对话</span></button>`
                : ''
            }
            <a class="ac-btn subtle sm" href="${esc(downloadUrl)}" download style="text-decoration:none;">${ART_ICONS.download}<span>下载</span></a>
            ${
              fullArt.exportedNoteId
                ? `<button type="button" class="ac-btn subtle sm is-exported" data-art-open-notes="1" title="已导出至随手记，点击前往查看">${ART_ICONS.check}<span>已导出笔记</span></button>`
                : `<button type="button" class="ac-btn subtle sm" data-art-export-note="${esc(fullArt.id)}" ${isExporting ? 'disabled' : ''}>${ART_ICONS.book}<span>${isExporting ? '导出中…' : '导出为笔记'}</span></button>`
            }
            ${
              typeof effectiveTextContent === 'string' && effectiveTextContent.length > 0
                ? `<button type="button" class="ac-btn subtle sm" id="acBtnArtCopyContent">${ART_ICONS.copy}<span>复制内容</span></button>`
                : ''
            }
            <button type="button" class="ac-btn subtle sm" data-art-copy-path="${esc(fullArt.storagePath || fullArt.absolutePath || '')}">复制路径</button>
            <button type="button" class="ac-btn ${fullArt.pinned ? 'warn' : 'subtle'} sm" data-art-pin="${esc(fullArt.id)}" data-next-pin="${fullArt.pinned ? '0' : '1'}">${fullArt.pinned ? `${ART_ICONS.starFilled}<span>已收藏</span>` : `${ART_ICONS.star}<span>收藏</span>`}</button>
            <button type="button" class="ac-btn subtle sm" data-art-rename-start="${esc(fullArt.id)}" data-cur-title="${esc(fullArt.title || fullArt.filename || '')}">重命名</button>
            ${
              isDeleting
                ? `
              <span class="ac-gw-del-confirm">
                <button type="button" class="ac-btn danger sm" data-art-del-confirm="${esc(fullArt.id)}" data-keep-file="0">删文件+记录</button>
                <button type="button" class="ac-btn subtle sm" data-art-del-confirm="${esc(fullArt.id)}" data-keep-file="1">仅删索引</button>
                <button type="button" class="ac-btn subtle sm" data-art-del-cancel="1">取消</button>
              </span>
            `
                : `<button type="button" class="ac-btn danger sm" data-art-del-ask="${esc(fullArt.id)}">删除</button>`
            }
          </div>
        </div>

        <!-- Source Conversation Context Card -->
        <div class="ac-art-source-card">
          <div class="ac-art-source-main">
            <div class="ac-art-source-who">
              ${renderRoleAvatar(roleObj, 'sm')}
              <div class="ac-art-source-meta">
                <div class="ac-art-source-row">
                  <strong class="ac-art-source-role">${esc(roleObj.name)}</strong>
                  <span class="ac-pill ${fullArt.source === 'upload' ? 'teal' : 'indigo'}">${fullArt.source === 'upload' ? '用户上传' : 'AI 生成'}</span>
                  ${renderRoomKindBadge(fullArt)}
                  <span class="ac-art-source-time mono">${esc(fmtTimeShort(fullArt.messageCreatedAt || fullArt.createdAt))}</span>
                </div>
                ${
                  msgExcerpt
                    ? `<div class="ac-art-source-quote" title="${esc(msgExcerpt)}">${esc(msgExcerpt)}</div>`
                    : `<div class="ac-art-source-path mono" title="${esc(fullArt.storagePath || '')}">📂 ${esc(fullArt.storagePath || '本地默认目录')}</div>`
                }
              </div>
            </div>
            <div class="ac-art-source-cta">
              ${
                canJumpRoom
                  ? `<button type="button" class="ac-btn primary sm ac-art-jump-cta" data-art-jump-room="${esc(fullArt.roomId)}" data-art-jump-msg="${esc(fullArt.messageId || '')}"><span>定位到原对话 ↗</span></button>`
                  : `<span class="ac-art-disbanded-tag">原频道已解散 · 产物已保留</span>`
              }
            </div>
          </div>
          ${
            fullArt.storagePath
              ? `
            <div class="ac-art-source-pathbar mono">
              <span class="ac-art-meta-k">存储路径</span>
              <span class="ac-art-source-path-txt" title="${esc(fullArt.absolutePath || fullArt.storagePath)}">${esc(fullArt.storagePath)}</span>
            </div>
          `
              : ''
          }
        </div>

        <div class="ac-art-preview-body">
          ${renderRichPreview(fullArt, effectiveTextContent, contentUrl, downloadUrl)}
        </div>
      `;
    }

    return `
      <div class="ac-art-filters-wrap">
        <div class="ac-art-filters-row">
          <input
            type="text"
            class="ac-input ac-art-search"
            id="acArtSearch"
            name="homenet_art_search_q"
            autocomplete="off"
            value="${esc(filterQ)}"
            placeholder="搜索产物标题、文件名、角色或路径…"
          />
          <select class="ac-input ac-compact-select ac-art-filter-select" data-native-select="true" id="acArtRoleFilter" aria-label="按角色筛选">
            <option value="">全部角色${roleOpts.length ? ` (${roleOpts.length})` : ''}</option>
            ${roleOpts
              .map(
                (r) =>
                  `<option value="${esc(r.roleId)}" ${filterRoleId === r.roleId ? 'selected' : ''}>${esc(r.roleName)}${r.count ? ` (${r.count})` : ''}</option>`
              )
              .join('')}
          </select>
          <select class="ac-input ac-compact-select ac-art-filter-select" data-native-select="true" id="acArtRoomFilter" aria-label="按对话筛选">
            <option value="">全部对话（含已解散）</option>
            ${roomOpts
              .map(
                (rm) =>
                  `<option value="${esc(rm.roomId)}" ${filterRoomId === rm.roomId ? 'selected' : ''}>${esc(formatRoomOptionLabel(rm))}</option>`
              )
              .join('')}
          </select>
          <select class="ac-input ac-compact-select" data-native-select="true" id="acArtSortFilter" style="width:94px;" aria-label="排序方式">
            <option value="newest" ${filterSort === 'newest' ? 'selected' : ''}>最新</option>
            <option value="largest" ${filterSort === 'largest' ? 'selected' : ''}>最大</option>
            <option value="oldest" ${filterSort === 'oldest' ? 'selected' : ''}>最早</option>
          </select>
          <button type="button" class="ac-btn ${filterPinnedOnly ? 'warn' : 'subtle'} sm" id="acArtPinnedOnly">${filterPinnedOnly ? `${ART_ICONS.starFilled}<span>仅收藏</span>` : `${ART_ICONS.star}<span>仅收藏</span>`}</button>
          <button type="button" class="ac-btn subtle sm" id="acBtnArtRefresh" title="刷新产物库">${ART_ICONS.refresh}<span>刷新</span></button>
        </div>

        <div class="ac-art-filters-row ac-art-filters-secondary">
          <div class="ac-seg" role="group" aria-label="产物分类">
            ${CATEGORY_TABS.map(
              (c) =>
                `<button type="button" class="ac-seg-btn ${filterCategory === c.id ? 'active' : ''}" data-art-cat="${esc(c.id)}">${esc(c.label)}</button>`
            ).join('')}
          </div>
          <div class="ac-art-filters-right">
            <div class="ac-seg" role="group" aria-label="分组视图">
              <button type="button" class="ac-seg-btn ${groupMode === 'timeline' ? 'active' : ''}" data-art-group="timeline">时间流</button>
              <button type="button" class="ac-seg-btn ${groupMode === 'role' ? 'active' : ''}" data-art-group="role">按角色</button>
              <button type="button" class="ac-seg-btn ${groupMode === 'room' ? 'active' : ''}" data-art-group="room">按对话</button>
            </div>
            <select class="ac-input ac-compact-select" data-native-select="true" id="acArtSourceFilter" style="width:100px;" aria-label="按来源筛选">
              <option value="all" ${filterSource === 'all' ? 'selected' : ''}>全部来源</option>
              <option value="generated" ${filterSource === 'generated' ? 'selected' : ''}>AI 生成</option>
              <option value="upload" ${filterSource === 'upload' ? 'selected' : ''}>用户上传</option>
            </select>
          </div>
        </div>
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
    const previewPath = renderPreviewPathExample(rules.pathTemplate, defaultLocalRoot);
    const p = targetDraft.protocol || 'webdav';
    const isFileOnlyMode = isFileOnlyDeleteMode(rules.retentionDeleteMode);

    const healthTotal = Number(storageHealth?.totalBytes || 0);
    const healthFree = Number(storageHealth?.freeBytes || 0);
    const healthUsedPct = healthTotal > 0 ? Math.min(100, Math.max(0, Math.round(((healthTotal - healthFree) / healthTotal) * 100))) : 0;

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
              <input class="ac-input" id="acTgName" name="homenet_tg_name" autocomplete="off" value="${esc(targetDraft.name)}" placeholder="例如：群晖 WebDAV / MinIO" />
            </div>
            <div>
              <label class="ac-field-label" for="acTgProto">存储协议</label>
              <select class="ac-input" id="acTgProto" ${targetFormMode === 'edit' && isProtectedLocalTarget({ id: targetFormEditingId }) ? 'disabled' : ''}>
                <option value="local" ${p === 'local' ? 'selected' : ''}>本地磁盘 / 挂载目录 (local)</option>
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
              <label class="ac-field-label" for="acTgRootDir">本地 / 挂载落盘目录路径 (rootDir)</label>
              <input class="ac-input mono" id="acTgRootDir" name="homenet_tg_rootdir" autocomplete="off" spellcheck="false" value="${esc(targetDraft.rootDir)}" placeholder="${esc(defaultLocalRoot)}（留空使用默认目录）" />
            </div>
          `
              : p === 'webdav'
                ? `
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgBaseUrl">WebDAV 服务地址 (baseUrl) *</label>
                <input class="ac-input mono" id="acTgBaseUrl" name="homenet_tg_dav_baseurl" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.baseUrl)}" placeholder="https://192.168.31.10:5006/dav" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgRootPrefix">远端根目录前缀 (rootPrefix)</label>
                <input class="ac-input mono" id="acTgRootPrefix" name="homenet_tg_dav_prefix" autocomplete="off" spellcheck="false" value="${esc(targetDraft.rootPrefix)}" placeholder="kuro-artifacts" />
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgUser">用户名 (username)</label>
                <input class="ac-input mono" id="acTgUser" name="homenet_tg_dav_user" autocomplete="off" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.username)}" placeholder="dav-user" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgPassword">密码 (password)</label>
                ${renderSecretInput({ id: 'acTgPassword', name: 'homenet_tg_dav_pass', value: targetDraft.password, placeholder: targetFormMode === 'edit' ? '留空保持原密码不变' : '输入 WebDAV 密码' })}
              </div>
            </div>
            <div>
              <label class="ac-field-label" for="acTgBearerToken">Bearer Token（可选，优先于账号密码）</label>
              ${renderSecretInput({ id: 'acTgBearerToken', name: 'homenet_tg_dav_token', value: targetDraft.bearerToken, placeholder: targetFormMode === 'edit' ? '留空保持原 Token 不变' : '可选 Bearer 令牌' })}
            </div>
          `
                : p === 's3'
                  ? `
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgEndpoint">S3 Endpoint *</label>
                <input class="ac-input mono" id="acTgEndpoint" name="homenet_tg_s3_endpoint" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.endpoint)}" placeholder="https://s3.home.lan:9000" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgBucket">Bucket 名称 *</label>
                <input class="ac-input mono" id="acTgBucket" name="homenet_tg_s3_bucket" autocomplete="off" value="${esc(targetDraft.bucket)}" placeholder="kuro-artifacts" />
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgAccessKeyId">Access Key ID *</label>
                <input class="ac-input mono" id="acTgAccessKeyId" name="homenet_tg_s3_ak" autocomplete="off" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.accessKeyId)}" placeholder="AKIA..." />
              </div>
              <div>
                <label class="ac-field-label" for="acTgSecretAccessKey">Secret Access Key *</label>
                ${renderSecretInput({ id: 'acTgSecretAccessKey', name: 'homenet_tg_s3_sk', value: targetDraft.secretAccessKey, placeholder: targetFormMode === 'edit' ? '留空保持原密钥不变' : '输入 S3 Secret Key' })}
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgRegion">Region</label>
                <input class="ac-input mono" id="acTgRegion" autocomplete="off" value="${esc(targetDraft.region || 'us-east-1')}" placeholder="us-east-1" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgKeyPrefix">对象前缀 (keyPrefix)</label>
                <input class="ac-input mono" id="acTgKeyPrefix" autocomplete="off" value="${esc(targetDraft.keyPrefix)}" placeholder="kuro-artifacts" />
              </div>
            </div>
          `
                  : `
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgUploadUrl">HTTP 上传地址 (uploadUrl) *</label>
                <input class="ac-input mono" id="acTgUploadUrl" name="homenet_tg_http_upload" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${esc(targetDraft.uploadUrl)}" placeholder="https://192.168.31.12:8090/upload/{path}" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgUploadMethod">请求方式 (uploadMethod)</label>
                <select class="ac-input" id="acTgUploadMethod">
                  <option value="PUT" ${targetDraft.uploadMethod !== 'POST' ? 'selected' : ''}>PUT</option>
                  <option value="POST" ${targetDraft.uploadMethod === 'POST' ? 'selected' : ''}>POST</option>
                </select>
              </div>
            </div>
            <div class="ac-re-row-2">
              <div>
                <label class="ac-field-label" for="acTgPublicBaseUrl">外链 / 下载基址 (publicBaseUrl)</label>
                <input class="ac-input mono" id="acTgPublicBaseUrl" autocomplete="off" spellcheck="false" value="${esc(targetDraft.publicBaseUrl)}" placeholder="https://files.home.lan/{path}" />
              </div>
              <div>
                <label class="ac-field-label" for="acTgAuthHeader">鉴权头 (authHeader)</label>
                ${renderSecretInput({ id: 'acTgAuthHeader', name: 'homenet_tg_http_auth', value: targetDraft.authHeader, placeholder: targetFormMode === 'edit' ? '留空保持原鉴权头不变' : 'Bearer xxx 或 X-API-Key: xxx' })}
              </div>
            </div>
          `
          }
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:4px;">
            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
              <label class="ac-inline-chk"><input type="checkbox" id="acTgEnabled" ${targetDraft.enabled ? 'checked' : ''} /><span>启用</span></label>
              <label class="ac-inline-chk"><input type="checkbox" id="acTgIsDefault" ${targetDraft.isDefault ? 'checked' : ''} /><span>设为默认目标</span></label>
              ${p === 's3' ? `<label class="ac-inline-chk"><input type="checkbox" id="acTgPathStyle" ${targetDraft.forcePathStyle !== false ? 'checked' : ''} /><span>Path-Style (MinIO 推荐)</span></label>` : ''}
            </div>
            <button type="button" class="ac-btn primary sm" id="acBtnTgSave" ${targetFormBusy ? 'disabled' : ''}>${targetFormBusy ? '保存中…' : '保存目标'}</button>
          </div>
        </div>
      `
      : '';

    const cleanupPreviewHtml = cleanupPreview
      ? `
        <div class="ac-cleanup-preview-box">
          <div class="ac-cleanup-preview-head">
            <span>待清理预演：<strong>${cleanupPreview.count}</strong> 件产物，预计释放 <strong class="mono">${esc(fmtBytes(cleanupPreview.totalBytes))}</strong></span>
            <button type="button" class="ac-btn subtle sm" id="acBtnCloseCleanupPreview">收起</button>
          </div>
          ${
            cleanupPreview.items.length
              ? `
            <div class="ac-cleanup-preview-list">
              ${cleanupPreview.items
                .slice(0, 30)
                .map(
                  (it) => `
                <div class="ac-cleanup-preview-row">
                  <div class="ac-cleanup-preview-main">
                    <span class="ac-cleanup-preview-title" title="${esc(it.title || it.id)}">${esc(it.title || it.id)}</span>
                    <span class="ac-cleanup-preview-sub">
                      ${it.roleName ? `<span>${esc(it.roleName)}</span> · ` : ''}
                      ${it.roomTitle ? `<span>${esc(it.roomTitle)}</span> · ` : ''}
                      <span class="mono">${esc(it.storagePath || '')}</span>
                    </span>
                  </div>
                  <div class="ac-cleanup-preview-right mono">
                    <span>${esc(fmtBytes(it.sizeBytes))}</span>
                    <span class="ac-pill warn">${Math.max(0, Math.round(Number(it.ageDays || 0)))} 天前</span>
                  </div>
                </div>
              `
                )
                .join('')}
              ${
                cleanupPreview.items.length > 30
                  ? `<div class="ac-cleanup-preview-more mono">其余 ${cleanupPreview.items.length - 30} 项已省略显示</div>`
                  : ''
              }
            </div>
          `
              : `<div class="ac-cleanup-preview-empty">🎉 当前没有任何超过 ${rules.retentionDays} 天的待清理产物</div>`
          }
        </div>
      `
      : '';

    return `
      <div class="ac-storage-grid">
        <!-- Left Column: Subdirectory Template + Auto-Cleanup Policy -->
        <div class="ac-storage-col">
          <!-- Card 1: Subdirectory Template & Archive Rules -->
          <section class="ac-pane ac-storage-card">
            <div class="ac-engine-card-head">
              <div class="ac-engine-card-title ac-title-with-ico">${ART_ICONS.sliders}<span>归档路径与子目录模板</span></div>
              <button type="button" class="ac-btn primary sm" id="acBtnSaveArtRules" ${rulesSaving ? 'disabled' : ''}>${rulesSaving ? '保存中…' : '保存规则'}</button>
            </div>

            <div class="ac-storage-health-strip">
              <div class="ac-storage-health-top">
                <span class="ac-title-with-ico mono" style="font-size:11.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(storageHealth?.rootDir || defaultLocalRoot)}">
                  ${ART_ICONS.folder}
                  <span>${esc(storageHealth?.rootDir || defaultLocalRoot)}</span>
                </span>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                  ${
                    storageHealth
                      ? `<span class="ac-pill ${storageHealth.writable !== false ? 'ok' : 'warn'}">${storageHealth.writable !== false ? '可读写' : '只读/不可写'}</span>`
                      : ''
                  }
                  ${
                    healthFree > 0
                      ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">可用 ${esc(fmtBytes(healthFree))}${healthTotal > 0 ? ` / ${esc(fmtBytes(healthTotal))}` : ''}</span>`
                      : ''
                  }
                </div>
              </div>
              ${
                healthTotal > 0
                  ? `<div class="ac-storage-bar"><span style="width:${healthUsedPct}%;"></span></div>`
                  : ''
              }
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
                      : `<option value="target-local-default">默认本机/挂载目录 (local)</option>`
                  }
                </select>
              </div>

              <div>
                <label class="ac-field-label" for="acRulePathTpl">子目录落盘模板</label>
                <div class="ac-gw-tpl-row" style="margin-bottom:6px;">
                  ${PATH_PRESETS.map(
                    (pr) =>
                      `<button type="button" class="ac-gw-tpl-btn ${rules.pathTemplate === pr.tpl ? 'active' : ''}" data-art-path-preset="${esc(pr.tpl)}">${esc(pr.label)}</button>`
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
                <div class="ac-var-chips-row" aria-label="插入路径变量">
                  <span class="ac-var-chips-lbl">点击插入变量：</span>
                  ${PATH_VAR_CHIPS.map(
                    (v) =>
                      `<button type="button" class="ac-var-chip mono" data-art-insert-var="${esc(v.token)}" title="插入 ${esc(v.hint)}">${esc(v.token)}</button>`
                  ).join('')}
                </div>
                <div class="ac-rule-preview mono" id="acRulePathPreview" title="${esc(previewPath)}">
                  实时示例：${esc(previewPath)}
                </div>
              </div>

              <div class="ac-rule-toggles">
                <label class="ac-rd-switch-row is-compact">
                  <input type="checkbox" id="acRuleAutoGen" ${rules.autoArchiveGenerated ? 'checked' : ''} />
                  <span>自动归档 AI 生成的 HTML / 报告 / 代码 / 配置产物</span>
                </label>
                <label class="ac-rd-switch-row is-compact">
                  <input type="checkbox" id="acRuleAutoUp" ${rules.autoArchiveUploads ? 'checked' : ''} />
                  <span>自动归档对话与小黑抽屉上传的图片与文件</span>
                </label>
                <label class="ac-rd-switch-row is-compact">
                  <input type="checkbox" id="acRuleKeepMirror" ${rules.keepLocalMirror ? 'checked' : ''} />
                  <span>写入外置存储时保留本地磁盘镜像（离线秒开预览）</span>
                </label>
              </div>
            </div>
          </section>

          <!-- Card 2: Auto-Cleanup Policy Card -->
          <section class="ac-pane ac-storage-card ac-cleanup-card" id="acArtCleanupCard">
            <div class="ac-engine-card-head">
              <div class="ac-engine-card-title ac-title-with-ico">${ART_ICONS.clock}<span>定时清理规则（自动保留策略）</span></div>
              <button type="button" class="ac-btn primary sm" id="acBtnSaveCleanupRules" ${rulesSaving ? 'disabled' : ''}>${rulesSaving ? '保存中…' : '保存清理策略'}</button>
            </div>

            <div class="ac-engine-fields">
              <label class="ac-rd-switch-row is-compact">
                <input type="checkbox" id="acRuleRetEnabled" ${rules.retentionEnabled ? 'checked' : ''} />
                <span><strong>启用自动清理</strong>（定时回收超期未收藏产物，防止磁盘占满）</span>
              </label>

              <div class="ac-cleanup-days-row">
                <div style="width:124px;flex-shrink:0;">
                  <label class="ac-field-label" for="acRuleRetDays">保留天数</label>
                  <input
                    type="number"
                    class="ac-input mono"
                    id="acRuleRetDays"
                    min="1"
                    max="3650"
                    value="${esc(String(rules.retentionDays || 30))}"
                  />
                </div>
                <div class="ac-cleanup-preset-chips">
                  <span class="ac-field-label">快捷天数</span>
                  <div class="ac-gw-tpl-row">
                    ${RETENTION_PRESETS.map(
                      (pr) =>
                        `<button type="button" class="ac-gw-tpl-btn ${Number(rules.retentionDays) === pr.days ? 'active' : ''}" data-art-ret-days="${pr.days}">${esc(pr.label)}</button>`
                    ).join('')}
                  </div>
                </div>
              </div>

              <label class="ac-rd-switch-row is-compact">
                <input type="checkbox" id="acRuleRetProtectPinned" ${rules.retentionProtectPinned ? 'checked' : ''} />
                <span><strong>收藏/置顶产物永久保留</strong>（不受超期自动清理影响）</span>
              </label>

              <div>
                <label class="ac-field-label" for="acRuleRetDeleteMode">超期清理模式</label>
                <select class="ac-input" id="acRuleRetDeleteMode">
                  <option value="${esc(deleteModeAllToken)}" ${!isFileOnlyMode ? 'selected' : ''}>同时删除磁盘文件与记录（彻底释放空间）</option>
                  <option value="${esc(deleteModeFileOnlyToken)}" ${isFileOnlyMode ? 'selected' : ''}>仅清理磁盘文件、保留记录索引</option>
                </select>
              </div>

              <div class="ac-cleanup-actions">
                <button type="button" class="ac-btn subtle sm" id="acBtnCleanupPreview" ${cleanupPreviewLoading ? 'disabled' : ''}>
                  ${ART_ICONS.eye}<span>${cleanupPreviewLoading ? '扫描中…' : '预览待清理清单'}</span>
                </button>
                ${
                  cleanupConfirmOpen
                    ? `
                  <span class="ac-gw-del-confirm">
                    <button type="button" class="ac-btn danger sm" id="acBtnCleanupRunConfirm" ${cleanupRunning ? 'disabled' : ''}>${cleanupRunning ? '清理中…' : '确认立即清理'}</button>
                    <button type="button" class="ac-btn subtle sm" id="acBtnCleanupRunCancel">取消</button>
                  </span>
                `
                    : `<button type="button" class="ac-btn danger sm" id="acBtnCleanupRunAsk" ${cleanupRunning ? 'disabled' : ''}>${ART_ICONS.trash}<span>${cleanupRunning ? '清理中…' : '立即执行清理'}</span></button>`
                }
              </div>

              ${cleanupPreviewHtml}

              <div class="ac-cleanup-lastrun mono">
                上次自动清理：${rules.retentionLastRunAt ? `${esc(fmtTimeShort(rules.retentionLastRunAt))}${rules.retentionLastSummary ? ` · ${esc(rules.retentionLastSummary)}` : ''}` : '尚未运行过自动清理'}
              </div>
            </div>
          </section>
        </div>

        <!-- Right Column: Storage Protocol Targets -->
        <section class="ac-pane ac-storage-pane">
          <div class="ac-engine-card-head">
            <div class="ac-engine-card-title ac-title-with-ico">${ART_ICONS.hardDrive}<span>存储目标与外置协议 (${targets.length})</span></div>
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
                      const isProtected = isProtectedLocalTarget(t);
                      const isDel = confirmDeleteTargetId === t.id;
                      const isTesting = testingTargetId === t.id;
                      const summaryLoc =
                        t.protocol === 'local'
                          ? t.config?.rootDir || t.config?.baseDir || defaultLocalRoot
                          : t.protocol === 'webdav'
                            ? `${t.config?.baseUrl || t.config?.endpoint || ''}${t.config?.rootPrefix || t.config?.rootPath ? ` / ${t.config.rootPrefix || t.config.rootPath}` : ''}`
                            : t.protocol === 's3'
                              ? `${t.config?.endpoint || ''}${t.config?.bucket ? ` / ${t.config.bucket}` : ''}${t.config?.keyPrefix || t.config?.prefix ? `/${t.config.keyPrefix || t.config.prefix}` : ''}`
                              : t.config?.uploadUrl || t.config?.endpoint || '未配置地址';

                      return `
                        <div class="ac-tg-card ${isDef ? 'is-default' : ''}">
                          <div class="ac-tg-top">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                              <strong class="ac-title-with-ico" style="font-size:12.5px;">${pMeta.icon}<span>${esc(t.name)}</span></strong>
                              <span class="ac-pill ${pMeta.tone}">${esc(pMeta.label)}</span>
                              ${isProtected ? '<span class="ac-pill blue">默认本机/挂载目录</span>' : ''}
                              ${isDef ? '<span class="ac-pill ok">当前默认</span>' : ''}
                              ${t.enabled === false ? '<span class="ac-pill">已停用</span>' : ''}
                              ${t.hasSecret ? '<span class="ac-pill indigo">已配密钥</span>' : ''}
                            </div>
                          </div>
                          <div class="ac-tg-loc mono" title="${esc(summaryLoc)}">${esc(summaryLoc)}</div>
                          ${
                            isProtected && healthFree > 0
                              ? `<div class="ac-tg-health mono">📂 挂载目录可用空间：${esc(fmtBytes(healthFree))}${healthTotal > 0 ? ` / ${esc(fmtBytes(healthTotal))}` : ''}</div>`
                              : ''
                          }
                          <div class="ac-tg-actions">
                            <button type="button" class="ac-btn subtle sm" data-tg-test="${esc(t.id)}" ${isTesting ? 'disabled' : ''}>${isTesting ? '测试中…' : `${ART_ICONS.zap}<span>测试连接</span>`}</button>
                            ${!isDef ? `<button type="button" class="ac-btn subtle sm" data-tg-default="${esc(t.id)}">设为默认</button>` : ''}
                            <button type="button" class="ac-btn subtle sm" data-tg-edit="${esc(t.id)}">编辑</button>
                            ${
                              !isProtected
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

    hostEl.querySelector('#acBtnJumpCleanup')?.addEventListener('click', () => {
      activeTab = 'storage';
      pendingScrollToCleanup = true;
      fetchStorageAndRules();
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acBtnRetentionPill')?.addEventListener('click', () => {
      activeTab = 'storage';
      pendingScrollToCleanup = true;
      fetchStorageAndRules();
      render({ preserveFocus: false });
    });

    // Debounced search (280ms)
    hostEl.querySelector('#acArtSearch')?.addEventListener('input', (e) => {
      filterQ = e.target.value;
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        fetchVault({ silent: true });
      }, 280);
    });

    hostEl.querySelector('#acArtRoleFilter')?.addEventListener('change', (e) => {
      filterRoleId = e.target.value || '';
      fetchVault({ silent: true });
    });

    hostEl.querySelector('#acArtRoomFilter')?.addEventListener('change', (e) => {
      filterRoomId = e.target.value || '';
      fetchVault({ silent: true });
    });

    hostEl.querySelector('#acArtSortFilter')?.addEventListener('change', (e) => {
      filterSort = e.target.value || 'newest';
      fetchVault({ silent: true });
    });

    hostEl.querySelectorAll('[data-art-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterCategory = btn.getAttribute('data-art-cat') || 'all';
        fetchVault({ silent: true });
      });
    });

    hostEl.querySelectorAll('[data-art-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-art-group') || 'timeline';
        if (next === groupMode) return;
        groupMode = next;
        render({ preserveFocus: true });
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

    hostEl.querySelector('#acBtnArtResetFilters')?.addEventListener('click', () => {
      filterQ = '';
      filterRoleId = '';
      filterRoomId = '';
      filterCategory = 'all';
      filterSource = 'all';
      filterPinnedOnly = false;
      fetchVault({ silent: false });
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

    // Source conversation bi-directional jump
    hostEl.querySelectorAll('[data-art-jump-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roomId = btn.getAttribute('data-art-jump-room') || '';
        const jumpMsgId = btn.getAttribute('data-art-jump-msg') || '';
        if (!roomId) return;
        ctx?.navigate?.('agent-chat', { roomId, jumpMsgId });
      });
    });

    // Export to Notes & open Notes
    hostEl.querySelectorAll('[data-art-export-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-art-export-note') || '';
        const target = artifacts.find((a) => a.id === id) || detailCache.get(id)?.artifact;
        if (target) handleExportToNote(target);
      });
    });

    hostEl.querySelectorAll('[data-art-open-notes]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx?.navigate?.('notes');
      });
    });

    // Copy artifact text content
    hostEl.querySelector('#acBtnArtCopyContent')?.addEventListener('click', () => {
      const entry = selectedId ? detailCache.get(selectedId) : null;
      const art = entry?.artifact || artifacts.find((a) => a.id === selectedId);
      const txt =
        typeof entry?.textContent === 'string' && entry.textContent.length > 0
          ? entry.textContent
          : typeof art?.content === 'string'
            ? art.content
            : '';
      if (txt) copyTextSafe(txt, '已复制产物内容');
    });

    // Copy code blocks inside rendered Markdown
    hostEl.querySelectorAll('[data-ac-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        copyTextSafe(btn.getAttribute('data-ac-copy') || '', '已复制代码块');
      });
    });

    // Preview mode / viewport toggles & HTML open in new tab
    hostEl.querySelectorAll('[data-art-preview-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-art-id') || '';
        const mode = btn.getAttribute('data-art-preview-mode') || 'render';
        if (!id) return;
        previewModeById.set(id, mode);
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-art-html-vp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-art-id') || '';
        const vp = btn.getAttribute('data-art-html-vp') || 'desktop';
        if (!id) return;
        htmlViewportById.set(id, vp);
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelector('#acBtnOpenHtmlNewTab')?.addEventListener('click', () => {
      const entry = selectedId ? detailCache.get(selectedId) : null;
      const art = entry?.artifact || artifacts.find((a) => a.id === selectedId);
      if (!art) return;
      const txt =
        typeof entry?.textContent === 'string' && entry.textContent.length > 0
          ? entry.textContent
          : typeof art?.content === 'string'
            ? art.content
            : null;
      openHtmlInNewTab(art, txt);
    });

    // Image dimensions display on load
    const previewImg = hostEl.querySelector('#acArtPreviewImg');
    if (previewImg) {
      const updateDims = () => {
        const dimsEl = hostEl.querySelector('#acArtImgDims');
        if (dimsEl && previewImg.naturalWidth > 0) {
          dimsEl.textContent = `${previewImg.naturalWidth} × ${previewImg.naturalHeight} px`;
        }
      };
      if (previewImg.complete && previewImg.naturalWidth > 0) {
        updateDims();
      } else {
        previewImg.addEventListener('load', updateDims, { once: true });
      }
    }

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
          if (stats) {
            stats.pinnedCount = Math.max(0, Number(stats.pinnedCount || 0) + (nextPin ? 1 : -1));
          }
          toast(nextPin ? '已收藏产物（自动清理时免删）' : '已取消收藏', 'ok');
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
        const inp = hostEl.querySelector('#acArtRenameInput');
        inp?.focus();
        inp?.select();
      });
    });

    hostEl.querySelector('#acBtnArtRenameCancel')?.addEventListener('click', () => {
      renamingId = '';
      render({ preserveFocus: false });
    });

    const saveRename = async () => {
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
    };

    hostEl.querySelector('#acBtnArtRenameSave')?.addEventListener('click', saveRename);
    hostEl.querySelector('#acArtRenameInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveRename();
      } else if (e.key === 'Escape') {
        renamingId = '';
        render({ preserveFocus: false });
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
          toast(keepFile ? '已移除产物索引（原文件保留）' : '已删除产物及磁盘文件', 'ok');
          render({ preserveFocus: false });
          if (selectedId) fetchArtifactDetail(selectedId);
          fetchVault({ silent: true });
        } catch (err) {
          toast(err?.message || '删除产物失败', 'danger');
        }
      });
    });

    // Storage, Path Template & Auto-Cleanup events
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

    const updateLivePathPreview = (tpl) => {
      rules.pathTemplate = tpl;
      const prev = hostEl.querySelector('#acRulePathPreview');
      if (prev) {
        const example = renderPreviewPathExample(tpl, defaultLocalRoot);
        prev.textContent = `实时示例：${example}`;
        prev.title = example;
      }
    };

    hostEl.querySelectorAll('[data-art-path-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = btn.getAttribute('data-art-path-preset') || '';
        const inp = hostEl.querySelector('#acRulePathTpl');
        if (inp) inp.value = tpl;
        updateLivePathPreview(tpl);
        hostEl.querySelectorAll('[data-art-path-preset]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    hostEl.querySelectorAll('[data-art-insert-var]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const token = btn.getAttribute('data-art-insert-var') || '';
        const inp = hostEl.querySelector('#acRulePathTpl');
        if (!inp || !token) return;
        const start = typeof inp.selectionStart === 'number' ? inp.selectionStart : inp.value.length;
        const end = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : inp.value.length;
        const before = inp.value.slice(0, start);
        const after = inp.value.slice(end);
        const sep = before && !before.endsWith('/') && !before.endsWith('-') && !before.endsWith('.') ? '/' : '';
        const nextVal = `${before}${sep}${token}${after}`;
        inp.value = nextVal;
        const nextPos = (before + sep + token).length;
        inp.focus();
        try {
          inp.setSelectionRange(nextPos, nextPos);
        } catch {
          // ignore
        }
        updateLivePathPreview(nextVal);
      });
    });

    hostEl.querySelector('#acRulePathTpl')?.addEventListener('input', (e) => {
      updateLivePathPreview(e.target.value);
    });

    hostEl.querySelectorAll('[data-art-ret-days]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.getAttribute('data-art-ret-days') || 30);
        rules.retentionDays = d;
        const inp = hostEl.querySelector('#acRuleRetDays');
        if (inp) inp.value = String(d);
        hostEl.querySelectorAll('[data-art-ret-days]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    hostEl.querySelector('#acBtnSaveArtRules')?.addEventListener('click', () => handleSaveRules('归档路径与规则已保存'));
    hostEl.querySelector('#acBtnSaveCleanupRules')?.addEventListener('click', () => handleSaveRules('定时清理策略已保存并生效'));

    hostEl.querySelector('#acBtnCleanupPreview')?.addEventListener('click', handleCleanupPreview);
    hostEl.querySelector('#acBtnCloseCleanupPreview')?.addEventListener('click', () => {
      cleanupPreview = null;
      render({ preserveFocus: true });
    });
    hostEl.querySelector('#acBtnCleanupRunAsk')?.addEventListener('click', () => {
      cleanupConfirmOpen = true;
      render({ preserveFocus: true });
    });
    hostEl.querySelector('#acBtnCleanupRunCancel')?.addEventListener('click', () => {
      cleanupConfirmOpen = false;
      render({ preserveFocus: true });
    });
    hostEl.querySelector('#acBtnCleanupRunConfirm')?.addEventListener('click', handleCleanupRun);

    // Storage target CRUD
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
        const cfg = t.config && typeof t.config === 'object' ? t.config : {};
        targetFormMode = 'edit';
        targetFormEditingId = t.id;
        targetDraft = {
          ...createEmptyTargetDraft(t.protocol || 'local'),
          name: t.name || '',
          protocol: t.protocol || 'local',
          enabled: t.enabled !== false,
          isDefault: Boolean(t.isDefault || rules.defaultTargetId === t.id),
          rootDir: cfg.rootDir || cfg.baseDir || '',
          baseUrl: cfg.baseUrl || cfg.endpoint || '',
          rootPrefix: cfg.rootPrefix || cfg.rootPath || '',
          username: cfg.username || '',
          password: '',
          bearerToken: '',
          endpoint: cfg.endpoint || '',
          region: cfg.region || 'us-east-1',
          bucket: cfg.bucket || '',
          accessKeyId: cfg.accessKeyId || '',
          secretAccessKey: '',
          keyPrefix: cfg.keyPrefix || cfg.prefix || '',
          forcePathStyle: cfg.forcePathStyle !== false,
          uploadUrl: cfg.uploadUrl || cfg.endpoint || '',
          uploadMethod: cfg.uploadMethod || cfg.method || 'PUT',
          authHeader: '',
          publicBaseUrl: cfg.publicBaseUrl || cfg.downloadUrlTemplate || '',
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
      preserveFocus &&
      activeEl &&
      hostEl.contains(activeEl) &&
      activeEl.id &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
        ? activeEl.id
        : null;
    const prevSel = prevId && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const prevListScroll = hostEl.querySelector('#acArtListScroll')?.scrollTop ?? null;

    if (loadError && !artifacts.length && activeTab === 'vault') {
      hostEl.innerHTML = `
        <div class="ac-root ac-root-page ac-root-artifacts">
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
    const totalBytes = Number(stats?.totalBytes ?? 0);
    const pinnedCount = Number(stats?.pinnedCount ?? 0);
    const expiringSoonCount = Number(stats?.expiringSoonCount ?? 0);
    const freeBytes = Number(storageHealth?.freeBytes ?? 0);

    hostEl.innerHTML = `
      <div class="ac-root ac-root-page ac-root-artifacts">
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
                  <span>存储与定时清理</span>
                  <span class="ac-tab-count mono">${targets.length || 1}</span>
                </button>
              </div>

              <div class="ac-art-header-stats">
                <span class="ac-art-stat-chip mono" title="产物总数与总占用">${totalCount} 件 · ${esc(fmtBytes(totalBytes))}</span>
                ${
                  pinnedCount > 0
                    ? `<span class="ac-art-stat-chip is-star mono" title="已收藏产物数量">★ ${pinnedCount}</span>`
                    : ''
                }
                ${
                  expiringSoonCount > 0
                    ? `<button type="button" class="ac-art-stat-chip is-amber" id="acBtnJumpCleanup" title="点击前往定时清理面板">⏳ ${expiringSoonCount} 个将在7天内清理</button>`
                    : ''
                }
              </div>
            </div>

            <div class="ac-head-right ac-art-header-ctx">
              <span class="ac-art-ctx-pill mono" title="当前本地/挂载产物根目录：${esc(defaultLocalRoot)}">
                📂 ${esc(defaultLocalRoot)}${freeBytes > 0 ? ` · 可用 ${esc(fmtBytes(freeBytes))}` : ''}
              </span>
              ${
                rules.retentionEnabled
                  ? `<button type="button" class="ac-art-ctx-pill is-clickable" id="acBtnRetentionPill" title="点击配置自动清理策略">🧹 超 ${rules.retentionDays} 天自动清理${rules.retentionProtectPinned ? ' · 收藏免删' : ''}</button>`
                  : `<button type="button" class="ac-art-ctx-pill is-clickable is-muted" id="acBtnRetentionPill" title="点击配置自动清理策略">🧹 自动清理已关闭</button>`
              }
            </div>
          </div>

          <div class="ac-tab-panel-anim ac-art-panel-fill">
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
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    for (const url of createdBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    createdBlobUrls.clear();
    unbindAvatarErr?.();
    closeModal();
  };
}
