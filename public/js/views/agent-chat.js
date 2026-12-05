/**
 * HomeNet Hub — Agent 聊天室 (直连 12 号主机 DSH 多角色协同工作台)
 * - 位于左侧导航「首页」下第一个模块
 * - 复用 DSH 已有全部角色（含群管家 chief & 自动审核员 reviewer/EGM）
 * - 支持群管家未@自动分配、连续回复静默直通、后台自动画线+一键撤销、
 *   同角色多子代理并发、飞书式消息引用回复、OpenBot 风格耗时/上下文/工具/审批/EGM 展示
 */

import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../api.js?v=20261205v3';
import { closeModal, esc, fmtRelative, openModal, safeUrl, toast } from '../components.js?v=20261205v3';
import { ASSISTANT_ROOM_ID, isAssistantRoom, isSpawnedChannel } from '../state.js?v=20261205v3';

const TONE_CLASS = {
  blue: 'ac-tone-blue',
  indigo: 'ac-tone-indigo',
  teal: 'ac-tone-teal',
  green: 'ac-tone-green',
  amber: 'ac-tone-amber',
  rose: 'ac-tone-rose',
};

const TONE_KEYS = ['indigo', 'blue', 'teal', 'green', 'amber', 'rose'];

const AVATAR_ASSET_VER = 'xiaohei1';

export const ROLE_AVATAR_COLLECTIONS = Object.freeze([
  '全部',
  '统筹协作',
  '观察守护',
  '探索创造',
  '整理日常',
]);

export const ROLE_AVATAR_PRESETS = Object.freeze([
  // 统筹协作 (6)
  { id: 'chief', group: '统筹协作', label: '林间向导', desc: '沉着统筹，领队收好每一项交付。', url: `/avatars/roles/chief.png?v=${AVATAR_ASSET_VER}` },
  { id: 'scout', group: '统筹协作', label: '巡林领队', desc: '先去陌生的地方探路，再带大家出发。', url: `/avatars/roles/scout.png?v=${AVATAR_ASSET_VER}` },
  { id: 'planner', group: '统筹协作', label: '罗盘规划师', desc: '把模糊目标拆成路径和里程碑。', url: `/avatars/roles/planner.png?v=${AVATAR_ASSET_VER}` },
  { id: 'supervisor', group: '统筹协作', label: '秒表监工', desc: '盯进度，发现停滞就提醒，发现偏差就叫停。', url: `/avatars/roles/supervisor.png?v=${AVATAR_ASSET_VER}` },
  { id: 'mediator', group: '统筹协作', label: '拼图协调员', desc: '听懂各方约束，协调上下游交接。', url: `/avatars/roles/mediator.png?v=${AVATAR_ASSET_VER}` },
  { id: 'messenger', group: '统筹协作', label: '信使', desc: '把信息准确送达，再核对回执。', url: `/avatars/roles/messenger.png?v=${AVATAR_ASSET_VER}` },
  // 观察守护 (4)
  { id: 'operator', group: '观察守护', label: '夜巡员', desc: '头灯代表巡检、排障时的沉着。', url: `/avatars/roles/operator.png?v=${AVATAR_ASSET_VER}` },
  { id: 'reviewer', group: '观察守护', label: '琥珀鉴查员', desc: '放大镜代表耐心核对细节。', url: `/avatars/roles/reviewer.png?v=${AVATAR_ASSET_VER}` },
  { id: 'guardian', group: '观察守护', label: '守门人', desc: '盾牌代表谨慎核验授权。', url: `/avatars/roles/guardian.png?v=${AVATAR_ASSET_VER}` },
  { id: 'responder', group: '观察守护', label: '救援值班员', desc: '面对突发情况先稳住局面，再安排恢复。', url: `/avatars/roles/responder.png?v=${AVATAR_ASSET_VER}` },
  // 探索创造 (5)
  { id: 'developer', group: '探索创造', label: '蓝镜工匠', desc: '护目镜代表专注构建、反复调试。', url: `/avatars/roles/developer.png?v=${AVATAR_ASSET_VER}` },
  { id: 'researcher', group: '探索创造', label: '林野观察员', desc: '望远镜代表好奇和求证。', url: `/avatars/roles/researcher.png?v=${AVATAR_ASSET_VER}` },
  { id: 'creator', group: '探索创造', label: '灵感画师', desc: '贝雷帽与画笔代表创作。', url: `/avatars/roles/creator.png?v=${AVATAR_ASSET_VER}` },
  { id: 'experimenter', group: '探索创造', label: '烧瓶实验员', desc: '先提出假设，再用小实验验证。', url: `/avatars/roles/experimenter.png?v=${AVATAR_ASSET_VER}` },
  { id: 'storyteller', group: '探索创造', label: '羽笔叙事者', desc: '把零散素材讲成脉络清楚的故事。', url: `/avatars/roles/storyteller.png?v=${AVATAR_ASSET_VER}` },
  // 整理日常 (4)
  { id: 'office', group: '整理日常', label: '珊瑚文书', desc: '领结与公文包代表有条理地整理交付。', url: `/avatars/roles/office.png?v=${AVATAR_ASSET_VER}` },
  { id: 'archivist', group: '整理日常', label: '书库管理员', desc: '维护版本和出处，让旧资料随时找得回来。', url: `/avatars/roles/archivist.png?v=${AVATAR_ASSET_VER}` },
  { id: 'treasurer', group: '整理日常', label: '算盘管家', desc: '逐笔核对开支，留意资源和预算。', url: `/avatars/roles/treasurer.png?v=${AVATAR_ASSET_VER}` },
  { id: 'custom', group: '整理日常', label: '新伙伴', desc: '素色小黑，等待你定义职责。', url: `/avatars/roles/custom.png?v=${AVATAR_ASSET_VER}` },
]);

const ROLE_AVATAR_PRESET_MAP = new Map(ROLE_AVATAR_PRESETS.map((p) => [p.id, p]));
const LEGACY_AVATAR_KEY_ALIASES = Object.freeze({
  architect: 'planner',
  analyst: 'treasurer',
  default: 'custom',
});

export function normalizeRoleLookKey(val) {
  const s = String(val || '').trim();
  if (!s || s.startsWith('data:image/')) return '';
  const pathMatch = s.match(/^\/avatars\/roles\/([a-z0-9_-]+)\.(?:png|jpg|jpeg|webp|svg)(?:\?.*)?$/i);
  const rawKey = (pathMatch ? pathMatch[1] : s).toLowerCase();
  const mapped = LEGACY_AVATAR_KEY_ALIASES[rawKey] || rawKey;
  if (ROLE_AVATAR_PRESET_MAP.has(mapped)) return mapped;
  if (rawKey.startsWith('avatarsroles') && rawKey.endsWith('png')) {
    const mid = rawKey.slice('avatarsroles'.length, -3);
    const midMapped = LEGACY_AVATAR_KEY_ALIASES[mid] || mid;
    if (ROLE_AVATAR_PRESET_MAP.has(midMapped)) return midMapped;
  }
  return '';
}

export function resolveRoleLookKey(role) {
  if (!role || typeof role !== 'object') return '';
  const av = String(role.avatar || '').trim();
  if (av.startsWith('data:image/')) return '';
  const fromAv = normalizeRoleLookKey(av);
  if (fromAv) return fromAv;
  const idLower = String(role.id || '').trim().toLowerCase();
  const fromId = LEGACY_AVATAR_KEY_ALIASES[idLower] || idLower;
  if (ROLE_AVATAR_PRESET_MAP.has(fromId) && (!av || /^[a-z0-9_-]{3,}$/i.test(av))) {
    return fromId;
  }
  if (!av || /^[a-z0-9_-]{3,}$/i.test(av)) {
    return 'custom';
  }
  return '';
}

export function roleBadgeText(r, fallbackName = '') {
  if (!r) {
    const fb = String(fallbackName || '').trim();
    return fb ? fb.slice(0, 1) : 'A';
  }
  const av = String(r.avatar || '').trim();
  if (
    av &&
    !av.startsWith('/') &&
    !av.startsWith('data:') &&
    !(av.length > 2 && /^[\x00-\x7F]+$/.test(av))
  ) {
    return av.slice(0, 2);
  }
  if (r.shortLabel && String(r.shortLabel).trim()) {
    return String(r.shortLabel).trim().slice(0, 2);
  }
  const nm = String(r.name || fallbackName || r.id || 'A').trim();
  return nm.slice(0, 1) || 'A';
}

export function roleToneClass(r) {
  if (r?.tone && TONE_CLASS[r.tone]) {
    return TONE_CLASS[r.tone];
  }
  const key = String(r?.id || r?.name || '');
  if (!key) return TONE_CLASS.blue;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return TONE_CLASS[TONE_KEYS[hash % TONE_KEYS.length]];
}

export function resolveRoleAvatarUrl(role) {
  if (!role || typeof role !== 'object') return '';
  const av = String(role.avatar || '').trim();
  if (av.startsWith('data:image/')) {
    return av;
  }
  const lookKey = resolveRoleLookKey(role);
  if (lookKey) {
    return `/avatars/roles/${lookKey}.png?v=${AVATAR_ASSET_VER}`;
  }
  if (av.startsWith('/avatars/roles/')) {
    return av;
  }
  return '';
}

export function renderRoleAvatar(role, sizeCls = '') {
  const safeRole = role && typeof role === 'object' ? role : { id: '', name: String(role || 'A') };
  const toneCls = roleToneClass(safeRole);
  const badgeText = roleBadgeText(safeRole, safeRole.name || safeRole.id || 'A');
  const avatarUrl = resolveRoleAvatarUrl(safeRole);
  const clsParts = ['ac-sq', sizeCls, toneCls].filter(Boolean).join(' ');
  if (avatarUrl) {
    return `<span class="ac-sq ac-has-img ${sizeCls ? `${sizeCls} ` : ''}${toneCls}"><img class="ac-avatar-img" src="${esc(avatarUrl)}" alt="${esc(safeRole.name || safeRole.id || 'Agent')}" loading="lazy" /><span class="ac-avatar-fallback">${esc(badgeText)}</span></span>`;
  }
  return `<span class="${clsParts}">${esc(badgeText)}</span>`;
}

export function bindAvatarImageFallback(rootEl) {
  if (!rootEl || typeof rootEl.addEventListener !== 'function') return () => {};
  const onImgErr = (e) => {
    if (e?.target?.classList?.contains('ac-avatar-img')) {
      e.target.closest('.ac-sq')?.classList.add('img-failed');
    }
  };
  rootEl.addEventListener('error', onImgErr, true);
  return () => rootEl.removeEventListener('error', onImgErr, true);
}

if (typeof document !== 'undefined') {
  bindAvatarImageFallback(document);
}

function renderAvatarPickerGrid(selectedVal, attrName, extraAttrs = '', activeGroup = '全部', groupAttr = '') {
  const selKey = normalizeRoleLookKey(selectedVal) || 'custom';
  const selPreset = ROLE_AVATAR_PRESET_MAP.get(selKey) || ROLE_AVATAR_PRESETS[ROLE_AVATAR_PRESETS.length - 1];
  const visibleItems =
    activeGroup && activeGroup !== '全部'
      ? ROLE_AVATAR_PRESETS.filter((p) => p.group === activeGroup)
      : ROLE_AVATAR_PRESETS;

  return `
    ${
      groupAttr
        ? `<div class="ac-avatar-group-tabs" role="tablist" aria-label="罗小黑角色外观分类">
            ${ROLE_AVATAR_COLLECTIONS.map((g) => {
              const count = g === '全部' ? ROLE_AVATAR_PRESETS.length : ROLE_AVATAR_PRESETS.filter((p) => p.group === g).length;
              return `<button type="button" class="ac-avatar-group-btn ${activeGroup === g ? 'active' : ''}" ${groupAttr}="${esc(g)}">${esc(g)} <small>${count}</small></button>`;
            }).join('')}
          </div>`
        : ''
    }
    <div class="ac-avatar-picker-grid">
      ${visibleItems
        .map((p) => {
          const isSel = selKey === p.id;
          return `
          <button
            type="button"
            class="ac-avatar-pick-btn ${isSel ? 'active' : ''}"
            ${attrName}="${esc(p.id)}"
            data-preset-id="${esc(p.id)}"
            data-look-group="${esc(p.group)}"
            ${extraAttrs}
            title="${esc(`${p.label} · ${p.desc}`)}"
          >
            ${renderRoleAvatar({ id: p.id, name: p.label, avatar: p.id }, 'lg')}
            <span class="ac-avatar-pick-lbl">${esc(p.label)}</span>
          </button>
        `;
        })
        .join('')}
    </div>
    <div class="ac-avatar-pick-caption" data-avatar-caption>
      <b>🐾 ${esc(selPreset.label)}</b>
      <span>${esc(selPreset.desc)}</span>
    </div>
  `;
}

const ROUTE_MODE_LABELS = {
  continuous: { text: '连续回复直通', cls: 'ok' },
  steward: { text: '群管家分配', cls: 'indigo' },
  mention: { text: '显式 @ 点名', cls: 'blue' },
  quote: { text: '引用原消息', cls: 'teal' },
  topic_return: { text: '跨话题回切', cls: 'teal' },
  schedule: { text: '定时调度触发', cls: 'amber' },
  team_egm: { text: '团队 + EGM 自动审核', cls: 'indigo' },
};

export function fmtClock(isoOrMs) {
  if (!isoOrMs) return '';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '';
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function fmtElapsed(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 60000) return `${(n / 1000).toFixed(1)}s`;
  const m = Math.floor(n / 60000);
  const s = Math.round((n % 60000) / 1000);
  return `${m}m${s}s`;
}

function fmtTokens(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(Math.round(num));
}

function fmtCompactInt(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1000).toFixed(1)}k`;
  return Math.round(num).toLocaleString('zh-CN');
}

function hitRatePct(rate) {
  if (rate === null || rate === undefined) return null;
  const n = Number(rate);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(100, n <= 1 ? n * 100 : n);
}

function fmtHitRate(rate) {
  const pct = hitRatePct(rate);
  if (pct === null) return '—';
  return `${pct.toFixed(1)}%`;
}

function quotaToneClass(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return '';
  if (n > 40) return 'ok';
  if (n >= 15) return 'warn';
  return 'danger';
}

export function shortModelName(modelId) {
  const s = String(modelId || '').trim();
  if (!s) return '';
  return s.replace(/^antigravity\//i, '');
}

function classifyClientModelFamily(entryOrId) {
  const id = String(typeof entryOrId === 'string' ? entryOrId : entryOrId?.id || entryOrId?.model || '').toLowerCase();
  const provider = String(typeof entryOrId === 'object' && entryOrId ? entryOrId.provider || '' : '').toLowerCase();
  if (provider === 'antigravity' || provider === 'google' || provider === 'gemini' || id.startsWith('antigravity/') || id.includes('gemini')) {
    return 'gemini';
  }
  if (provider === 'deepseek' || id.includes('deepseek')) return 'deepseek';
  if (provider === 'openai' || provider === 'gpt' || provider === 'codex' || /(?:^|[/._-])(?:gpt|codex|o[134](?:[-.]|$))/.test(id)) {
    return 'codex';
  }
  return 'other';
}

const DONUT_PALETTE = [
  '#007AFF',
  '#5856D6',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#EF4444',
];

const GW_MODEL_TEMPLATES = Object.freeze([
  {
    id: 'deepseek-chat',
    label: 'DeepSeek Chat',
    modelName: 'deepseek-chat',
    providerModel: 'deepseek/deepseek-chat',
    apiBase: 'https://api.deepseek.com/v1',
    customLlmProvider: 'deepseek',
  },
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner',
    modelName: 'deepseek-reasoner',
    providerModel: 'deepseek/deepseek-reasoner',
    apiBase: 'https://api.deepseek.com/v1',
    customLlmProvider: 'deepseek',
  },
  {
    id: 'gemini-openai',
    label: 'Gemini (OpenAI 兼容)',
    modelName: 'gemini-2.5-pro',
    providerModel: 'openai/gemini-2.5-pro',
    apiBase: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    customLlmProvider: 'openai',
  },
  {
    id: 'custom-openai',
    label: '自定义 OpenAI 兼容',
    modelName: 'custom-model',
    providerModel: 'openai/custom-model',
    apiBase: 'https://api.example.com/v1',
    customLlmProvider: 'openai',
  },
]);

function buildSmoothSplinePath(pts, minY = -Infinity, maxY = Infinity) {
  if (!Array.isArray(pts) || pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  const clampY = (y) => Math.min(maxY, Math.max(minY, y));
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function renderKpiIconSvg(kind) {
  if (kind === 'tok') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcTok" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#007AFF"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><path d="M12 2.5L14.6 9.4L21.5 12L14.6 14.6L12 21.5L9.4 14.6L2.5 12L9.4 9.4Z" fill="url(#acIcTok)"/><circle cx="18.5" cy="5.5" r="1.7" fill="#38BDF8"/></svg>`;
  }
  if (kind === 'req') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcReq" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34C759"/><stop offset="100%" stop-color="#0EA5E9"/></linearGradient></defs><circle cx="12" cy="12" r="8.5" fill="none" stroke="url(#acIcReq)" stroke-width="2" stroke-dasharray="38 14" stroke-linecap="round"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="url(#acIcReq)" stroke-width="1.8" opacity="0.72"/><circle cx="12" cy="12" r="2" fill="url(#acIcReq)"/><path d="M12 12L17.2 6.8" stroke="url(#acIcReq)" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (kind === 'cache') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcCache" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0EA5E9"/><stop offset="100%" stop-color="#2DD4BF"/></linearGradient></defs><path d="M13.4 2.5L5.8 13H11.6L10.6 21.5L18.2 11H12.4Z" fill="url(#acIcCache)"/></svg>`;
  }
  if (kind === 'sched_total') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcSchTot" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#007AFF"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><circle cx="12" cy="12.5" r="8" fill="none" stroke="url(#acIcSchTot)" stroke-width="2"/><path d="M12 8V12.6L15.2 14.5M8.5 3.2H15.5" fill="none" stroke="url(#acIcSchTot)" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (kind === 'sched_active') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcSchAct" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34C759"/><stop offset="100%" stop-color="#0EA5E9"/></linearGradient></defs><circle cx="12" cy="12" r="8.5" fill="none" stroke="url(#acIcSchAct)" stroke-width="1.9"/><path d="M10.2 8.6L15.8 12L10.2 15.4Z" fill="url(#acIcSchAct)"/></svg>`;
  }
  if (kind === 'sched_dsh') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcSchDsh" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#5856D6"/><stop offset="100%" stop-color="#EC4899"/></linearGradient></defs><path d="M4.5 9.5A7.5 7.5 0 0 1 18.2 6.8L19.8 8.5M19.5 14.5A7.5 7.5 0 0 1 5.8 17.2L4.2 15.5" fill="none" stroke="url(#acIcSchDsh)" stroke-width="2" stroke-linecap="round"/><path d="M19.8 4.8V8.6H16M4.2 19.2V15.4H8" fill="none" stroke="url(#acIcSchDsh)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (kind === 'sched_local') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcSchLoc" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0EA5E9"/><stop offset="100%" stop-color="#10B981"/></linearGradient></defs><rect x="3.5" y="4.5" width="17" height="15" rx="4" fill="none" stroke="url(#acIcSchLoc)" stroke-width="1.9"/><path d="M7.5 10L10.2 12L7.5 14M12.2 14H16.2" fill="none" stroke="url(#acIcSchLoc)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (kind === 'mcp_tools') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcMcpTl" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#007AFF"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><rect x="3.5" y="3.5" width="7.2" height="7.2" rx="2.2" fill="url(#acIcMcpTl)"/><rect x="13.3" y="3.5" width="7.2" height="7.2" rx="2.2" fill="none" stroke="url(#acIcMcpTl)" stroke-width="1.9"/><rect x="3.5" y="13.3" width="7.2" height="7.2" rx="2.2" fill="none" stroke="url(#acIcMcpTl)" stroke-width="1.9"/><rect x="13.3" y="13.3" width="7.2" height="7.2" rx="2.2" fill="url(#acIcMcpTl)" opacity="0.78"/></svg>`;
  }
  if (kind === 'mcp_tokens') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcMcpTk" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34C759"/><stop offset="100%" stop-color="#0EA5E9"/></linearGradient></defs><circle cx="8.5" cy="12" r="4.2" fill="none" stroke="url(#acIcMcpTk)" stroke-width="2"/><path d="M12.7 12H20.5M17.5 12V15.2M20 12V14.4" fill="none" stroke="url(#acIcMcpTk)" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (kind === 'mcp_guard') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcMcpGd" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#EF4444"/></linearGradient></defs><path d="M12 3L19 6V11.6C19 16.2 16 19.8 12 21.2C8 19.8 5 16.2 5 11.6V6Z" fill="none" stroke="url(#acIcMcpGd)" stroke-width="1.9" stroke-linejoin="round"/><path d="M9.5 12.2L11.3 14L14.8 10.2" fill="none" stroke="url(#acIcMcpGd)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acIcCat" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#5856D6"/><stop offset="100%" stop-color="#EC4899"/></linearGradient></defs><path d="M6.5 8.5L12 5L17.5 8.5M6.5 8.5L12 12L17.5 8.5M6.5 8.5V15.5L12 19L17.5 15.5V8.5M12 12V19" fill="none" stroke="url(#acIcCat)" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="5" r="2" fill="#5856D6"/><circle cx="6.5" cy="15.5" r="2" fill="#0EA5E9"/><circle cx="17.5" cy="15.5" r="2" fill="#EC4899"/></svg>`;
}

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function tomorrowShanghaiYmd() {
  const d = new Date(Date.now() + 86400 * 1000 + SHANGHAI_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtShanghaiDateTime(msOrIso) {
  if (!msOrIso) return '—';
  const ts = typeof msOrIso === 'number' ? msOrIso : Date.parse(String(msOrIso));
  if (!Number.isFinite(ts) || ts <= 0) return String(msOrIso || '—');
  const d = new Date(ts + SHANGHAI_OFFSET_MS);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}

function fmtCountdown(msOrIso) {
  if (!msOrIso) return '未排期';
  const ts = typeof msOrIso === 'number' ? msOrIso : Date.parse(String(msOrIso));
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const diffSec = Math.round((ts - Date.now()) / 1000);
  if (diffSec <= 0) return '即将触发';
  if (diffSec < 60) return `${diffSec} 秒后`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分钟后`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hrs < 24) return remMin > 0 ? `${hrs} 小时 ${remMin} 分后` : `${hrs} 小时后`;
  const days = Math.floor(hrs / 24);
  const remHr = hrs % 24;
  return remHr > 0 ? `${days} 天 ${remHr} 小时后` : `${days} 天后`;
}

function describeScheduleFreq(item) {
  const st = String(item?.scheduleType || item?.freq || 'daily').toLowerCase();
  const tm = item?.time || item?.timeHm || '09:00';
  if (st === 'cron') return `Cron ${item?.cronExpr || '*/30 * * * *'}`;
  if (st === 'interval') return `每 ${item?.intervalMinutes || 30} 分钟`;
  if (st === 'daily') return `每日 ${tm}`;
  if (st === 'weekdays') return `工作日 ${tm}`;
  if (st === 'weekly') {
    const wd = WEEKDAY_LABELS[Number(item?.weekday ?? 1)] || '周一';
    return `每${wd} ${tm}`;
  }
  if (st === 'once') return `单次 ${item?.date || ''} ${tm}`.trim();
  return `${st} ${tm}`;
}

const SCHED_TEMPLATES = Object.freeze([
  {
    id: 'morning-sec',
    label: '每日晨间全网安全与证书巡检',
    engine: 'local',
    name: '每日晨间全网安全与证书巡检',
    scheduleType: 'daily',
    time: '08:30',
    targetType: 'room_message',
    roleId: 'guardian',
    effort: 'medium',
    goal: '请执行每日晨间全网安全巡检：核查近 24 小时 WAF 攻击拦截与反代 502/504 异常、OpenLucky SSL 证书剩余有效期（低于 15 天高亮预警）及异常登录事件，输出结构化晨报。',
  },
  {
    id: 'pve-vps-30m',
    label: '每 30 分钟 PVE/VPS 异常快检',
    engine: 'local',
    name: '每 30 分钟 PVE/VPS 异常快检',
    scheduleType: 'cron',
    cronExpr: '*/30 * * * *',
    targetType: 'room_message',
    roleId: 'operator',
    effort: 'low',
    goal: '执行每 30 分钟基础设施快检：核查 PVE 宿主机与虚拟机运行状态、存储池水位及 VPS 节点连通性与订阅配额状态；正常时输出单行健康回执，异常时给出排障建议。',
  },
  {
    id: 'weekly-infra',
    label: '每周一生成基础设施周报入房',
    engine: 'local',
    name: '每周一生成基础设施周报入房',
    scheduleType: 'weekly',
    weekday: 1,
    time: '09:00',
    targetType: 'room_message',
    roleId: 'chief',
    effort: 'high',
    goal: '请汇总过去 7 天全网运行数据（VPS 与 Clash 订阅流量、Headscale 组网在线率、PVE 资源水位、WAF 拦截统计与模型额度消耗），生成《基础设施运行周报》并发入房间。',
  },
  {
    id: 'dsh-daily-tasks',
    label: '12 机 DSH 每日任务汇总',
    engine: 'dsh',
    name: '12 机 DSH 每日任务汇总',
    freq: 'daily',
    kind: 'tasks',
    time: '20:00',
    effort: 'medium',
    goal: '汇总今日 12 号机 DSH 执行的全部多角色任务、完成率、异常重试与关键产出摘要。',
  },
]);

const MCP_SCOPE_META = Object.freeze({
  read: {
    title: 'read · 只读查询 (18项)',
    badge: 'read',
    tone: 'ok',
    desc: '全栈只读巡检（总览/门户/网关/VPS/组网/反代/PVE/日志/聊天室/定时），默认必选',
  },
  write: {
    title: 'write · 常规运维 (13项)',
    badge: 'write',
    tone: 'blue',
    desc: '门户乐观锁单卡编辑、VPS 探针、OpenLucky 写前自动备份、PVE 快照备份、聊天室与定时调度',
  },
  high_risk: {
    title: '⚠️ high_risk · 高危控制 (8项)',
    badge: 'high_risk',
    tone: 'warn',
    desc: '系统设置/网关路由/删节点/WAF切换/PVE电源与销毁 · 仍受 PVE 受保护 VM 双重确认护栏约束',
  },
  personal_notes: {
    title: 'personal_notes · 随手记',
    badge: 'personal_notes',
    tone: 'teal',
    desc: '个人空间随手记查询、新建、编辑、归档与导出 Markdown 独立授权域',
  },
  personal_ledger: {
    title: '🔒 personal_ledger · 往来账',
    badge: 'personal_ledger',
    tone: 'indigo',
    desc: '个人往来账读写独立授权域 · 强制受二级 PIN 锁 (personal_ledger_lock) 与防爆破保护',
  },
});

const MCP_DOMAIN_FILTERS = Object.freeze([
  { id: 'all', label: '全部', domains: null },
  { id: 'overview', label: '总览系统', domains: ['overview'] },
  { id: 'portal', label: '门户网关', domains: ['portal', 'gateway', 'iconhub'] },
  { id: 'vps', label: 'VPS订阅', domains: ['vps', 'sub'] },
  { id: 'mesh', label: 'Mesh组网', domains: ['mesh'] },
  { id: 'openlucky', label: 'OpenLucky/WAF', domains: ['openlucky'] },
  { id: 'pve', label: 'PVE虚拟化', domains: ['pve'] },
  { id: 'logs', label: '日志审计', domains: ['logs'] },
  { id: 'personal', label: '个人空间', domains: ['personal_notes', 'personal_ledger', 'personal'] },
  { id: 'ai', label: 'AI聊天与定时', domains: ['agent_chat', 'schedules'] },
]);

const MCP_DOMAIN_LABELS = Object.freeze({
  overview: '总览系统',
  portal: '统一门户',
  gateway: '透明网关',
  iconhub: 'IconHub',
  vps: 'VPS节点',
  sub: 'Clash订阅',
  mesh: 'Mesh组网',
  openlucky: 'OpenLucky/WAF',
  pve: 'PVE虚拟化',
  logs: '日志审计',
  personal_notes: '个人随手记',
  personal_ledger: '个人往来账',
  agent_chat: 'Agent聊天室',
  schedules: '定时任务',
});

function buildSampleMcpArgs(tool) {
  if (!tool) return '{}';
  const preset = {
    homenet_health: {},
    overview_get: {},
    settings_get: {},
    audits_list: { page: 1, limit: 10 },
    portal_get: { probe: false },
    gateway_routes_list: {},
    iconhub_list: { search: '' },
    vps_nodes_list: {},
    subscriptions_list: {},
    rules_list: {},
    mesh_overview: {},
    openlucky_overview: {},
    logs_query: { hours: 24, limit: 10 },
    pve_overview: {},
    chat_status: { messageLimit: 5 },
    schedules_list: { includeRemote: true },
    personal_notes_manage: { action: 'list', limit: 10 },
    personal_ledger_lock: { action: 'status' },
    personal_ledger_manage: { action: 'overview' },
    logs_cleanup: { action: 'preview_clear', filters: { hours: 24 } },
  };
  if (Object.prototype.hasOwnProperty.call(preset, tool.name)) {
    return JSON.stringify(preset[tool.name], null, 2);
  }
  const schema = tool.inputSchema || {};
  const props = schema.properties || {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const out = {};
  for (const [k, def] of Object.entries(props)) {
    if (!required.has(k) && Object.keys(out).length >= 3) continue;
    if (Array.isArray(def?.enum) && def.enum.length > 0) {
      out[k] = def.enum[0];
    } else if (def?.type === 'boolean') {
      out[k] = false;
    } else if (def?.type === 'integer' || def?.type === 'number') {
      out[k] = k === 'vmid' ? 100 : k === 'limit' ? 10 : 1;
    } else if (def?.type === 'array') {
      out[k] = [];
    } else if (def?.type === 'object') {
      out[k] = {};
    } else {
      out[k] = '';
    }
  }
  return JSON.stringify(out, null, 2);
}

function copyTextSafe(rawText, toastMsg = '已复制到剪贴板') {
  const str = String(rawText ?? '');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard
      .writeText(str)
      .then(() => toast(toastMsg, 'ok'))
      .catch(() => fallbackCopyExec(str, toastMsg));
    return;
  }
  fallbackCopyExec(str, toastMsg);
}

function fallbackCopyExec(str, toastMsg) {
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(toastMsg, 'ok');
  } catch {
    toast('复制失败，请手动选中复制', 'warn');
  }
}

function renderFamilyBrandSvg(family) {
  if (family === 'gemini') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acFamGem" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient></defs><path d="M12 2C12.8 7.4 16.6 11.2 22 12C16.6 12.8 12.8 16.6 12 22C11.2 16.6 7.4 12.8 2 12C7.4 11.2 11.2 7.4 12 2Z" fill="url(#acFamGem)"/></svg>`;
  }
  if (family === 'deepseek') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acFamDs" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0EA5E9"/><stop offset="100%" stop-color="#10B981"/></linearGradient></defs><path d="M3 13.5C5.6 9.2 9.4 7.5 13.8 8.6C16.8 9.4 19 8.2 21 6.2C20.2 11.4 17.5 15.6 12.2 16.8C8.6 17.6 5.2 16.4 3 13.5Z" fill="url(#acFamDs)"/><path d="M4.5 18.2C7.6 19.6 12.4 19.5 17.5 17" fill="none" stroke="url(#acFamDs)" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (family === 'codex') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="acFamCdx" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#FB7185"/></linearGradient></defs><rect x="3" y="4.5" width="18" height="15" rx="4" fill="none" stroke="url(#acFamCdx)" stroke-width="1.9"/><path d="M7.5 9.5L10.5 12L7.5 14.5M12.5 14.5H16.5" fill="none" stroke="url(#acFamCdx)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="var(--text-secondary)" stroke-width="1.9"/><circle cx="12" cy="12" r="3" fill="var(--text-secondary)"/></svg>`;
}

function renderSparklineSvg(daily = []) {
  const vals = (Array.isArray(daily) ? daily : []).slice(-14).map((d) => Number(d.totalTokens || 0));
  if (vals.length < 2) return '';
  const max = Math.max(1, ...vals);
  const W = 112;
  const H = 36;
  const padX = 4;
  const padY = 5;
  const pts = vals.map((v, i) => ({
    x: padX + (i / (vals.length - 1)) * (W - padX * 2),
    y: H - padY - (v / max) * (H - padY * 2),
  }));
  const lineD = buildSmoothSplinePath(pts, padY, H - padY);
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${H} L ${pts[0].x.toFixed(1)} ${H} Z`;
  const last = pts[pts.length - 1];
  return `
    <svg class="ac-spark-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <defs>
        <linearGradient id="acSparkLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#007AFF"/>
          <stop offset="100%" stop-color="#5856D6"/>
        </linearGradient>
        <linearGradient id="acSparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#007AFF" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="#5856D6" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#acSparkFill)"/>
      <path d="${lineD}" fill="none" stroke="url(#acSparkLine)" stroke-width="2" stroke-linecap="round"/>
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="5.5" fill="#007AFF" fill-opacity="0.22" class="ac-spark-pulse"/>
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.8" fill="#007AFF" stroke="var(--ios-surface)" stroke-width="1.2"/>
    </svg>
  `;
}

function renderArcGaugeSvg(pct) {
  const safePct = pct === null || pct === undefined ? 0 : Math.min(100, Math.max(0, Number(pct)));
  const r = 42;
  const cx = 58;
  const cy = 54;
  const semiC = Math.PI * r;
  const dashOff = semiC * (1 - safePct / 100);
  const rad = Math.PI * (1 - safePct / 100);
  const tipX = cx + r * Math.cos(rad);
  const tipY = cy - r * Math.sin(rad);
  return `
    <svg class="ac-arc-svg" viewBox="0 0 116 62" aria-hidden="true">
      <defs>
        <linearGradient id="acArcGrad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#0EA5E9"/>
          <stop offset="100%" stop-color="#2DD4BF"/>
        </linearGradient>
      </defs>
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="var(--ios-seg-track)" stroke-width="7.5" stroke-linecap="round"/>
      ${
        safePct > 0
          ? `<path class="ac-arc-val" style="--ring-c:${semiC.toFixed(1)};" d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="url(#acArcGrad)" stroke-width="7.5" stroke-linecap="round" stroke-dasharray="${semiC.toFixed(1)}" stroke-dashoffset="${dashOff.toFixed(1)}"/>`
          : ''
      }
      ${
        pct !== null && pct !== undefined && safePct > 0
          ? `<circle cx="${tipX.toFixed(1)}" cy="${tipY.toFixed(1)}" r="6" fill="#2DD4BF" fill-opacity="0.28"/><circle cx="${tipX.toFixed(1)}" cy="${tipY.toFixed(1)}" r="3.4" fill="#0EA5E9" stroke="var(--ios-surface)" stroke-width="1.4"/>`
          : ''
      }
    </svg>
  `;
}

function renderGeminiRingTile(label, bucket, gradId) {
  const pct = Math.min(100, Math.max(0, Number(bucket?.remainingPct ?? 0)));
  const tone = quotaToneClass(pct);
  const [c1, c2] =
    tone === 'ok'
      ? ['#22C55E', '#0EA5E9']
      : tone === 'warn'
        ? ['#F59E0B', '#FB923C']
        : ['#F43F5E', '#EF4444'];
  const r = 31;
  const c = 2 * Math.PI * r;
  const off = c * (1 - pct / 100);
  return `
    <div class="ac-ring-tile">
      <div class="ac-ring-gauge-box">
        <svg class="ac-ring-gauge-svg" viewBox="0 0 78 78" aria-hidden="true">
          <defs>
            <linearGradient id="${esc(gradId)}" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="${c1}"/>
              <stop offset="100%" stop-color="${c2}"/>
            </linearGradient>
          </defs>
          <circle cx="39" cy="39" r="${r}" fill="none" stroke="var(--ios-seg-track)" stroke-width="6.5"/>
          ${
            pct > 0
              ? `<circle class="ac-ring-anim" style="--ring-c:${c.toFixed(1)};" cx="39" cy="39" r="${r}" fill="none" stroke="url(#${esc(gradId)})" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/>`
              : ''
          }
        </svg>
        <div class="ac-ring-gauge-center">
          <span class="ac-ring-gauge-pct">${esc(String(Math.round(pct)))}%</span>
          <span class="ac-ring-gauge-lbl">${esc(label)}</span>
        </div>
      </div>
      <span class="ac-pill ${tone || 'blue'} mono" style="font-size:10px;">${esc(bucket?.resetLabel || '正常计费周期')}</span>
    </div>
  `;
}

const COMPOSER_SKILLS = Object.freeze([
  {
    id: 'inspect',
    cmd: '/巡检',
    label: '全网健康快检',
    desc: '汇总 PVE、VPS 节点、Mesh 组网与反代证书实时状态',
    teamEgm: false,
  },
  {
    id: 'pve',
    cmd: '/PVE',
    label: '宿主机与虚拟机检查',
    desc: '检查 PVE 宿主机负载、VM/LXC 运行状态与存储池水位',
    teamEgm: false,
  },
  {
    id: 'ssl',
    cmd: '/反代证书',
    label: 'OpenLucky 与 SSL 核查',
    desc: '核查站点反代规则、公网/内网配对及 SSL 证书到期时间',
    teamEgm: false,
  },
  {
    id: 'waf',
    cmd: '/WAF日志',
    label: '安全异常排查',
    desc: '排查近 24h WAF 拦截、反代 5xx 异常与高频攻击源 IP',
    teamEgm: false,
  },
  {
    id: 'note',
    cmd: '/随手记',
    label: '快速记录随手记',
    desc: '将下方内容整理归档到「个人空间 → 随手记」',
    teamEgm: false,
  },
  {
    id: 'team-egm',
    cmd: '/团队审核',
    label: '多角色 + EGM 复核',
    desc: '拉起多角色协同拆解，并开启 EGM 双路独立审核复核',
    teamEgm: true,
  },
]);

export function renderMarkdownLite(raw) {
  const text = String(raw || '');
  const blocks = text.split(/```([\s\S]*?)```/g);
  let out = '';
  for (let i = 0; i < blocks.length; i += 1) {
    if (i % 2 === 1) {
      const lines = blocks[i].split('\n');
      const lang = lines[0]?.trim() || 'code';
      const body = lines.length > 1 ? lines.slice(1).join('\n') : blocks[i];
      out += `<div class="ac-code-block"><div class="ac-code-head"><span class="mono">${esc(lang)}</span><button type="button" class="ac-btn subtle sm ac-code-copy-btn" data-ac-copy="${esc(body)}">复制</button></div><pre class="ac-code">${esc(body)}</pre></div>`;
    } else {
      const inlineParts = blocks[i].split(/(`[^`]+`)/g);
      const renderedText = inlineParts
        .map((part) => {
          if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
            return `<code class="ac-inline-code">${esc(part.slice(1, -1))}</code>`;
          }
          return esc(part)
            .replace(
              /(^|[\s(（【\[,，。！？:：;；])@([\u4e00-\u9fa5A-Za-z0-9_-]{1,20})/g,
              '$1<span class="ac-inline-label is-mention">@$2</span>'
            )
            .replace(
              /(^|[\s(（])(\/(?:巡检|PVE|反代证书|WAF日志|随手记|团队审核|[a-zA-Z][\w-]{1,24}))(?=$|[\s)），。！？,;:：])/g,
              '$1<span class="ac-inline-label is-skill">✦ $2</span>'
            )
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        })
        .join('');
      const lines = renderedText.split('\n');
      let inUl = false;
      for (const line of lines) {
        if (/^[-•]\s+/.test(line)) {
          if (!inUl) {
            out += '<ul>';
            inUl = true;
          }
          out += `<li>${line.replace(/^[-•]\s+/, '')}</li>`;
        } else {
          if (inUl) {
            out += '</ul>';
            inUl = false;
          }
          if (line.trim()) out += `<p>${line}</p>`;
        }
      }
      if (inUl) out += '</ul>';
    }
  }
  return out || '<p></p>';
}

export function normalizeRoomContract(rawRoom) {
  if (!rawRoom || typeof rawRoom !== 'object') return null;
  const isAsst = rawRoom.id === ASSISTANT_ROOM_ID || rawRoom.kind === 'assistant';
  return {
    ...rawRoom,
    kind: isAsst ? 'assistant' : 'channel',
    origin: rawRoom.origin || (isAsst ? 'system' : 'manual'),
    archived: Boolean(rawRoom.archived),
    pinned: Boolean(rawRoom.pinned),
    members: Array.isArray(rawRoom.members)
      ? rawRoom.members
      : Array.isArray(rawRoom.memberRoleIds)
        ? rawRoom.memberRoleIds
        : [],
  };
}

export function normalizeRoomsList(rawRooms = []) {
  const list = (Array.isArray(rawRooms) ? rawRooms : [])
    .map(normalizeRoomContract)
    .filter(Boolean);
  if (!list.some((r) => isAssistantRoom(r))) {
    list.unshift({
      id: ASSISTANT_ROOM_ID,
      name: '主助理 · 小黑',
      description: '1v1 个人常驻助理 · 与 Work 右侧悬浮栏互通，复杂任务自动拉起 #频道 多角色协同',
      topic: '1v1 个人常驻助理 · 与 Work 右侧悬浮栏互通，复杂任务自动拉起 #频道 多角色协同',
      kind: 'assistant',
      origin: 'system',
      archived: false,
      pinned: true,
      members: ['chief'],
      memberRoleIds: ['chief'],
      runningCount: 0,
      pendingApprovalCount: 0,
      messageCount: 0,
      lastMessagePreview: '',
    });
  }
  return list;
}

export async function patchChannelRoom(roomId, patch) {
  if (!roomId || !patch || typeof patch !== 'object') return null;
  const path = `/api/agent-chat/rooms/${encodeURIComponent(roomId)}`;
  try {
    const res = await apiPatch(path, patch);
    return res?.room ? normalizeRoomContract(res.room) : null;
  } catch (err) {
    if (err?.status === 404 || err?.status === 405) {
      const fallbackRes = await apiPut(path, patch);
      return fallbackRes?.room ? normalizeRoomContract(fallbackRes.room) : null;
    }
    throw err;
  }
}

const PANEL_TONES = new Set(['blue', 'indigo', 'teal', 'ok', 'warn', 'danger']);

function normalizePanelTone(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'green' || s === 'success') return 'ok';
  if (s === 'amber' || s === 'warning' || s === 'yellow') return 'warn';
  if (s === 'red' || s === 'error' || s === 'critical') return 'danger';
  if (s === 'purple' || s === 'violet') return 'indigo';
  if (s === 'cyan') return 'teal';
  return PANEL_TONES.has(s) ? s : 'blue';
}

export function extractLegacyPanelSnapshot(rawContent) {
  const text = String(rawContent || '');
  const markerRe = /(?:^|\n)📊\s*(?:\*\*)?实时面板数据快照(?:\*\*)?[:：]?\s*\n/;
  const match = text.match(markerRe);
  if (!match || typeof match.index !== 'number') {
    return { cleanedContent: text, fallbackCards: [] };
  }

  const before = text.slice(0, match.index).trimEnd();
  const afterStart = match.index + match[0].length;
  const rest = text.slice(afterStart);
  const restLines = rest.split('\n');
  const snapLines = [];
  let consumeCount = 0;

  for (let i = 0; i < restLines.length; i += 1) {
    const line = restLines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      if (snapLines.length > 0) {
        consumeCount = i + 1;
        break;
      }
      consumeCount = i + 1;
      continue;
    }
    if (/^[-•*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      snapLines.push(trimmed.replace(/^(?:[-•*]|\d+\.)\s+/, ''));
      consumeCount = i + 1;
    } else if (snapLines.length === 0 && trimmed.length <= 120 && /[:：]/.test(trimmed)) {
      snapLines.push(trimmed);
      consumeCount = i + 1;
    } else {
      break;
    }
  }

  if (snapLines.length === 0) {
    return { cleanedContent: text, fallbackCards: [] };
  }

  const trailing = restLines.slice(consumeCount).join('\n').trimStart();
  const cleanedContent = [before, trailing].filter(Boolean).join('\n\n').trim();

  const kpis = [];
  const items = [];
  for (const rawLine of snapLines) {
    const cleanLine = rawLine.replace(/\*\*/g, '').replace(/`/g, '').trim();
    const pair = cleanLine.match(/^([^:：]{1,22})[:：]\s*(.+)$/);
    if (pair && kpis.length < 4 && pair[2].length <= 16) {
      const lbl = pair[1].trim();
      const val = pair[2].trim();
      const lower = `${lbl} ${val}`.toLowerCase();
      const isZeroAlert = /^0(?:\s*(?:项|条|个|次|台))?$/.test(val);
      const tone = isZeroAlert
        ? 'ok'
        : /异常|告警|失败|离线|错误|拦截|危|danger|error/.test(lower)
          ? 'warn'
          : /正常|在线|健康|通过|running|ok/.test(lower)
            ? 'ok'
            : 'blue';
      kpis.push({ label: lbl, value: val, sub: '', tone });
    } else if (items.length < 5) {
      if (pair) {
        items.push({ name: pair[1].trim(), meta: pair[2].trim(), status: '', tone: 'blue' });
      } else {
        items.push({ name: cleanLine, meta: '', status: '', tone: 'blue' });
      }
    }
  }

  if (!kpis.length && !items.length) {
    return { cleanedContent: text, fallbackCards: [] };
  }

  return {
    cleanedContent,
    fallbackCards: [
      {
        view: 'home',
        title: '实时面板数据快照',
        badge: '面板快照',
        tone: 'blue',
        kpis,
        items,
        foot: '来自历史消息的实时数据快照',
        actionLabel: '查看首页 ↗',
        actionView: 'home',
      },
    ],
  };
}

export function renderPanelCardsHtml(panelCards, { compact = false } = {}) {
  if (!Array.isArray(panelCards) || panelCards.length === 0) return '';
  const cardsHtml = panelCards
    .filter((c) => c && typeof c === 'object')
    .map((card) => {
      const tone = normalizePanelTone(card.tone);
      const kpis = Array.isArray(card.kpis) ? card.kpis.slice(0, 6) : [];
      const items = Array.isArray(card.items) ? card.items.slice(0, 5) : [];
      const actionView = String(card.actionView || card.view || '').trim();
      const actionLabel = String(card.actionLabel || '查看面板 ↗').trim();

      const kpisHtml = kpis.length
        ? `
          <div class="ac-panel-kpis">
            ${kpis
              .map((kpi) => {
                const kt = normalizePanelTone(kpi?.tone || tone);
                return `
                  <div class="ac-panel-kpi tone-${esc(kt)}">
                    <span class="ac-panel-kpi-label">${esc(kpi?.label || '')}</span>
                    <span class="ac-panel-kpi-val mono">${esc(String(kpi?.value ?? '—'))}</span>
                    ${kpi?.sub ? `<span class="ac-panel-kpi-sub">${esc(kpi.sub)}</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

      const itemsHtml = items.length
        ? `
          <div class="ac-panel-items">
            ${items
              .map((it) => {
                const itTone = normalizePanelTone(it?.tone || 'blue');
                return `
                  <div class="ac-panel-item">
                    <div class="ac-panel-item-main">
                      <span class="ac-panel-item-name">${esc(it?.name || '')}</span>
                      ${it?.meta ? `<span class="ac-panel-item-meta">${esc(it.meta)}</span>` : ''}
                    </div>
                    ${it?.status ? `<span class="ac-pill ${esc(itTone)} ac-panel-item-st">${esc(it.status)}</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

      return `
        <div class="ac-panel-card tone-${esc(tone)}" data-panel-view="${esc(card.view || '')}">
          <div class="ac-panel-head">
            <div class="ac-panel-head-left">
              <span class="ac-panel-dot tone-${esc(tone)}" aria-hidden="true"></span>
              <strong class="ac-panel-title">${esc(card.title || '实时面板摘要')}</strong>
              ${card.badge ? `<span class="ac-pill ${esc(tone)}">${esc(card.badge)}</span>` : ''}
            </div>
            ${
              actionView
                ? `<button type="button" class="ac-panel-jump" data-panel-nav-view="${esc(actionView)}">${esc(actionLabel)}</button>`
                : ''
            }
          </div>
          ${kpisHtml}
          ${itemsHtml}
          ${card.foot ? `<div class="ac-panel-foot">${esc(card.foot)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  if (!cardsHtml) return '';
  return `<div class="ac-panel-cards ${compact ? 'is-compact' : ''}">${cardsHtml}</div>`;
}

export function renderSpawnedChannelCardHtml(
  spawnedChannel,
  roles = [],
  { editingKey = '', draftName = '', cardKey = '' } = {}
) {
  if (!spawnedChannel || typeof spawnedChannel !== 'object') return '';
  const sc = spawnedChannel;
  const roomId = String(sc.roomId || '');
  const name = String(sc.name || '协同频道');
  const exists = sc.exists !== false;
  const runningCount = Number(sc.runningCount || 0);
  const pendingApprovalCount = Number(sc.pendingApprovalCount || 0);
  const messageCount = Number(sc.messageCount || 0);
  const effectiveCardKey = cardKey || `spawn-${roomId}`;
  const isEditing = Boolean(editingKey && editingKey === effectiveCardKey && exists);

  const rMap = new Map((Array.isArray(roles) ? roles : []).map((r) => [r.id, r]));
  let memberRoles = [];
  if (Array.isArray(sc.memberRoles) && sc.memberRoles.length > 0) {
    memberRoles = sc.memberRoles.map((mr) => {
      if (typeof mr === 'string') return rMap.get(mr) || { id: mr, name: mr };
      return { ...(rMap.get(mr?.id) || {}), ...mr };
    });
  } else if (Array.isArray(sc.memberRoleIds) && sc.memberRoleIds.length > 0) {
    memberRoles = sc.memberRoleIds.map((rid) => rMap.get(rid) || { id: rid, name: rid });
  }

  let statusHtml = '';
  if (!exists) {
    statusHtml = `<span class="ac-pill">频道已移除</span>`;
  } else if (runningCount > 0) {
    statusHtml = `<span class="ac-pill blue"><span class="ac-pulse"></span>● ${esc(String(runningCount))} 角色协同中…</span>`;
  } else if (pendingApprovalCount > 0) {
    statusHtml = `<span class="ac-pill warn">🛡️ ${esc(String(pendingApprovalCount))} 项待审批</span>`;
  } else {
    statusHtml = `<span class="ac-pill ok">✓ ${esc(String(messageCount))} 条协作进展</span>`;
  }

  const avatarsHtml = memberRoles.length
    ? `
      <div class="ac-spawn-avatars" aria-label="协同角色">
        ${memberRoles
          .slice(0, 6)
          .map(
            (mr) =>
              `<span class="ac-spawn-av-item" title="${esc(mr.name || mr.id || '角色')}">${renderRoleAvatar(mr, 'xs')}</span>`
          )
          .join('')}
        ${memberRoles.length > 6 ? `<span class="ac-spawn-av-more mono">+${memberRoles.length - 6}</span>` : ''}
      </div>
    `
    : '';

  const previewText = String(sc.lastMessagePreview || sc.reason || '').trim();

  return `
    <div class="ac-spawn-channel-card" data-spawn-channel-card="${esc(roomId)}" data-spawn-card-key="${esc(effectiveCardKey)}">
      <div class="ac-spawn-top">
        <span class="ac-spawn-tag">✦ 已自动新建协同频道</span>
        ${statusHtml}
      </div>
      <div class="ac-spawn-mid">
        <div class="ac-spawn-title-wrap">
          ${
            isEditing
              ? `
              <div class="ac-spawn-rename-box">
                <span class="ac-spawn-hash">#</span>
                <input
                  type="text"
                  class="ac-input ac-spawn-rename-input"
                  data-spawn-rename-input="${esc(roomId)}"
                  data-spawn-card-key="${esc(effectiveCardKey)}"
                  maxlength="40"
                  value="${esc(draftName || name)}"
                  aria-label="编辑协同频道名称"
                />
              </div>
            `
              : `
              <strong
                class="ac-spawn-name"
                data-spawn-title-dbl="${esc(roomId)}"
                data-spawn-card-key="${esc(effectiveCardKey)}"
                data-spawn-cur-name="${esc(name)}"
                title="双击或点击改名直接修改频道名称"
              ># ${esc(name)}</strong>
              ${
                exists
                  ? `<button
                      type="button"
                      class="ac-btn subtle sm ac-spawn-edit-btn"
                      data-spawn-rename-btn="${esc(roomId)}"
                      data-spawn-card-key="${esc(effectiveCardKey)}"
                      data-spawn-cur-name="${esc(name)}"
                      title="原地修改协同频道名称"
                    >✎ 改名</button>`
                  : ''
              }
            `
          }
        </div>
        ${avatarsHtml}
      </div>
      ${
        previewText
          ? `<div class="ac-spawn-preview" title="${esc(previewText)}">${esc(previewText)}</div>`
          : ''
      }
      <div class="ac-spawn-foot">
        ${
          exists
            ? `<button type="button" class="ac-btn primary sm ac-spawn-enter-btn" data-enter-spawn-channel="${esc(roomId)}">进入 #${esc(name)} 查看 ↗</button>`
            : `<button type="button" class="ac-btn subtle sm ac-spawn-enter-btn" disabled>频道已不可用</button>`
        }
      </div>
    </div>
  `;
}

export async function renderAgentHubView(hostEl, ctx, options = {}) {
  let destroyed = false;
  let pollTimer = null;

  const pageMode = ['chat', 'schedules', 'usage', 'settings'].includes(options?.mode)
    ? options.mode
    : 'chat';
  let activeTab =
    pageMode === 'schedules'
      ? 'schedules'
      : pageMode === 'usage'
        ? 'usage'
        : pageMode === 'settings'
          ? 'settings'
          : 'chat';
  let settingsSection = 'all'; // 'dsh' | 'mcp' | 'all'
  let focusedRoleId = '';
  let returnRoomId = '';
  let roleDetailDraft = null;
  let roleDetailAvatarGroup = '全部';
  let roleDetailSaving = false;
  let openRoleAvatarPickerId = '';
  let inlineAvatarGroup = '全部';
  let savingRoleAvatarId = '';
  let pendingRoomId = '';
  let pendingJumpMsgId = '';
  let pendingDraftAt = '';
  let pendingFocusComposer = false;
  let pendingOpenCreateRole = false;
  let pendingOpenCreateChannel = false;

  let rightTab = 'tasks'; // tasks | artifacts | members
  let inspectorCollapsed = false;
  let ctxPopoverOpen = false;
  let composerText = '';
  let teamEgmMode = false;
  let forceSpawnChannel = false;
  let inFlightPolicy = 'auto'; // auto | interrupt_merge | guide | parallel
  let replyTarget = null; // { id, sender, excerpt, time, roleId }
  let sending = false;
  let mentionOpen = false;
  let mentionIdx = 0;
  let mentionCandidates = [];
  let selectedMentionRoleIds = [];
  let selectedSkillIds = [];
  let skillMenuOpen = false;
  let skillMenuIdx = 0;
  let skillCandidates = [...COMPOSER_SKILLS];
  let openTraceIds = new Set();
  let isImeComposing = false;

  // Inline rename states (channel header + spawned channel cards)
  let editingHeaderRoomId = '';
  let editingHeaderDraftName = '';
  let editingSpawnCardKey = '';
  let editingSpawnDraftName = '';
  let renamingBusy = false;

  // Usage & Quota tab state
  let usageDays = 7; // 7 | 30 | 90
  let usageFamilyFilter = 'all'; // all | gemini | codex | deepseek
  let usageTrendMode = 'combo'; // combo | area
  let usageLoading = false;
  let usageError = '';
  let usageData = null;
  let gatewayProbe = null;
  let gatewayProbing = false;
  let geminiRefreshing = false;

  // Gateway bidirectional model management state
  let gwSyncing = false;
  let gwFormMode = ''; // '' | 'add' | 'edit'
  let gwFormEditingId = '';
  let gwFormAdvancedOpen = false;
  let gwFormAdvancedTouched = false;
  let gwFormBusy = false;
  let gwConfirmDeleteId = '';
  let gwFormDraft = {
    modelName: '',
    providerModel: '',
    apiBase: '',
    apiKey: '',
    customLlmProvider: '',
    rpm: '',
    tpm: '',
    timeout: '',
    baseModel: '',
  };

  // Tab 2: ⏰ 定时任务 state
  let schedulesLoading = false;
  let schedulesError = '';
  let schedulesData = null; // { items, dshSynced, dshError, summary }
  let schedEngineFilter = 'all'; // all | local | dsh
  let schedFormMode = ''; // '' | 'add' | 'edit'
  let schedFormEditingId = '';
  let schedFormBusy = false;
  let schedRunningKey = '';
  let schedConfirmDeleteKey = '';
  let schedExpandedRunsKey = ''; // `${engine}:${id}`
  let schedRunsByKey = new Map(); // key -> { loading, items, error }
  let schedOpenRunDetailKey = ''; // `${engine}:${reportId}`
  let schedRunDetailByKey = new Map(); // key -> { loading, detail, error }

  // Server state (declared before draft helpers to prevent TDZ)
  let loading = true;
  let loadError = '';
  let config = null;
  let connection = null;
  let aiEngineStatus = null;
  let roles = [];
  let models = [];
  let rooms = [];
  let activeRoomId = '';
  let messages = [];
  let activeSubagents = [];
  let contextStats = null;
  let artifacts = [];

  function createDefaultSchedDraft() {
    return {
      engine: 'local',
      name: '',
      goal: '',
      scheduleType: 'daily',
      freq: 'daily',
      kind: 'custom',
      cronExpr: '*/30 * * * *',
      intervalMinutes: '30',
      time: '09:00',
      date: tomorrowShanghaiYmd(),
      weekday: '1',
      targetType: 'room_message',
      roomId: activeRoomId || rooms[0]?.id || 'room-homelab-hub',
      roleId: 'chief',
      model: '',
      effort: 'medium',
      enabled: true,
    };
  }
  let schedFormDraft = createDefaultSchedDraft();

  // Tab 4: 🔌 MCP 底座接入 state
  let mcpLoading = false;
  let mcpError = '';
  let mcpData = null; // overview payload
  let mcpTokenName = '';
  let mcpTokenScopes = new Set(['read']);
  let mcpCreatingToken = false;
  let lastCreatedRawToken = '';
  let lastCreatedTokenName = '';
  let mcpConfirmDeleteTokenId = '';
  let mcpActiveGuideId = 'dsh-agy';
  let mcpDomainFilter = 'all';
  let mcpScopeFilter = 'all';
  let mcpToolSearch = '';
  let mcpSelectedToolName = '';
  let mcpTestArgsText = '{}';
  let mcpTestingTool = false;
  let mcpTestResult = null;

  function roleMap() {
    const m = new Map();
    for (const r of roles) m.set(r.id, r);
    return m;
  }

  function activeRoom() {
    return rooms.find((r) => r.id === activeRoomId) || rooms[0] || null;
  }

  function syncGlobalAiSummary() {
    if (!ctx?.store) return;
    const curState = ctx.store.get();
    const prev = curState.aiSummary || {};

    let runningCount = prev.runningCount ?? 0;
    if (pageMode === 'chat' || rooms.length > 0) {
      const roomsRun = rooms.reduce((acc, rm) => acc + Number(rm.runningCount || 0), 0);
      runningCount = Math.max(activeSubagents.length, roomsRun);
    }

    let schedulesLabel = prev.schedulesLabel ?? '';
    if (schedulesData?.summary) {
      const st = Number(schedulesData.summary.total || 0);
      const se = Number(schedulesData.summary.enabledCount || 0);
      schedulesLabel = st > 0 ? `${se}/${st}` : '';
    }

    let modelsLabel = prev.modelsLabel ?? '';
    const catSource = Array.isArray(usageData?.catalog) && usageData.catalog.length ? usageData.catalog : models;
    if (Array.isArray(catSource) && catSource.length > 0) {
      const avail = catSource.filter((m) => m.available !== false).length;
      modelsLabel = avail > 0 ? String(avail) : '';
    }

    const toolsCount = Number(
      mcpData?.stats?.toolsTotal || mcpData?.toolsCatalog?.length || prev.toolsCount || 42
    );

    if (
      prev.runningCount !== runningCount ||
      prev.schedulesLabel !== schedulesLabel ||
      prev.modelsLabel !== modelsLabel ||
      prev.toolsCount !== toolsCount
    ) {
      ctx.store.set({
        aiSummary: {
          runningCount,
          schedulesLabel,
          modelsLabel,
          toolsCount,
        },
      });
    }
  }

  function updateSidebarBadge() {
    syncGlobalAiSummary();
    const badge = document.querySelector('[data-nav-badge="agent-chat"]');
    if (!badge) return;
    const running = activeSubagents.length;
    if (running > 0) {
      badge.textContent = `${running} 运行中`;
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }

  function flashMessageInDom(targetMsgId) {
    if (!targetMsgId) return;
    const el = hostEl.querySelector(`[data-msg-id="${CSS.escape(targetMsgId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  }

  function absorbRouteParams(rp) {
    if (!rp || typeof rp !== 'object') return false;
    let touched = false;
    if (rp.roomId) {
      pendingRoomId = String(rp.roomId);
      touched = true;
    }
    if (rp.jumpMsgId) {
      pendingJumpMsgId = String(rp.jumpMsgId);
      touched = true;
    }
    if (rp.draftAt) {
      pendingDraftAt = String(rp.draftAt);
      touched = true;
    }
    if (rp.focusComposer) {
      pendingFocusComposer = true;
      touched = true;
    }
    if (rp.openCreateRole) {
      pendingOpenCreateRole = true;
      touched = true;
    }
    if (rp.openCreateChannel) {
      pendingOpenCreateChannel = true;
      touched = true;
    }
    if (pageMode === 'settings') {
      if (rp.section === 'dsh' || rp.section === 'mcp' || rp.section === 'all') {
        settingsSection = rp.section;
        touched = true;
      } else if (rp.tab === 'mcp') {
        settingsSection = 'mcp';
        touched = true;
      } else if (rp.openDrawer === 'connection') {
        settingsSection = 'dsh';
        touched = true;
      }
      if (rp.focusRoleId) {
        focusedRoleId = String(rp.focusRoleId);
        roleDetailDraft = null;
        roleDetailAvatarGroup = '全部';
        settingsSection = 'dsh';
        touched = true;
      }
      if (rp.returnRoomId) {
        returnRoomId = String(rp.returnRoomId);
        touched = true;
      }
    }
    return touched;
  }

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function broadcastChannelsSync(source = 'agent-chat') {
    if (ctx?.store) {
      ctx.store.set({
        channelsList: rooms,
        rolesList: roles,
        ...(activeRoomId ? { activeChannelId: activeRoomId } : {}),
      });
    }
    window.dispatchEvent(
      new CustomEvent('homenet:channels-sync', {
        detail: {
          rooms,
          roles,
          activeRoomId,
          source,
        },
      })
    );
  }

  function syncRoomsFromSpawnedMessages(msgList = []) {
    let roomsTouched = false;
    let missingRoomDetected = false;
    for (const m of msgList) {
      const sc = m?.spawnedChannel;
      if (!sc || !sc.roomId) continue;
      const idx = rooms.findIndex((r) => r.id === sc.roomId);
      if (idx >= 0) {
        const cur = rooms[idx];
        const nextName = sc.name || cur.name;
        const nextRun = sc.runningCount ?? cur.runningCount ?? 0;
        const nextPend = sc.pendingApprovalCount ?? cur.pendingApprovalCount ?? 0;
        const nextMsgCnt = sc.messageCount ?? cur.messageCount ?? 0;
        const nextPrev = sc.lastMessagePreview ?? cur.lastMessagePreview ?? '';
        const nextArch = sc.archived !== undefined ? Boolean(sc.archived) : Boolean(cur.archived);
        if (
          cur.name !== nextName ||
          cur.runningCount !== nextRun ||
          cur.pendingApprovalCount !== nextPend ||
          cur.messageCount !== nextMsgCnt ||
          cur.lastMessagePreview !== nextPrev ||
          Boolean(cur.archived) !== nextArch
        ) {
          rooms[idx] = {
            ...cur,
            name: nextName,
            runningCount: nextRun,
            pendingApprovalCount: nextPend,
            messageCount: nextMsgCnt,
            lastMessagePreview: nextPrev,
            archived: nextArch,
            updatedAt: sc.updatedAt || cur.updatedAt,
          };
          roomsTouched = true;
        }
      } else if (sc.exists !== false) {
        rooms = [
          ...rooms,
          normalizeRoomContract({
            id: sc.roomId,
            name: sc.name || '协同频道',
            topic: sc.reason || '主助理自动派生的多角色协同频道',
            kind: 'channel',
            origin: 'assistant_spawn',
            parentRoomId: ASSISTANT_ROOM_ID,
            spawnedByMsgId: m.id,
            archived: Boolean(sc.archived),
            pinned: false,
            members: Array.isArray(sc.memberRoleIds) ? sc.memberRoleIds : [],
            memberRoleIds: Array.isArray(sc.memberRoleIds) ? sc.memberRoleIds : [],
            runningCount: Number(sc.runningCount || 0),
            pendingApprovalCount: Number(sc.pendingApprovalCount || 0),
            messageCount: Number(sc.messageCount || 0),
            lastMessagePreview: sc.lastMessagePreview || '',
            updatedAt: sc.updatedAt || m.updatedAt || m.createdAt,
          }),
        ];
        roomsTouched = true;
        missingRoomDetected = true;
      }
    }
    if (roomsTouched) {
      broadcastChannelsSync('agent-chat');
      syncGlobalAiSummary();
    }
    if (missingRoomDetected) {
      apiGet('/api/agent-chat/bootstrap')
        .then((boot) => {
          if (destroyed || !Array.isArray(boot?.rooms)) return;
          rooms = normalizeRoomsList(boot.rooms);
          broadcastChannelsSync('agent-chat');
          syncGlobalAiSummary();
        })
        .catch(() => {});
    }
  }

  async function handlePatchRoom(targetRoomId, patch, toastMsg = '') {
    if (!targetRoomId || renamingBusy) return null;
    renamingBusy = true;
    try {
      const updated = await patchChannelRoom(targetRoomId, patch);
      if (destroyed) return null;
      if (updated) {
        const idx = rooms.findIndex((r) => r.id === updated.id);
        if (idx >= 0) {
          rooms[idx] = { ...rooms[idx], ...updated };
        } else {
          rooms = [...rooms, updated];
        }
        messages = messages.map((m) => {
          if (m?.spawnedChannel?.roomId === updated.id) {
            return {
              ...m,
              spawnedChannel: {
                ...m.spawnedChannel,
                name: updated.name || m.spawnedChannel.name,
                archived: Boolean(updated.archived),
              },
            };
          }
          return m;
        });
      }
      editingHeaderRoomId = '';
      editingHeaderDraftName = '';
      editingSpawnCardKey = '';
      editingSpawnDraftName = '';
      broadcastChannelsSync('agent-chat');
      syncGlobalAiSummary();
      if (toastMsg) toast(toastMsg, 'ok');
      render({ preserveFocus: false });
      return updated;
    } catch (err) {
      if (!destroyed) toast(err?.message || '更新频道失败', 'danger');
      return null;
    } finally {
      renamingBusy = false;
    }
  }

  function schedulePoll() {
    stopPolling();
    if (destroyed || pageMode !== 'chat' || !activeRoomId) return;
    const hasActive =
      activeSubagents.length > 0 ||
      messages.some(
        (m) =>
          m.status === 'queued' ||
          m.status === 'running' ||
          Number(m.spawnedChannel?.runningCount || 0) > 0
      );
    const delay = document.hidden ? 12000 : hasActive ? 1800 : 8000;
    pollTimer = setTimeout(async () => {
      if (destroyed) return;
      await fetchRoomMessages({ silent: true, scrollBottom: false });
      schedulePoll();
    }, delay);
  }

  async function selectChannelInPlace(targetRoomId, { jumpMsgId = '', focusComposer = false } = {}) {
    if (!targetRoomId || pageMode !== 'chat') return;
    if (!rooms.some((r) => r.id === targetRoomId)) {
      try {
        const boot = await apiGet('/api/agent-chat/bootstrap');
        if (destroyed) return;
        if (Array.isArray(boot?.rooms)) {
          rooms = normalizeRoomsList(boot.rooms);
        }
      } catch {
        // ignore bootstrap refresh failure
      }
    }
    const changed = activeRoomId !== targetRoomId;
    activeRoomId = targetRoomId;
    if (changed) {
      replyTarget = null;
      editingHeaderRoomId = '';
      editingHeaderDraftName = '';
      editingSpawnCardKey = '';
      forceSpawnChannel = false;
      selectedMentionRoleIds = [];
      selectedSkillIds = [];
      mentionOpen = false;
      skillMenuOpen = false;
      broadcastChannelsSync('agent-chat');
      await fetchRoomMessages({ silent: false, scrollBottom: !jumpMsgId });
      schedulePoll();
    } else {
      broadcastChannelsSync('agent-chat');
    }
    if (focusComposer) {
      const ta = hostEl.querySelector('#acComposer');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    }
    if (jumpMsgId) {
      requestAnimationFrame(() => flashMessageInDom(jumpMsgId));
    }
  }

  async function applyPendingChatNavigation() {
    if (pageMode !== 'chat') return;
    let switchedRoom = false;
    if (pendingRoomId) {
      if (!rooms.some((r) => r.id === pendingRoomId)) {
        try {
          const boot = await apiGet('/api/agent-chat/bootstrap');
          if (!destroyed && Array.isArray(boot?.rooms)) {
            rooms = normalizeRoomsList(boot.rooms);
          }
        } catch {
          // ignore
        }
      }
      if (rooms.some((r) => r.id === pendingRoomId) && activeRoomId !== pendingRoomId) {
        activeRoomId = pendingRoomId;
        replyTarget = null;
        editingHeaderRoomId = '';
        forceSpawnChannel = false;
        switchedRoom = true;
      }
    }
    pendingRoomId = '';

    const targetJumpId = pendingJumpMsgId;
    pendingJumpMsgId = '';

    if (switchedRoom) {
      broadcastChannelsSync('agent-chat');
      await fetchRoomMessages({ silent: false, scrollBottom: !targetJumpId });
      schedulePoll();
    }
    if (pendingOpenCreateChannel) {
      pendingOpenCreateChannel = false;
      openCreateRoomModal();
    }
    if (pendingDraftAt) {
      const handle = pendingDraftAt;
      pendingDraftAt = '';
      insertAtText(handle);
    } else if (pendingFocusComposer) {
      pendingFocusComposer = false;
      const ta = hostEl.querySelector('#acComposer');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    }
    if (targetJumpId) {
      requestAnimationFrame(() => flashMessageInDom(targetJumpId));
    }
  }

  async function fetchBootstrap({ silent = false } = {}) {
    if (!silent) {
      loading = true;
      loadError = '';
      render();
    }
    try {
      const data = await apiGet('/api/agent-chat/bootstrap');
      if (destroyed) return;
      config = data.config || {};
      connection = data.connection || { mode: 'demo', connected: false };
      aiEngineStatus = data.aiEngineStatus || null;
      if (aiEngineStatus && ctx?.store) {
        ctx.store.set({ aiEngineStatus });
      }
      roles = Array.isArray(data.roles) ? data.roles : [];
      models = Array.isArray(data.models) ? data.models : [];
      rooms = normalizeRoomsList(data.rooms);
      const storePreferredId = ctx?.store?.get?.()?.activeChannelId || '';
      if (pendingRoomId && rooms.some((r) => r.id === pendingRoomId)) {
        activeRoomId = pendingRoomId;
        pendingRoomId = '';
      } else if (activeRoomId && rooms.some((r) => r.id === activeRoomId)) {
        // keep current activeRoomId
      } else if (storePreferredId && rooms.some((r) => r.id === storePreferredId)) {
        activeRoomId = storePreferredId;
      } else {
        const asstId = data.assistantRoomId || ASSISTANT_ROOM_ID;
        activeRoomId =
          rooms.find((r) => r.id === asstId)?.id ||
          data.defaultRoomId ||
          rooms[0]?.id ||
          ASSISTANT_ROOM_ID;
      }
      loading = false;
      broadcastChannelsSync('agent-chat');
      syncGlobalAiSummary();

      if (pageMode === 'chat') {
        const jumpId = pendingJumpMsgId;
        pendingJumpMsgId = '';
        if (activeRoomId) {
          await fetchRoomMessages({ silent: false, scrollBottom: !jumpId });
        } else {
          render();
        }
        if (pendingOpenCreateChannel) {
          pendingOpenCreateChannel = false;
          openCreateRoomModal();
        }
        if (pendingDraftAt) {
          const handle = pendingDraftAt;
          pendingDraftAt = '';
          insertAtText(handle);
        } else if (pendingFocusComposer) {
          pendingFocusComposer = false;
          hostEl.querySelector('#acComposer')?.focus();
        }
        if (jumpId) {
          requestAnimationFrame(() => flashMessageInDom(jumpId));
        }
        schedulePoll();
      } else {
        render({ preserveFocus: silent });
      }

      if (pendingOpenCreateRole) {
        pendingOpenCreateRole = false;
        openCreateRoleModal();
      }
    } catch (err) {
      if (destroyed) return;
      loading = false;
      loadError = err?.message || '加载 Chat 工作空间失败';
      render();
    }
  }

  async function fetchRoomMessages({ silent = false, scrollBottom = false } = {}) {
    if (!activeRoomId) return;
    try {
      const data = await apiGet(`/api/agent-chat/rooms/${encodeURIComponent(activeRoomId)}/messages`);
      if (destroyed) return;
      const nextMsgs = Array.isArray(data.messages) ? data.messages : [];
      if (data.room) {
        const idx = rooms.findIndex((r) => r.id === data.room.id);
        const computedRunning = nextMsgs.filter(
          (m) => m.senderType === 'agent' && (m.status === 'queued' || m.status === 'running')
        ).length;
        const computedPending = nextMsgs.filter(
          (m) =>
            m.senderType === 'agent' &&
            (m.status === 'approval_required' || m.approval?.state === 'pending')
        ).length;
        const mergedRoom = normalizeRoomContract({
          ...(idx >= 0 ? rooms[idx] : {}),
          ...data.room,
          runningCount: data.room.runningCount ?? computedRunning,
          pendingApprovalCount: data.room.pendingApprovalCount ?? computedPending,
        });
        if (idx >= 0 && mergedRoom) rooms[idx] = mergedRoom;
      }
      const prevCount = messages.length;
      messages = nextMsgs;
      activeSubagents = Array.isArray(data.activeSubagents) ? data.activeSubagents : [];
      contextStats = data.contextStats || null;
      artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
      syncRoomsFromSpawnedMessages(nextMsgs);
      broadcastChannelsSync('agent-chat');
      updateSidebarBadge();

      // Mode guard: only render chat stream when in chat mode
      if (pageMode !== 'chat') return;

      // Silent poll guard: never clobber open dropdowns, popovers, @mention menu, inline rename input, or active IME composition
      if (silent) {
        const activeEl = document.activeElement;
        const hasOpenDropdown =
          Boolean(document.querySelector('.unified-select-menu')) ||
          Boolean(activeEl && hostEl.contains(activeEl) && activeEl.tagName === 'SELECT');
        if (
          hasOpenDropdown ||
          ctxPopoverOpen ||
          mentionOpen ||
          skillMenuOpen ||
          isImeComposing ||
          Boolean(editingHeaderRoomId) ||
          Boolean(editingSpawnCardKey)
        ) {
          return;
        }
      }

      const curStream = hostEl.querySelector('#acStream');
      const wasNearBottom = curStream
        ? curStream.scrollHeight - curStream.scrollTop - curStream.clientHeight <= 80
        : true;
      const shouldScrollBottom = scrollBottom
        ? true
        : silent
          ? wasNearBottom && messages.length > prevCount
          : messages.length > prevCount;

      render({ preserveFocus: silent, scrollBottom: shouldScrollBottom, stickIfNearBottom: silent && wasNearBottom });
    } catch (err) {
      if (!silent) toast(err?.message || '拉取消息失败', 'danger');
    }
  }

  function findRoleByHandle(rawHandle) {
    const clean = String(rawHandle || '').replace(/^@/, '').trim().toLowerCase();
    if (!clean) return null;
    return (
      roles.find((r) => String(r.id || '').toLowerCase() === clean) ||
      roles.find((r) => String(r.name || '').toLowerCase() === clean) ||
      null
    );
  }

  function getComposerActiveRoles() {
    const rMap = roleMap();
    const ids = [];
    const seen = new Set();
    for (const rid of selectedMentionRoleIds) {
      if (rid && !seen.has(rid) && rMap.has(rid)) {
        seen.add(rid);
        ids.push(rid);
      }
    }
    const inlineMatches = composerText.matchAll(/(?:^|[\s(（【\[,，。！？:：;；])@([\u4e00-\u9fa5A-Za-z0-9_-]{1,20})/g);
    for (const m of inlineMatches) {
      const found = findRoleByHandle(m[1]);
      if (found && !seen.has(found.id)) {
        seen.add(found.id);
        ids.push(found.id);
      }
    }
    return ids.map((id) => rMap.get(id)).filter(Boolean);
  }

  function getComposerActiveSkills() {
    const seen = new Set();
    const out = [];
    for (const sid of selectedSkillIds) {
      const sk = COMPOSER_SKILLS.find((x) => x.id === sid);
      if (sk && !seen.has(sk.id)) {
        seen.add(sk.id);
        out.push(sk);
      }
    }
    const inlineMatches = composerText.matchAll(/(?:^|[\s(（])(\/(?:巡检|PVE|反代证书|WAF日志|随手记|团队审核))(?=$|[\s)），。！？,;:：])/g);
    for (const m of inlineMatches) {
      const sk = COMPOSER_SKILLS.find((x) => x.cmd === m[1]);
      if (sk && !seen.has(sk.id)) {
        seen.add(sk.id);
        out.push(sk);
      }
    }
    return out;
  }

  function renderComposerLabelsInnerHtml() {
    const activeRoleObjs = getComposerActiveRoles();
    const activeSkillObjs = getComposerActiveSkills();
    if (!activeRoleObjs.length && !activeSkillObjs.length) return '';
    const roleChips = activeRoleObjs
      .map(
        (r) => `
          <span class="ac-token-label is-mention" data-label-role-id="${esc(r.id)}">
            <span class="ac-token-label-av">${renderRoleAvatar(r, 'xs')}</span>
            <span>@${esc(r.name)}</span>
            <button type="button" class="ac-token-label-x" data-remove-mention-role="${esc(r.id)}" aria-label="移除 @${esc(r.name)}">✕</button>
          </span>
        `
      )
      .join('');
    const skillChips = activeSkillObjs
      .map(
        (sk) => `
          <span class="ac-token-label is-skill" data-label-skill-id="${esc(sk.id)}" title="${esc(sk.desc)}">
            <span>✦ ${esc(sk.cmd)}</span>
            <span class="ac-token-label-sub">${esc(sk.label)}</span>
            <button type="button" class="ac-token-label-x" data-remove-skill="${esc(sk.id)}" aria-label="移除 ${esc(sk.cmd)}">✕</button>
          </span>
        `
      )
      .join('');
    return `${roleChips}${skillChips}`;
  }

  function syncComposerLabelsDom() {
    const box = hostEl.querySelector('#acComposerLabels');
    if (!box) return;
    const html = renderComposerLabelsInnerHtml();
    box.innerHTML = html;
    box.classList.toggle('is-empty', !html);
    bindComposerLabelRemoval(box);
  }

  function bindComposerLabelRemoval(scopeEl) {
    if (!scopeEl) return;
    scopeEl.querySelectorAll('[data-remove-mention-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-remove-mention-role') || '';
        const roleObj = roles.find((r) => r.id === rid);
        selectedMentionRoleIds = selectedMentionRoleIds.filter((id) => id !== rid);
        if (roleObj) {
          const escName = roleObj.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const escId = roleObj.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          composerText = composerText
            .replace(new RegExp(`(^|[\\s(（【\\[,，。！？:：;；])@(?:${escName}|${escId})(?=$|[\\s)）】\\],，。！？:：;；])`, 'g'), '$1')
            .replace(/\s{2,}/g, ' ')
            .trimStart();
        }
        render({ preserveFocus: false });
        hostEl.querySelector('#acComposer')?.focus();
      });
    });
    scopeEl.querySelectorAll('[data-remove-skill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-remove-skill') || '';
        const sk = COMPOSER_SKILLS.find((x) => x.id === sid);
        selectedSkillIds = selectedSkillIds.filter((id) => id !== sid);
        if (sk) {
          const escCmd = sk.cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          composerText = composerText
            .replace(new RegExp(`(^|[\\s(（])${escCmd}(?=$|[\\s)），。！？,;:：])`, 'g'), '$1')
            .replace(/\s{2,}/g, ' ')
            .trimStart();
        }
        render({ preserveFocus: false });
        hostEl.querySelector('#acComposer')?.focus();
      });
    });
  }

  async function handleSend() {
    const rawText = composerText.trim();
    const activeRoleObjs = getComposerActiveRoles();
    const activeSkillObjs = getComposerActiveSkills();
    if ((!rawText && activeSkillObjs.length === 0) || sending || !activeRoomId) return;

    const explicitRoleIds = activeRoleObjs.map((r) => r.id);
    const missingRolePrefixes = activeRoleObjs
      .filter((r) => !rawText.includes(`@${r.name}`) && !rawText.includes(`@${r.id}`))
      .map((r) => `@${r.name}`);
    const missingSkillPrefixes = activeSkillObjs
      .filter((sk) => !rawText.includes(sk.cmd))
      .map((sk) => sk.cmd);
    const prefixParts = [...missingRolePrefixes, ...missingSkillPrefixes];
    const bodyText =
      rawText ||
      activeSkillObjs.map((sk) => `请执行${sk.label}（${sk.desc}）`).join('；');
    const text = prefixParts.length ? `${prefixParts.join(' ')} ${bodyText}`.trim() : bodyText;

    const hasTeamEgmSkill = activeSkillObjs.some((sk) => sk.teamEgm);
    const prevSelectedRoles = [...selectedMentionRoleIds];
    const prevSelectedSkills = [...selectedSkillIds];

    sending = true;
    mentionOpen = false;
    skillMenuOpen = false;
    const curRoom = activeRoom();
    const inAssistant = isAssistantRoom(curRoom) || activeRoomId === ASSISTANT_ROOM_ID;
    const shouldForceSpawn = inAssistant && Boolean(forceSpawnChannel || hasTeamEgmSkill);
    const effectiveTeamEgm = !inAssistant && Boolean(teamEgmMode || hasTeamEgmSkill);
    render({ preserveFocus: false });

    try {
      const payload = inAssistant
        ? {
            content: text,
            replyToMsgId: replyTarget?.id || null,
            pageContext: {
              view: 'agent-chat',
              label: '主助理 · 小黑',
              enabled: true,
            },
            ...(explicitRoleIds.length ? { explicitRoleIds } : {}),
            ...(activeSkillObjs.length ? { skills: activeSkillObjs.map((sk) => sk.cmd) } : {}),
            ...(shouldForceSpawn ? { forceSpawnChannel: true } : {}),
            inFlightPolicy,
          }
        : {
            content: text,
            replyToMsgId: replyTarget?.id || null,
            teamMode: effectiveTeamEgm,
            autoEgmReview: effectiveTeamEgm || Boolean(curRoom?.autoEgmReview),
            ...(explicitRoleIds.length ? { explicitRoleIds } : {}),
            ...(activeSkillObjs.length ? { skills: activeSkillObjs.map((sk) => sk.cmd) } : {}),
            inFlightPolicy,
            forceNewSubagent: inFlightPolicy === 'parallel',
          };
      composerText = '';
      replyTarget = null;
      forceSpawnChannel = false;
      selectedMentionRoleIds = [];
      selectedSkillIds = [];
      if (inFlightPolicy === 'parallel') inFlightPolicy = 'auto';
      const res = await apiPost(`/api/agent-chat/rooms/${encodeURIComponent(activeRoomId)}/messages`, payload);
      const spawnedMsg = (Array.isArray(res?.agentMessages) ? res.agentMessages : []).find(
        (am) => am?.spawnedChannel?.roomId
      );
      if (spawnedMsg?.spawnedChannel) {
        syncRoomsFromSpawnedMessages([spawnedMsg]);
        toast(`✦ 已自动拉起多角色协同频道 #${spawnedMsg.spawnedChannel.name || '协同频道'}`, 'ok');
      } else if (res?.inFlightAction === 'interrupt_merge') {
        toast('已打断原思考中的任务，并合并补充上下文重新派发', 'info');
      } else if (res?.inFlightAction === 'guide') {
        toast('已将补充上下文注入运行中任务（未打断已执行进度）', 'info');
      } else if (res?.inFlightAction === 'parallel') {
        toast('已为同一角色新开独立并发子代理', 'info');
      }
      if (inAssistant) {
        window.dispatchEvent(
          new CustomEvent('homenet:assistant-messages-updated', { detail: { source: 'agent-chat' } })
        );
      }
      await fetchRoomMessages({ silent: false, scrollBottom: true });
      schedulePoll();
    } catch (err) {
      composerText = rawText;
      selectedMentionRoleIds = prevSelectedRoles;
      selectedSkillIds = prevSelectedSkills;
      if (shouldForceSpawn) forceSpawnChannel = true;
      toast(err?.message || '发送消息失败', 'danger');
    } finally {
      sending = false;
      render({ preserveFocus: false, scrollBottom: true });
    }
  }

  async function handleUndoDivider(msgId) {
    if (!activeRoomId || !msgId) return;
    try {
      await apiDelete(
        `/api/agent-chat/rooms/${encodeURIComponent(activeRoomId)}/divider/${encodeURIComponent(msgId)}`
      );
      toast('已撤销本次自动分割，上下文已重新合并', 'info');
      await fetchRoomMessages({ silent: true, scrollBottom: false });
    } catch (err) {
      toast(err?.message || '撤销分割线失败', 'danger');
    }
  }

  async function handleApprove(msgId, decision, scope, digest = '') {
    if (!msgId) return;
    try {
      const targetMsg = messages.find((x) => x.id === msgId);
      const effectiveDigest = digest || targetMsg?.approval?.digest || '';
      await apiPost(`/api/agent-chat/messages/${encodeURIComponent(msgId)}/approve`, {
        decision,
        scope: scope || 'once',
        ...(effectiveDigest ? { digest: effectiveDigest } : {}),
      });
      toast(decision === 'approve' ? '已批准执行并记录审计日志' : '已拒绝该操作', 'info');
      await fetchRoomMessages({ silent: true, scrollBottom: false });
      schedulePoll();
    } catch (err) {
      toast(err?.message || '审批提交失败', 'danger');
    }
  }

  async function handleCancelSubagent(msgId) {
    const cleanId = String(msgId || '').trim();
    if (!cleanId || cleanId === 'undefined') return;
    try {
      await apiPost(`/api/agent-chat/messages/${encodeURIComponent(cleanId)}/cancel`, {});
      toast('已发送中止指令', 'info');
      await fetchRoomMessages({ silent: true, scrollBottom: false });
    } catch (err) {
      toast(err?.message || '中止失败', 'danger');
    }
  }

  async function handleExportNote(artifactId) {
    try {
      await apiPost(`/api/agent-chat/artifacts/${encodeURIComponent(artifactId)}/export-note`, {});
      toast('已转存至「个人空间 → 随手记」', 'ok');
      await fetchRoomMessages({ silent: true, scrollBottom: false });
    } catch (err) {
      toast(err?.message || '转存随手记失败', 'danger');
    }
  }

  async function fetchUsage({ days = usageDays, silent = false } = {}) {
    usageDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 7;
    if (!silent) {
      usageLoading = true;
      usageError = '';
      render();
    }
    try {
      const data = await apiGet(`/api/agent-chat/usage?days=${usageDays}`);
      if (destroyed) return;
      usageData = data;
      if (data.config) config = data.config;
      if (Array.isArray(data.roles)) roles = data.roles;
      if (Array.isArray(data.catalog)) models = data.catalog;
      usageLoading = false;
      loading = false;
      usageError = '';
      syncGlobalAiSummary();
      render();
    } catch (err) {
      if (destroyed) return;
      usageLoading = false;
      loading = false;
      usageError = err?.message || '加载模型与额度统计失败';
      render();
    }
  }

  async function handleProbeGateway() {
    if (gatewayProbing) return;
    gatewayProbing = true;
    render();
    try {
      const res = await apiPost('/api/agent-chat/usage/probe-gateway', {});
      if (destroyed) return;
      gatewayProbe = res;
      if (res.ok) {
        toast(`模型网关可达（${res.latencyMs}ms${res.modelCount ? ` · ${res.modelCount} 个模型` : ''}）`, 'ok');
      } else {
        toast(res.error || '模型网关探测失败', 'warn');
      }
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '模型网关探测失败', 'danger');
    } finally {
      gatewayProbing = false;
      if (!destroyed) render();
    }
  }

  async function handleRefreshGeminiQuota() {
    if (geminiRefreshing) return;
    geminiRefreshing = true;
    render();
    try {
      const res = await apiPost('/api/agent-chat/usage/refresh-gemini-quota', {});
      if (destroyed) return;
      if (res.cooldownBlocked) {
        toast(`防风控冷却中，请 ${res.cooldownRemainingSec} 秒后再刷新`, 'warn');
      } else if (res.ok) {
        toast('已刷新 Gemini 官方实时额度', 'ok');
      } else {
        toast(res.quota?.reason || '当前主机暂无法查询 agy 官方额度', 'info');
      }
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '刷新官方额度失败', 'danger');
    } finally {
      geminiRefreshing = false;
      if (!destroyed) render();
    }
  }

  async function handleSetModelBinding({ model, roleId = '' }) {
    try {
      const res = await apiPost('/api/agent-chat/usage/set-default-model', {
        model,
        ...(roleId ? { roleId } : {}),
      });
      if (destroyed) return;
      if (res.config) config = res.config;
      if (Array.isArray(res.roles)) roles = res.roles;
      if (roleId) {
        const target = roles.find((r) => r.id === roleId);
        toast(`已将「${target?.name || roleId}」绑定为 ${model}`, 'ok');
      } else {
        toast(`已将默认模型设为 ${model}（切回聊天室立即生效）`, 'ok');
      }
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      toast(err?.message || '更新模型绑定失败', 'danger');
    }
  }

  async function handleResumeQuotaTask(tid) {
    if (!tid) return;
    try {
      await apiPost(`/api/agent-chat/usage/resume-quota/${encodeURIComponent(tid)}`, {});
      toast('已提交恢复额度受限任务', 'ok');
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      toast(err?.message || '恢复任务失败', 'danger');
    }
  }

  async function handleSwitchMessageModel(msgId, { model = '', thoughtLevel = '' }) {
    if (!msgId || (!model && !thoughtLevel)) return;
    try {
      await apiPost(`/api/agent-chat/messages/${encodeURIComponent(msgId)}/switch-model`, {
        ...(model ? { model } : {}),
        ...(thoughtLevel ? { thoughtLevel } : {}),
      });
      toast(`已动态切换${model ? `模型 ${shortModelName(model)}` : ''}${thoughtLevel ? ` · 思考强度 ${thoughtLevel}` : ''}`, 'ok');
      await fetchRoomMessages({ silent: true, scrollBottom: false });
    } catch (err) {
      toast(err?.message || '动态切换模型失败', 'danger');
    }
  }

  function resetGwForm() {
    gwFormMode = '';
    gwFormEditingId = '';
    gwFormAdvancedOpen = false;
    gwFormAdvancedTouched = false;
    gwFormDraft = {
      modelName: '',
      providerModel: '',
      apiBase: '',
      apiKey: '',
      customLlmProvider: '',
      rpm: '',
      tpm: '',
      timeout: '',
      baseModel: '',
    };
  }

  function syncGwDraftFromDom() {
    const fieldMap = [
      ['modelName', '#acGwModelName'],
      ['providerModel', '#acGwProviderModel'],
      ['apiBase', '#acGwApiBase'],
      ['apiKey', '#acGwApiKey'],
      ['customLlmProvider', '#acGwCustomProvider'],
      ['rpm', '#acGwRpm'],
      ['tpm', '#acGwTpm'],
      ['timeout', '#acGwTimeout'],
      ['baseModel', '#acGwBaseModel'],
    ];
    for (const [key, sel] of fieldMap) {
      const el = hostEl.querySelector(sel);
      if (el) gwFormDraft[key] = el.value;
    }
  }

  async function handleSyncGatewayModels({ showToast = true } = {}) {
    if (gwSyncing) return;
    gwSyncing = true;
    render();
    try {
      const res = await apiGet('/api/agent-chat/gateway-models?refresh=1');
      if (destroyed) return;
      if (usageData) usageData.gatewayModels = res;
      if (res.synced) {
        if (showToast) toast(`已从模型网关同步 ${res.models?.length || 0} 个模型`, 'ok');
      } else if (!res.configured) {
        if (showToast) toast('请先配置模型网关管理密钥（LiteLLM Master Key）', 'warn');
      } else {
        if (showToast) toast(res.error || '同步模型网关失败', 'danger');
      }
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '同步模型网关失败', 'danger');
    } finally {
      gwSyncing = false;
      if (!destroyed) render();
    }
  }

  async function handleInlineSaveGatewayKey() {
    const gwUrl = hostEl.querySelector('#acInlineGwUrl')?.value.trim() || '';
    const gwKey = hostEl.querySelector('#acInlineGwKey')?.value.trim() || '';
    if (!gwKey) {
      toast('请输入 LiteLLM Master Key', 'warn');
      return;
    }
    gwSyncing = true;
    render();
    try {
      const payload = { modelGatewayKey: gwKey };
      if (gwUrl) payload.modelGatewayUrl = gwUrl;
      const cfgRes = await apiPut('/api/agent-chat/config', payload);
      if (cfgRes?.config) config = cfgRes.config;
      const syncRes = await apiGet('/api/agent-chat/gateway-models?refresh=1');
      if (destroyed) return;
      if (usageData) usageData.gatewayModels = syncRes;
      if (syncRes.synced) {
        toast(`密钥已保存并同步 ${syncRes.models?.length || 0} 个网关模型`, 'ok');
      } else {
        toast(syncRes.error || '密钥已保存，但网关同步未成功', 'warn');
      }
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存网关密钥失败', 'danger');
    } finally {
      gwSyncing = false;
      if (!destroyed) render();
    }
  }

  async function handleSubmitGwModelForm() {
    if (gwFormBusy) return;
    syncGwDraftFromDom();

    const modelName = String(gwFormDraft.modelName ?? '').trim();
    const providerModel = String(gwFormDraft.providerModel ?? '').trim();
    const apiBase = String(gwFormDraft.apiBase ?? '').trim();
    const apiKey = String(gwFormDraft.apiKey ?? '').trim();
    const customLlmProvider = String(gwFormDraft.customLlmProvider ?? '').trim();
    const rpm = String(gwFormDraft.rpm ?? '').trim();
    const tpm = String(gwFormDraft.tpm ?? '').trim();
    const timeout = String(gwFormDraft.timeout ?? '').trim();
    const baseModel = String(gwFormDraft.baseModel ?? '').trim();

    if (!modelName || !providerModel) {
      toast('模型别名与上游模型标识为必填项', 'warn');
      return;
    }

    const isEdit = gwFormMode === 'edit' && Boolean(gwFormEditingId);
    const includeAdvanced = !isEdit || gwFormAdvancedOpen || gwFormAdvancedTouched;

    const payload = {
      modelName,
      providerModel,
      ...(apiBase || isEdit ? { apiBase } : {}),
      ...(apiKey ? { apiKey } : {}),
    };

    if (includeAdvanced) {
      if (customLlmProvider || isEdit) payload.customLlmProvider = customLlmProvider;
      if (rpm !== '') payload.rpm = Number(rpm);
      else if (isEdit) payload.rpm = null;
      if (tpm !== '') payload.tpm = Number(tpm);
      else if (isEdit) payload.tpm = null;
      if (timeout !== '') payload.timeout = Number(timeout);
      else if (isEdit) payload.timeout = null;
      if (baseModel || isEdit) payload.baseModel = baseModel;
    }

    gwFormBusy = true;
    render();
    try {
      let res;
      if (isEdit) {
        res = await apiPatch(`/api/agent-chat/gateway-models/${encodeURIComponent(gwFormEditingId)}`, payload);
        toast(`已更新网关模型「${modelName}」并同步聊天室`, 'ok');
      } else {
        res = await apiPost('/api/agent-chat/gateway-models', payload);
        toast(`已新增网关模型「${modelName}」并同步聊天室`, 'ok');
      }
      if (destroyed) return;
      if (Array.isArray(res?.catalog)) models = res.catalog;
      resetGwForm();
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '提交网关模型失败', 'danger');
    } finally {
      gwFormBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleToggleGwModelBlock(modelId, nextBlocked) {
    if (!modelId) return;
    try {
      const res = await apiPost(`/api/agent-chat/gateway-models/${encodeURIComponent(modelId)}/block`, {
        blocked: Boolean(nextBlocked),
      });
      if (destroyed) return;
      if (Array.isArray(res?.catalog)) models = res.catalog;
      if (res?.config) config = res.config;
      if (Array.isArray(res?.roles)) roles = res.roles;
      toast(nextBlocked ? '已在网关停用该模型并同步' : '已在网关重新启用该模型并同步', 'ok');
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      toast(err?.message || '切换模型启停状态失败', 'danger');
    }
  }

  async function handleDeleteGwModel(modelId) {
    if (!modelId) return;
    try {
      const res = await apiDelete(`/api/agent-chat/gateway-models/${encodeURIComponent(modelId)}`);
      if (destroyed) return;
      gwConfirmDeleteId = '';
      if (Array.isArray(res?.catalog)) models = res.catalog;
      if (res?.config) config = res.config;
      if (Array.isArray(res?.roles)) roles = res.roles;
      toast('已从 LiteLLM 网关删除该模型并同步', 'ok');
      await fetchUsage({ days: usageDays, silent: true });
    } catch (err) {
      toast(err?.message || '删除网关模型失败', 'danger');
    }
  }

  // ===========================================================================
  // Tab 2: ⏰ 定时任务 API & State Actions
  // ===========================================================================

  function resetSchedForm() {
    schedFormMode = '';
    schedFormEditingId = '';
    schedFormDraft = createDefaultSchedDraft();
  }

  function syncSchedDraftFromDom() {
    const formEl = hostEl.querySelector('#acSchedForm');
    if (!formEl) return;
    const textMap = [
      ['name', '#acSchedName'],
      ['goal', '#acSchedGoal'],
      ['cronExpr', '#acSchedCron'],
      ['intervalMinutes', '#acSchedInterval'],
      ['time', '#acSchedTime'],
      ['date', '#acSchedDate'],
      ['weekday', '#acSchedWeekday'],
      ['targetType', '#acSchedTargetType'],
      ['roomId', '#acSchedRoomId'],
      ['roleId', '#acSchedRoleId'],
      ['kind', '#acSchedKind'],
      ['model', '#acSchedModel'],
      ['effort', '#acSchedEffort'],
    ];
    for (const [k, sel] of textMap) {
      const el = formEl.querySelector(sel);
      if (el) schedFormDraft[k] = el.value;
    }
    const typeEl = formEl.querySelector('#acSchedType');
    if (typeEl) {
      if (schedFormDraft.engine === 'dsh') {
        schedFormDraft.freq = typeEl.value;
      } else {
        schedFormDraft.scheduleType = typeEl.value;
      }
    }
    const enEl = formEl.querySelector('#acSchedEnabled');
    if (enEl) schedFormDraft.enabled = Boolean(enEl.checked);
  }

  async function fetchSchedules({ silent = false } = {}) {
    if (!silent) {
      schedulesLoading = true;
      schedulesError = '';
      render({ preserveFocus: true });
    }
    try {
      const data = await apiGet('/api/agent-chat/schedules');
      if (destroyed) return;
      schedulesData = {
        items: Array.isArray(data?.items) ? data.items : [],
        dshSynced: Boolean(data?.dshSynced),
        dshError: String(data?.dshError || ''),
        summary: data?.summary || {
          total: Array.isArray(data?.items) ? data.items.length : 0,
          enabledCount: (data?.items || []).filter((x) => x.enabled).length,
          dshCount: (data?.items || []).filter((x) => x.engine === 'dsh').length,
          localCount: (data?.items || []).filter((x) => x.engine !== 'dsh').length,
        },
      };
      schedulesLoading = false;
      loading = false;
      schedulesError = '';
      syncGlobalAiSummary();
      render({ preserveFocus: true });
    } catch (err) {
      if (destroyed) return;
      schedulesLoading = false;
      loading = false;
      schedulesError = err?.message || '加载定时任务列表失败';
      render({ preserveFocus: true });
    }
  }

  async function handleSubmitScheduleForm() {
    if (schedFormBusy) return;
    syncSchedDraftFromDom();

    const engine = schedFormDraft.engine === 'dsh' ? 'dsh' : 'local';
    const name = String(schedFormDraft.name || '').trim();
    const goal = String(schedFormDraft.goal || '').trim();
    if (!name || !goal) {
      toast('任务名称与执行提示词 (goal) 为必填项', 'warn');
      return;
    }

    const isEdit = schedFormMode === 'edit' && Boolean(schedFormEditingId);
    let payload;
    if (engine === 'dsh') {
      const freq = ['daily', 'weekdays', 'weekly', 'once'].includes(schedFormDraft.freq)
        ? schedFormDraft.freq
        : 'daily';
      const kind = ['custom', 'tasks', 'nodes'].includes(schedFormDraft.kind)
        ? schedFormDraft.kind
        : 'custom';
      const defaultDshModel =
        String(schedFormDraft.model || '').trim() ||
        config?.defaultAcpModel ||
        models.find((m) => m.available !== false)?.id ||
        'antigravity/gemini-4-neon';
      payload = {
        ...(isEdit ? { id: schedFormEditingId } : {}),
        engine: 'dsh',
        name,
        goal,
        freq,
        kind,
        time: String(schedFormDraft.time || '09:00').trim(),
        date: freq === 'once' ? String(schedFormDraft.date || tomorrowShanghaiYmd()).trim() : '',
        weekday: Number(schedFormDraft.weekday ?? 1),
        model: kind === 'custom' ? defaultDshModel : String(schedFormDraft.model || '').trim(),
        effort: String(schedFormDraft.effort || 'medium').trim(),
        enabled: Boolean(schedFormDraft.enabled),
      };
    } else {
      const scheduleType = ['cron', 'interval', 'daily', 'weekdays', 'weekly', 'once'].includes(
        schedFormDraft.scheduleType
      )
        ? schedFormDraft.scheduleType
        : 'daily';
      payload = {
        ...(isEdit ? { id: schedFormEditingId } : {}),
        engine: 'local',
        name,
        goal,
        scheduleType,
        cronExpr: String(schedFormDraft.cronExpr || '*/30 * * * *').trim(),
        intervalMinutes: Number(schedFormDraft.intervalMinutes || 30),
        time: String(schedFormDraft.time || '09:00').trim(),
        date:
          scheduleType === 'once'
            ? String(schedFormDraft.date || tomorrowShanghaiYmd()).trim()
            : String(schedFormDraft.date || '').trim(),
        weekday: Number(schedFormDraft.weekday ?? 1),
        targetType: String(schedFormDraft.targetType || 'room_message').trim(),
        roomId: String(schedFormDraft.roomId || activeRoomId || rooms[0]?.id || '').trim(),
        roleId: String(schedFormDraft.roleId || 'chief').trim(),
        model: String(schedFormDraft.model || '').trim(),
        effort: String(schedFormDraft.effort || 'medium').trim(),
        enabled: Boolean(schedFormDraft.enabled),
      };
    }

    schedFormBusy = true;
    render({ preserveFocus: false });
    try {
      const res = await apiPost('/api/agent-chat/schedules', payload);
      if (destroyed) return;
      toast(isEdit ? `已更新定时任务「${name}」` : `已创建定时任务「${name}」`, 'ok');
      resetSchedForm();
      if (res?.schedules && Array.isArray(res.schedules.items)) {
        schedulesData = res.schedules;
        render();
      } else {
        await fetchSchedules({ silent: true });
      }
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存定时任务失败', 'danger');
    } finally {
      schedFormBusy = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleToggleSchedule(id, engine, nextEnabled) {
    if (!id) return;
    try {
      await apiPost(`/api/agent-chat/schedules/${encodeURIComponent(id)}/toggle`, {
        engine: engine || 'local',
        enabled: Boolean(nextEnabled),
      });
      toast(nextEnabled ? '已启用该定时任务' : '已暂停该定时任务', 'ok');
      await fetchSchedules({ silent: true });
    } catch (err) {
      toast(err?.message || '切换定时任务状态失败', 'danger');
    }
  }

  async function handleRunScheduleNow(id, engine) {
    if (!id || schedRunningKey) return;
    const key = `${engine || 'local'}:${id}`;
    schedRunningKey = key;
    render({ preserveFocus: true });
    try {
      const res = await apiPost(`/api/agent-chat/schedules/${encodeURIComponent(id)}/run`, {
        engine: engine || 'local',
      });
      if (destroyed) return;
      const runRoomId = res?.run?.roomId || '';
      toast(
        runRoomId
          ? '已立即触发执行，消息已自动投递至目标聊天室'
          : '已立即触发定时任务执行',
        'ok'
      );
      schedExpandedRunsKey = key;
      await Promise.all([
        fetchSchedules({ silent: true }),
        fetchScheduleRuns(id, engine || 'local', { silent: true }),
      ]);
    } catch (err) {
      if (!destroyed) toast(err?.message || '立即执行失败', 'danger');
    } finally {
      schedRunningKey = '';
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleDeleteSchedule(id, engine) {
    if (!id) return;
    const normEng = engine || 'local';
    try {
      await apiDelete(
        `/api/agent-chat/schedules/${encodeURIComponent(id)}?engine=${encodeURIComponent(normEng)}`
      );
      if (destroyed) return;
      schedConfirmDeleteKey = '';
      if (schedExpandedRunsKey === `${normEng}:${id}`) {
        schedExpandedRunsKey = '';
      }
      toast('已删除该定时任务', 'ok');
      await fetchSchedules({ silent: true });
    } catch (err) {
      toast(err?.message || '删除定时任务失败', 'danger');
    }
  }

  async function fetchScheduleRuns(id, engine, { silent = false } = {}) {
    if (!id) return;
    const normEng = engine || 'local';
    const key = `${normEng}:${id}`;
    if (!silent) {
      const prev = schedRunsByKey.get(key);
      schedRunsByKey.set(key, { loading: true, items: prev?.items || [], error: '' });
      render({ preserveFocus: true });
    }
    try {
      const res = await apiGet(
        `/api/agent-chat/schedules/${encodeURIComponent(id)}/runs?engine=${encodeURIComponent(normEng)}`
      );
      if (destroyed) return;
      schedRunsByKey.set(key, {
        loading: false,
        items: Array.isArray(res?.items) ? res.items : [],
        error: '',
      });
      render({ preserveFocus: true });
    } catch (err) {
      if (destroyed) return;
      schedRunsByKey.set(key, {
        loading: false,
        items: [],
        error: err?.message || '读取执行记录失败',
      });
      render({ preserveFocus: true });
    }
  }

  async function toggleScheduleRunDetail(reportId, engine) {
    if (!reportId) return;
    const normEng = engine || 'local';
    const key = `${normEng}:${reportId}`;
    if (schedOpenRunDetailKey === key) {
      schedOpenRunDetailKey = '';
      render({ preserveFocus: true });
      return;
    }
    schedOpenRunDetailKey = key;
    if (schedRunDetailByKey.has(key) && schedRunDetailByKey.get(key)?.detail) {
      render({ preserveFocus: true });
      return;
    }
    schedRunDetailByKey.set(key, { loading: true, detail: null, error: '' });
    render({ preserveFocus: true });
    try {
      const res = await apiGet(
        `/api/agent-chat/schedule-runs/${encodeURIComponent(reportId)}?engine=${encodeURIComponent(normEng)}`
      );
      if (destroyed) return;
      const detail = res?.detail || res?.report || res;
      schedRunDetailByKey.set(key, { loading: false, detail, error: '' });
      render({ preserveFocus: true });
    } catch (err) {
      if (destroyed) return;
      schedRunDetailByKey.set(key, {
        loading: false,
        detail: null,
        error: err?.message || '读取执行详情失败',
      });
      render({ preserveFocus: true });
    }
  }

  async function jumpToScheduledRoomMessage(targetRoomId, targetMsgId = '') {
    if (!targetRoomId) return;
    if (pageMode !== 'chat' && typeof ctx?.navigate === 'function') {
      ctx.navigate('agent-chat', { roomId: targetRoomId, jumpMsgId: targetMsgId || '' });
      return;
    }
    activeRoomId = targetRoomId;
    replyTarget = null;
    await fetchRoomMessages({ silent: false, scrollBottom: !targetMsgId });
    schedulePoll();
    if (targetMsgId) {
      flashMessageInDom(targetMsgId);
    }
  }

  // ===========================================================================
  // Tab 4: 🔌 MCP 底座接入 API & State Actions
  // ===========================================================================

  async function fetchMcpOverview({ silent = false } = {}) {
    if (!silent) {
      mcpLoading = true;
      mcpError = '';
      render({ preserveFocus: true });
    }
    try {
      const data = await apiGet('/api/mcp-admin/overview');
      if (destroyed) return;
      mcpData = data;
      const catalog = Array.isArray(data?.toolsCatalog) ? data.toolsCatalog : [];
      if (catalog.length && (!mcpSelectedToolName || !catalog.some((t) => t.name === mcpSelectedToolName))) {
        mcpSelectedToolName = catalog[0].name;
        mcpTestArgsText = buildSampleMcpArgs(catalog[0]);
      }
      const guides = Array.isArray(data?.connectionGuides?.guides) ? data.connectionGuides.guides : [];
      if (guides.length && !guides.some((g) => g.id === mcpActiveGuideId)) {
        mcpActiveGuideId = guides[0].id;
      }
      mcpLoading = false;
      mcpError = '';
      syncGlobalAiSummary();
      render({ preserveFocus: true });
    } catch (err) {
      if (destroyed) return;
      mcpLoading = false;
      mcpError = err?.message || '加载 MCP 底座总览失败';
      render({ preserveFocus: true });
    }
  }

  async function handleCreateMcpToken() {
    if (mcpCreatingToken) return;
    const nameInput = hostEl.querySelector('#acMcpTokenName');
    if (nameInput) mcpTokenName = nameInput.value;
    const cleanName = String(mcpTokenName || '').trim();
    if (!cleanName) {
      toast('请输入 MCP 授权令牌名称（例如：12机 dsh-agy 巡检）', 'warn');
      return;
    }
    const scopes = Array.from(mcpTokenScopes);
    if (!scopes.length) {
      toast('请至少勾选 1 个权限域（推荐必选 read）', 'warn');
      return;
    }
    mcpCreatingToken = true;
    render({ preserveFocus: false });
    try {
      const res = await apiPost('/api/mcp-admin/tokens', {
        name: cleanName,
        scopes,
      });
      if (destroyed) return;
      lastCreatedRawToken = String(res?.rawToken || '');
      lastCreatedTokenName = String(res?.token?.name || cleanName);
      mcpTokenName = '';
      mcpTokenScopes = new Set(['read']);
      toast(`已签发令牌「${lastCreatedTokenName}」，请立即复制一次性明文密钥！`, 'ok');
      await fetchMcpOverview({ silent: true });
    } catch (err) {
      if (!destroyed) toast(err?.message || '创建 MCP 令牌失败', 'danger');
    } finally {
      mcpCreatingToken = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  async function handleUpdateMcpToken(tokenId, patch, successMsg = '已更新令牌配置') {
    if (!tokenId) return;
    try {
      await apiPatch(`/api/mcp-admin/tokens/${encodeURIComponent(tokenId)}`, patch);
      if (destroyed) return;
      toast(successMsg, 'ok');
      await fetchMcpOverview({ silent: true });
    } catch (err) {
      toast(err?.message || '更新 MCP 令牌失败', 'danger');
    }
  }

  async function handleDeleteMcpToken(tokenId) {
    if (!tokenId) return;
    try {
      await apiDelete(`/api/mcp-admin/tokens/${encodeURIComponent(tokenId)}`);
      if (destroyed) return;
      mcpConfirmDeleteTokenId = '';
      toast('已永久吊销并删除该 MCP 令牌', 'ok');
      await fetchMcpOverview({ silent: true });
    } catch (err) {
      toast(err?.message || '吊销 MCP 令牌失败', 'danger');
    }
  }

  async function handleRunMcpTestTool() {
    if (mcpTestingTool || !mcpSelectedToolName) return;
    const argsEl = hostEl.querySelector('#acMcpTestArgs');
    if (argsEl) mcpTestArgsText = argsEl.value;
    let parsedArgs = {};
    const trimmed = String(mcpTestArgsText || '').trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          toast('工具调用参数必须是 JSON 对象（如 {}）', 'warn');
          return;
        }
        parsedArgs = parsed;
      } catch (err) {
        toast(`JSON 参数语法错误：${err?.message || '请检查括号与引号'}`, 'warn');
        return;
      }
    }

    mcpTestingTool = true;
    render({ preserveFocus: true });
    try {
      const res = await apiPost('/api/mcp-admin/test-tool', {
        toolName: mcpSelectedToolName,
        arguments: parsedArgs,
      });
      if (destroyed) return;
      mcpTestResult = res;
      if (res?.ok && !res?.isError) {
        toast(`工具 ${mcpSelectedToolName} 执行成功（${res.durationMs ?? 0}ms）`, 'ok');
      } else {
        toast(`工具返回业务拦截或错误（${res?.durationMs ?? 0}ms）`, 'warn');
      }
      await fetchMcpOverview({ silent: true });
    } catch (err) {
      if (!destroyed) {
        mcpTestResult = {
          ok: false,
          toolName: mcpSelectedToolName,
          isError: true,
          durationMs: 0,
          result: { error: err?.message || '调用失败' },
        };
        toast(err?.message || '在线试跑失败', 'danger');
      }
    } finally {
      mcpTestingTool = false;
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  function openCreateRoomModal() {
    const picked = new Set(roles.map((r) => r.id));
    const defaultRole = roles.find((r) => r.id === 'developer')?.id || roles[0]?.id || 'chief';

    const bodyHtml = `
      <form id="acNewRoomForm" style="display:flex;flex-direction:column;gap:12px;">
        <div class="ac-form-grid">
          <div>
            <label class="ac-field-label" for="acRmName">频道名称 *</label>
            <input class="ac-input" id="acRmName" required maxlength="40" placeholder="例如：PVE 排障与代码工坊" />
          </div>
          <div>
            <label class="ac-field-label" for="acRmDefaultRole">连续回复默认承接角色</label>
            <select class="ac-input" id="acRmDefaultRole">
              ${roles
                .map(
                  (r) =>
                    `<option value="${esc(r.id)}" ${r.id === defaultRole ? 'selected' : ''}>${esc(r.name)} (${esc(r.id)})</option>`
                )
                .join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="ac-field-label" for="acRmTopic">频道主题 / 共享背景</label>
          <input class="ac-input" id="acRmTopic" maxlength="200" placeholder="描述 #频道 用途，将作为群管家与协同角色共享上下文" />
        </div>
        <div class="ac-form-grid">
          <div>
            <label class="ac-field-label" for="acRmBudget">单次上下文硬预算（Tokens）</label>
            <input class="ac-input mono" id="acRmBudget" type="number" min="1500" max="32000" value="${esc(String(config?.contextBudgetTokens || 4000))}" />
          </div>
          <div style="display:flex;flex-direction:row;align-items:flex-end;margin-top:auto;">
            <label style="display:flex;align-items:center;gap:8px;height:34px;font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="acRmEgm" checked />
              <span>启用 EGM 自动审核角色（双路独立复核）</span>
            </label>
          </div>
        </div>
        <div>
          <div class="ac-field-label">协同角色（复用 DSH 已有角色）</div>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;" id="acRmRoleChecks">
            ${roles
              .map(
                (r) => `
              <label style="display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:10px;border:1px solid var(--ios-divider);background:var(--ios-surface-low);font-size:12px;cursor:pointer;">
                <input type="checkbox" name="members" value="${esc(r.id)}" ${picked.has(r.id) ? 'checked' : ''} />
                ${renderRoleAvatar(r, 'xs')}
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.name)}</span>
              </label>
            `
              )
              .join('')}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:6px;">
          <button type="button" class="ac-btn subtle" id="acRmCancel">取消</button>
          <button type="submit" class="ac-btn primary">创建并进入 #频道</button>
        </div>
      </form>
    `;

    openModal({
      title: '新建 # 协作频道',
      width: 520,
      contentHtml: bodyHtml,
      onMount(modalBody, { close }) {
        modalBody.querySelector('#acRmCancel')?.addEventListener('click', () => close());
        modalBody.querySelector('#acNewRoomForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalBody.querySelector('#acRmName')?.value.trim();
          if (!name) return;
          const members = Array.from(
            modalBody.querySelectorAll('#acRmRoleChecks input[name="members"]:checked')
          ).map((el) => el.value);
          if (!members.length) {
            toast('请至少选择 1 个协同角色', 'warn');
            return;
          }
          try {
            const res = await apiPost('/api/agent-chat/rooms', {
              name,
              topic: modalBody.querySelector('#acRmTopic')?.value.trim() || '',
              defaultRoleId: modalBody.querySelector('#acRmDefaultRole')?.value || members[0],
              contextBudgetTokens: Number(modalBody.querySelector('#acRmBudget')?.value || 4000),
              autoEgmReview: Boolean(modalBody.querySelector('#acRmEgm')?.checked),
              members,
            });
            closeModal();
            if (res.room?.id) activeRoomId = res.room.id;
            toast(`已创建并进入频道 #${name}`, 'ok');
            await fetchBootstrap({ silent: true });
          } catch (err) {
            toast(err?.message || '创建频道失败', 'danger');
          }
        });
      },
    });
  }

  function openCreateRoleModal() {
    let selectedLookKey = 'planner';
    let modalAvatarGroup = '全部';

    const bodyHtml = `
      <form id="acNewRoleForm" style="display:flex;flex-direction:column;gap:11px;">
        <div>
          <div class="ac-field-label">选一只小黑（19 款栖序原版罗小黑外观 · 按做事方式挑选）</div>
          <div id="acRlAvatarGridHost">${renderAvatarPickerGrid(selectedLookKey, 'data-modal-pick-avatar', '', modalAvatarGroup, 'data-modal-avatar-group')}</div>
        </div>
        <div class="ac-form-grid">
          <div>
            <label class="ac-field-label" for="acRlName">角色名称 *</label>
            <input class="ac-input" id="acRlName" required maxlength="24" placeholder="例如：系统架构师 / 安全审计官" />
          </div>
          <div>
            <label class="ac-field-label" for="acRlModel">绑定模型</label>
            <input class="ac-input mono" id="acRlModel" list="acModelDatalist" placeholder="dsh-auto 或具体模型名" value="${esc(models[0]?.id || 'dsh-auto')}" />
            <datalist id="acModelDatalist">
              <option value="dsh-auto"></option>
              ${models.map((m) => `<option value="${esc(m.id)}"></option>`).join('')}
            </datalist>
          </div>
        </div>
        <div>
          <label class="ac-field-label" for="acRlDesc">职责简述 *</label>
          <input class="ac-input" id="acRlDesc" required maxlength="180" placeholder="例如：负责系统拓扑规划、WAF 攻击分析与合规审计" />
        </div>
        <div>
          <label class="ac-field-label" for="acRlKw">群管家路由关键词（逗号分隔）</label>
          <input class="ac-input" id="acRlKw" placeholder="例如：架构,拓扑,waf,安全,合规" />
        </div>
        <div>
          <label class="ac-field-label" for="acRlDef">角色定义 / System Prompt</label>
          <textarea class="ac-input" id="acRlDef" rows="3" style="height:auto;padding:8px 10px;" placeholder="描述该角色的工作规范与输出风格（连接 DSH 12 时将同步写入角色档案）"></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="ac-btn subtle" id="acRlCancel">取消</button>
          <button type="submit" class="ac-btn primary">保存角色</button>
        </div>
      </form>
    `;

    openModal({
      title: '新增角色（同步至 DSH 角色池）',
      width: 560,
      contentHtml: bodyHtml,
      onMount(modalBody, { close }) {
        const host = modalBody.querySelector('#acRlAvatarGridHost');
        const bindModalAvatarEvents = () => {
          if (!host) return;
          host.querySelectorAll('[data-modal-avatar-group]').forEach((btn) => {
            btn.addEventListener('click', () => {
              modalAvatarGroup = btn.getAttribute('data-modal-avatar-group') || '全部';
              host.innerHTML = renderAvatarPickerGrid(
                selectedLookKey,
                'data-modal-pick-avatar',
                '',
                modalAvatarGroup,
                'data-modal-avatar-group'
              );
              bindModalAvatarEvents();
            });
          });
          host.querySelectorAll('[data-modal-pick-avatar]').forEach((btn) => {
            btn.addEventListener('click', () => {
              selectedLookKey = btn.getAttribute('data-modal-pick-avatar') || 'planner';
              host.querySelectorAll('[data-modal-pick-avatar]').forEach((el) => {
                el.classList.toggle('active', el.getAttribute('data-modal-pick-avatar') === selectedLookKey);
              });
              const preset = ROLE_AVATAR_PRESET_MAP.get(selectedLookKey);
              const cap = host.querySelector('[data-avatar-caption]');
              if (preset && cap) {
                cap.innerHTML = `<b>🐾 ${esc(preset.label)}</b><span>${esc(preset.desc)}</span>`;
              }
            });
          });
        };
        bindModalAvatarEvents();

        modalBody.querySelector('#acRlCancel')?.addEventListener('click', () => close());
        modalBody.querySelector('#acNewRoleForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = modalBody.querySelector('#acRlName')?.value.trim();
          const roleDesc = modalBody.querySelector('#acRlDesc')?.value.trim();
          if (!name || !roleDesc) return;
          const keywords = (modalBody.querySelector('#acRlKw')?.value || '')
            .split(/[,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          try {
            await apiPost('/api/agent-chat/roles', {
              name,
              roleDesc,
              desc: roleDesc,
              avatar: selectedLookKey,
              definition: modalBody.querySelector('#acRlDef')?.value.trim() || roleDesc,
              model: modalBody.querySelector('#acRlModel')?.value.trim() || 'dsh-auto',
              keywords,
            });
            closeModal();
            toast(`已新增角色「${name}」`, 'ok');
            await fetchBootstrap({ silent: true });
          } catch (err) {
            toast(err?.message || '保存角色失败', 'danger');
          }
        });
      },
    });
  }

  async function handleChangeRoleAvatar(roleId, avatarVal) {
    const cleanLook = normalizeRoleLookKey(avatarVal) || avatarVal;
    if (!roleId || !cleanLook || savingRoleAvatarId) return;
    const roleIdx = roles.findIndex((r) => r.id === roleId);
    const prevAvatar = roleIdx >= 0 ? roles[roleIdx].avatar : '';
    if (roleIdx >= 0) {
      roles[roleIdx] = { ...roles[roleIdx], avatar: cleanLook };
    }
    savingRoleAvatarId = roleId;
    render({ preserveFocus: true });
    try {
      const res = await apiPut(`/api/agent-chat/roles/${encodeURIComponent(roleId)}`, {
        avatar: cleanLook,
      });
      if (destroyed) return;
      if (roleIdx >= 0) {
        const returnedRole = res?.role && typeof res.role === 'object' ? res.role : {};
        roles[roleIdx] = {
          ...roles[roleIdx],
          ...returnedRole,
          avatar: resolveRoleLookKey(returnedRole) === cleanLook ? returnedRole.avatar || cleanLook : cleanLook,
        };
      }
      openRoleAvatarPickerId = '';
      const rName = roleIdx >= 0 ? roles[roleIdx].name : roleId;
      const lookLabel = ROLE_AVATAR_PRESET_MAP.get(cleanLook)?.label || '罗小黑';
      toast(`已为「${rName}」换装为「${lookLabel}」`, 'ok');
    } catch (err) {
      if (roleIdx >= 0) {
        roles[roleIdx] = { ...roles[roleIdx], avatar: prevAvatar };
      }
      if (!destroyed) toast(err?.message || '更换角色头像失败', 'danger');
    } finally {
      savingRoleAvatarId = '';
      if (!destroyed) render({ preserveFocus: true });
    }
  }

  function ensureRoleDetailDraft(roleObj) {
    if (!roleObj) return null;
    if (!roleDetailDraft || roleDetailDraft.roleId !== roleObj.id) {
      roleDetailDraft = {
        roleId: roleObj.id,
        name: String(roleObj.name || roleObj.id || ''),
        desc: String(roleObj.roleDesc || roleObj.desc || ''),
        definition: String(roleObj.definition || roleObj.systemPrompt || roleObj.roleDesc || roleObj.desc || ''),
        model: String(roleObj.model || roleObj.defaultModel || 'dsh-auto'),
        keywordsText: Array.isArray(roleObj.keywords) ? roleObj.keywords.join(', ') : '',
        avatar: resolveRoleLookKey(roleObj) || roleObj.avatar || 'custom',
        enabled: roleObj.enabled !== false,
      };
    }
    return roleDetailDraft;
  }

  function syncRoleDetailDraftFromDom() {
    if (!roleDetailDraft) return;
    const nEl = hostEl.querySelector('#acRdName');
    const dEl = hostEl.querySelector('#acRdDesc');
    const defEl = hostEl.querySelector('#acRdDef');
    const mEl = hostEl.querySelector('#acRdModel');
    const kEl = hostEl.querySelector('#acRdKeywords');
    const enEl = hostEl.querySelector('#acRdEnabled');
    if (nEl) roleDetailDraft.name = nEl.value;
    if (dEl) roleDetailDraft.desc = dEl.value;
    if (defEl) roleDetailDraft.definition = defEl.value;
    if (mEl) roleDetailDraft.model = mEl.value;
    if (kEl) roleDetailDraft.keywordsText = kEl.value;
    if (enEl) roleDetailDraft.enabled = Boolean(enEl.checked);
  }

  async function handleSaveRoleDetail() {
    if (!focusedRoleId || roleDetailSaving) return;
    syncRoleDetailDraftFromDom();
    if (!roleDetailDraft) return;
    const name = String(roleDetailDraft.name || '').trim();
    if (!name) {
      toast('角色名称不能为空', 'warn');
      return;
    }
    const desc = String(roleDetailDraft.desc || '').trim();
    const definition = String(roleDetailDraft.definition || '').trim() || desc;
    const modelVal = String(roleDetailDraft.model || '').trim() || 'dsh-auto';
    const keywords = String(roleDetailDraft.keywordsText || '')
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const avatar = normalizeRoleLookKey(roleDetailDraft.avatar) || roleDetailDraft.avatar || 'custom';
    const enabled = Boolean(roleDetailDraft.enabled);

    roleDetailSaving = true;
    render({ preserveFocus: false });
    try {
      const res = await apiPut(`/api/agent-chat/roles/${encodeURIComponent(focusedRoleId)}`, {
        name,
        desc,
        roleDesc: desc,
        definition,
        model: modelVal,
        defaultModel: modelVal === 'dsh-auto' ? '' : modelVal,
        keywords,
        avatar,
        enabled,
      });
      if (destroyed) return;
      const idx = roles.findIndex((r) => r.id === focusedRoleId);
      const returned = res?.role && typeof res.role === 'object' ? res.role : {};
      if (idx >= 0) {
        roles[idx] = {
          ...roles[idx],
          ...returned,
          name,
          desc,
          roleDesc: desc,
          definition,
          model: modelVal === 'dsh-auto' ? '' : modelVal,
          defaultModel: modelVal === 'dsh-auto' ? '' : modelVal,
          keywords,
          avatar: resolveRoleLookKey(returned) === avatar ? returned.avatar || avatar : avatar,
          enabled,
        };
      }
      roleDetailDraft = null;
      broadcastChannelsSync('agent-chat');
      toast(`已保存角色「${name}」配置`, 'ok');
    } catch (err) {
      if (!destroyed) toast(err?.message || '保存角色配置失败', 'danger');
    } finally {
      roleDetailSaving = false;
      if (!destroyed) render({ preserveFocus: false });
    }
  }

  function renderHeaderBar() {
    const isLive = connection?.mode === 'live' && connection?.connected;
    const isGwReady = aiEngineStatus?.mode === 'model_gateway' || Boolean(aiEngineStatus?.gatewayReady);
    const isUnconfigured = aiEngineStatus?.mode === 'unconfigured';
    const connCls = isLive || isGwReady ? 'live' : 'demo';
    const connLabel = isLive
      ? `DSH 12 在线 · ${connection.latencyMs ?? 0}ms`
      : isGwReady
        ? `模型网关在线 · 已就绪`
        : isUnconfigured
          ? `未连接 AI 引擎 · 去配置`
          : config?.hasToken
            ? `DSH 12 异常 · 检查`
            : `演示模式 · 配置 DSH`;

    const pct = Math.min(100, Math.max(0, Number(contextStats?.pct || 0)));
    const ringCls = pct >= 85 ? 'danger' : pct >= 65 ? 'warn' : '';
    const ringC = 2 * Math.PI * 6;
    const ringOff = ringC * (1 - pct / 100);
    const usedTok = Number(contextStats?.usedTokens || 0);
    const budgetTok = Number(contextStats?.budgetTokens || 4000);
    const sysTok = Math.min(usedTok, 420);
    const memTok = Math.min(Math.max(0, usedTok - sysTok), contextStats?.dividerMsgId ? 240 : 120);
    const toolTok = Math.min(Math.max(0, usedTok - sysTok - memTok), Math.round(usedTok * 0.22));
    const msgTok = Math.max(0, usedTok - sysTok - memTok - toolTok);
    const freeTok = Math.max(0, budgetTok - usedTok);

    return `
      <div class="ac-head-bar">
        <div class="ac-head-left">
          <button type="button" class="ac-conn-pill ${connCls}" id="acBtnConnConfig" title="点击前往「AI 底座与 MCP」管理 DSH 连接与角色池">
            <span class="ac-dot"></span>
            <span>${esc(connLabel)}</span>
          </button>
          <div class="ac-ctx-wrap">
            <button type="button" class="ac-ctx-meter" id="acBtnCtxPop" title="查看上下文分类占比与剪枝详情">
              <svg class="ac-ring-svg" viewBox="0 0 16 16" aria-hidden="true">
                <circle class="ac-ring-track" cx="8" cy="8" r="6"></circle>
                ${pct > 0 ? `<circle class="ac-ring-val ${ringCls}" cx="8" cy="8" r="6" stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${ringOff.toFixed(1)}"></circle>` : ''}
              </svg>
              <span class="mono">${esc(fmtTokens(usedTok))} / ${esc(fmtTokens(budgetTok))}</span>
              <span class="mono" style="opacity:0.75;">${pct}%</span>
            </button>
            <div class="ac-ctx-popover ${ctxPopoverOpen ? 'open' : ''}" id="acCtxPopover">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="font-size:12.5px;">上下文硬预算占用</strong>
                <span class="mono" style="font-weight:700;">${pct}% (${esc(fmtTokens(usedTok))} / ${esc(fmtTokens(budgetTok))})</span>
              </div>
              <div class="ac-ctx-stack-bar" title="红线为 85% 自动压缩阈值">
                <span class="ac-ctx-seg sys" style="flex-grow:${Math.max(1, sysTok)};"></span>
                <span class="ac-ctx-seg mem" style="flex-grow:${Math.max(0, memTok)};"></span>
                <span class="ac-ctx-seg msg" style="flex-grow:${Math.max(0, msgTok)};"></span>
                <span class="ac-ctx-seg tool" style="flex-grow:${Math.max(0, toolTok)};"></span>
                <span style="flex-grow:${Math.max(1, freeTok)};"></span>
                <span class="ac-ctx-threshold"></span>
              </div>
              <div class="ac-ctx-legend">
                <div class="ac-ctx-legend-row"><span><i class="ac-ctx-dot" style="background:var(--indigo);"></i>角色人设与规则</span><span class="mono">${esc(fmtTokens(sysTok))}</span></div>
                <div class="ac-ctx-legend-row"><span><i class="ac-ctx-dot" style="background:var(--teal);"></i>管家冻结摘要</span><span class="mono">${esc(fmtTokens(memTok))}</span></div>
                <div class="ac-ctx-legend-row"><span><i class="ac-ctx-dot" style="background:var(--accent);"></i>近期对话 (${contextStats?.activeMessages || 0} 条)</span><span class="mono">${esc(fmtTokens(msgTok))}</span></div>
                <div class="ac-ctx-legend-row"><span><i class="ac-ctx-dot" style="background:var(--warn);"></i>工具输出 (Soft ${contextStats?.softTrimmed || 0} / Clear ${contextStats?.hardCleared || 0})</span><span class="mono">${esc(fmtTokens(toolTok))}</span></div>
              </div>
              <div style="font-size:11px;color:var(--text-muted);border-top:1px solid var(--ios-divider);padding-top:6px;">
                后台上下文管家自动画线托管中${contextStats?.continuousRemainingSec > 0 ? ` · 连续直通剩余 ${contextStats.continuousRemainingSec}s` : ''}
              </div>
            </div>
          </div>
          ${contextStats?.continuousRemainingSec > 0 ? `<span class="ac-pill ok">连续直通 ${contextStats.continuousRemainingSec}s</span>` : ''}
        </div>
        <div class="ac-head-right">
          <button type="button" class="ac-btn primary" id="acBtnNewRoom">+ 新建频道</button>
          <button type="button" class="ac-btn subtle" id="acBtnNewRole">+ 新增角色</button>
          <button type="button" class="ac-btn subtle" id="acBtnToggleRight">${inspectorCollapsed ? '展开右侧栏' : '折叠右侧栏'}</button>
        </div>
      </div>
    `;
  }

  function renderMessageItem(m, rMap) {
    if (m.senderType === 'divider') {
      return `
        <div class="ac-divider" data-msg-id="${esc(m.id)}">
          <span class="ac-divider-pill">
            <span>✨ ${esc(m.content || '群管家已自动开启新话题')}</span>
            <button type="button" class="ac-divider-undo" data-undo-divider="${esc(m.id)}">撤销分割</button>
          </span>
        </div>
      `;
    }

    const isUser = m.senderType === 'user';
    const curRoom = activeRoom();
    const inAssistant = isAssistantRoom(curRoom) || activeRoomId === ASSISTANT_ROOM_ID;
    const isChiefInAssistant = !isUser && inAssistant && (!m.roleId || m.roleId === 'chief');
    const isAiUnconfigured = Boolean(m.meta?.aiNotConfigured);
    const role = rMap.get(m.roleId) || null;
    const senderName = isUser
      ? '杰'
      : isChiefInAssistant
        ? '小黑'
        : m.roleName || m.senderName || role?.name || m.roleId || 'Agent';
    const subTag = !isUser && m.subagentSeq > 1 ? `<span class="ac-pill blue mono">子代理 #${m.subagentSeq}</span>` : (!isUser && m.subagentSeq === 1 && m.status === 'running' ? `<span class="ac-pill blue mono">#1</span>` : '');
    const routeBadge = !isUser && !isAiUnconfigured && m.routeMode && ROUTE_MODE_LABELS[m.routeMode]
      ? `<span class="ac-pill ${ROUTE_MODE_LABELS[m.routeMode].cls}" title="${esc(m.routeReason || '')}">${esc(ROUTE_MODE_LABELS[m.routeMode].text)}</span>`
      : '';
    const avatarHtml = isUser
      ? `<div class="ac-sq lg ac-tone-indigo">杰</div>`
      : renderRoleAvatar(role || { id: m.roleId, name: senderName }, 'lg');

    const qTime = m.replyQuote?.time ? fmtClock(m.replyQuote.time) || m.replyQuote.time : '';
    const quoteHtml = m.replyQuote
      ? `
        <button type="button" class="ac-quote-ref" data-jump-msg="${esc(m.replyQuote.id)}">
          <span class="ac-quote-head">↩ 回复 ${esc(m.replyQuote.sender || '')}${qTime ? ` · ${esc(qTime)}` : ''}</span>
          <span class="ac-quote-text">${esc(m.replyQuote.excerpt || '')}</span>
        </button>
      `
      : '';

    // OpenBot-Style Unified Steps Disclosure (suppressed when AI engine is unconfigured)
    const stepItems = [];
    let failedSteps = 0;
    if (!isAiUnconfigured) {
      if (m.thinkingText) {
        stepItems.push(`
          <div class="ac-step-item">
            <div style="display:flex;align-items:center;gap:6px;font-weight:650;color:var(--indigo-text);"><span>✦</span><span>思考与路由推理</span></div>
            <div>${esc(m.thinkingText).replace(/\n/g, '<br>')}</div>
          </div>
        `);
      }
      if (Array.isArray(m.traces) && m.traces.length) {
        for (const tr of m.traces) {
          if (tr.status === 'error') failedSteps += 1;
          const stCls = tr.status === 'running' ? 'blue' : tr.status === 'error' ? 'danger' : tr.tool === 'model_switch' ? 'indigo' : 'ok';
          const stText = tr.status === 'running' ? '执行中…' : tr.status === 'error' ? '失败' : tr.tool === 'model_switch' ? '模型切换' : `${fmtElapsed(tr.durationMs) || '完成'}`;
          stepItems.push(`
            <div class="ac-step-item">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span class="mono" style="font-weight:650;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${tr.tool === 'model_switch' ? '⇄' : '⌘'} ${esc(tr.name || tr.tool || 'tool')}</span>
                <span class="ac-pill ${stCls} mono">${esc(stText)}</span>
              </div>
              ${tr.args ? `<pre class="ac-code">${esc(tr.args)}</pre>` : ''}
              ${tr.output ? `<pre class="ac-code">${esc(tr.output)}</pre>` : ''}
            </div>
          `);
        }
      }
    }
    let stepsHtml = '';
    if (!isAiUnconfigured && stepItems.length) {
      const sid = `steps-${m.id}`;
      const isOpen = openTraceIds.has(sid);
      const toolCnt = Array.isArray(m.traces) ? m.traces.length : 0;
      const summary = `${stepItems.length} 个执行步骤${toolCnt ? ` · ${toolCnt} 次工具调用` : ''}`;
      stepsHtml = `
        <div class="ac-steps-wrap ${isOpen ? 'open' : ''}" data-trace-id="${esc(sid)}">
          <button type="button" class="ac-steps-head" data-toggle-trace="${esc(sid)}">
            <span class="ac-trace-icon ${toolCnt ? 'tool' : 'think'}">${toolCnt ? '⌘' : '✦'}</span>
            <span style="flex:1;">${esc(summary)}</span>
            ${failedSteps ? `<span class="ac-pill danger">${failedSteps} 失败</span>` : ''}
            ${m.elapsedMs ? `<span class="mono" style="font-size:10.5px;color:var(--text-muted);">${esc(fmtElapsed(m.elapsedMs))}</span>` : ''}
            <span class="ac-steps-arrow" style="font-size:10.5px;color:var(--text-muted);">${isOpen ? '▾' : '▸'}</span>
          </button>
          <div class="ac-steps-body">
            <div class="ac-steps-inner">
              <div class="ac-steps-timeline">${stepItems.join('')}</div>
            </div>
          </div>
        </div>
      `;
    }

    // EGM Auto-Review Report Card (compatible with reviewCard/egmReview & axes/tracks/checks)
    let egmHtml = '';
    const egm = m.egmReview || m.reviewCard;
    if (egm && typeof egm === 'object') {
      const rawItems = Array.isArray(egm.axes) && egm.axes.length
        ? egm.axes
        : Array.isArray(egm.tracks) && egm.tracks.length
          ? egm.tracks
          : Array.isArray(egm.checks)
            ? egm.checks
            : [];
      const rawVerdict = String(egm.status || egm.verdict || '').toLowerCase();
      const isPass = ['completed', 'passed', 'approved', 'ok'].includes(rawVerdict);
      const isWarn = ['needs_review', 'failed', 'rejected', 'warn', 'error'].includes(rawVerdict);
      const egmBadgeCls = isPass ? 'ok' : isWarn ? 'warn' : 'blue';
      const egmBadgeText = isPass ? '复核通过' : isWarn ? '需关注修订' : '独立审查中…';

      if (rawItems.length || egm.summary) {
        egmHtml = `
          <div class="ac-egm-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:700;">
              <span>🔍 自动审核角色（EGM 双路独立复核）</span>
              <span class="ac-pill ${egmBadgeCls}">${egmBadgeText}</span>
            </div>
            ${
              egm.summary
                ? `<div style="font-size:11.5px;color:var(--text-secondary);">${esc(egm.summary)}${egm.consensusScore ? `（一致性 ${Math.round(Number(egm.consensusScore) * 100)}%）` : ''}</div>`
                : ''
            }
            ${rawItems
              .map((rawAx, axIdx) => {
                const ax = typeof rawAx === 'string' ? { title: rawAx, status: 'passed' } : rawAx || {};
                const axSt = String(ax.status || '').toLowerCase();
                const axOk = ['completed', 'passed', 'approved', 'ok'].includes(axSt);
                const axFindings = Array.isArray(ax.findings) ? ax.findings : [];
                const axTitle = ax.title || ax.name || ax.track || ax.id || `复核项 #${axIdx + 1}`;
                const axNote = ax.note || ax.detail || ax.summary || '';
                return `
                  <div class="ac-egm-axis">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                      <strong>${esc(axTitle)}</strong>
                      <span class="ac-pill ${axFindings.length ? 'warn' : axOk ? 'ok' : 'blue'}">${axFindings.length ? `${axFindings.length} 项发现` : axOk ? '无缺陷' : esc(ax.status || '核验中')}</span>
                    </div>
                    ${axNote ? `<div style="font-size:11.5px;color:var(--text-secondary);">${esc(axNote)}</div>` : ''}
                    ${
                      axFindings.length
                        ? axFindings
                            .map(
                              (f) => `
                          <div style="font-size:11.5px;color:var(--text-secondary);">
                            <span class="ac-pill ${f.severity === 'blocker' ? 'danger' : f.severity === 'major' ? 'warn' : 'teal'} mono">${esc(f.severity || 'info')}</span>
                            <span>${esc(f.instruction || f.quote || f.note || '')}</span>
                          </div>
                        `
                            )
                            .join('')
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }
    }

    // DSH Approval Card
    let approvalHtml = '';
    if (m.approval) {
      const ap = m.approval;
      const stCls = ap.state === 'approved' ? 'approved' : ap.state === 'denied' ? 'denied' : '';
      const scopes = Array.isArray(ap.scopes) && ap.scopes.length ? ap.scopes : ['once', 'session', 'all'];
      approvalHtml = `
        <div class="ac-approval-card ${stCls}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:700;">
            <span>${ap.state === 'approved' ? '✅ DSH 业务操作已批准执行' : ap.state === 'denied' ? '⛔ 已拒绝执行' : '🛡️ DSH 业务操作待审批'}</span>
            <span class="ac-msg-model">${esc(ap.tool || 'dsh.task')}</span>
          </div>
          <div style="color:var(--text-secondary);">${esc(ap.desc || ap.summary || '需要你的确认后方可继续执行')}</div>
          ${ap.result ? `<pre class="ac-code">${esc(ap.result)}</pre>` : ''}
          ${
            ap.state === 'pending'
              ? `
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <select class="ac-input ac-compact-select" data-native-select="true" data-approve-scope="${esc(m.id)}" style="width:auto;height:26px;font-size:11.5px;padding:2px 8px;">
                ${scopes
                  .map(
                    (s) =>
                      `<option value="${esc(s)}" ${s === (ap.scope || 'once') ? 'selected' : ''}>${s === 'once' ? '仅本次生效' : s === 'session' ? '本会话 24h 内同类免批' : '全部会话 30 天同类免批'}</option>`
                  )
                  .join('')}
              </select>
              <button type="button" class="ac-btn ok sm" data-approve-btn="${esc(m.id)}" data-approve-digest="${esc(ap.digest || '')}" data-decision="approve">✓ 批准执行</button>
              <button type="button" class="ac-btn danger sm" data-approve-btn="${esc(m.id)}" data-approve-digest="${esc(ap.digest || '')}" data-decision="deny">拒绝</button>
            </div>
          `
              : ''
          }
        </div>
      `;
    }

    const statusPill =
      m.status === 'running' || m.status === 'queued'
        ? `<span class="ac-pill blue"><span class="ac-pulse"></span>${m.status === 'queued' ? '排队中' : '执行中'}</span>`
        : m.status === 'failed'
          ? `<span class="ac-pill danger">失败</span>`
          : m.status === 'cancelled'
            ? `<span class="ac-pill">已中止</span>`
            : '';

    const excerpt = String(m.content || '').replace(/\s+/g, ' ').slice(0, 80);

    const hasExplicitPanelCards = Array.isArray(m.panelCards) && m.panelCards.length > 0;
    const legacySnap = !isUser && !hasExplicitPanelCards ? extractLegacyPanelSnapshot(m.content || '') : null;
    const displayContent = legacySnap ? legacySnap.cleanedContent : m.content;
    const effectivePanelCards = hasExplicitPanelCards
      ? m.panelCards
      : legacySnap?.fallbackCards || [];
    const panelCardsHtml = !isUser && effectivePanelCards.length
      ? renderPanelCardsHtml(effectivePanelCards, { compact: false })
      : '';

    const effectiveModel = m.modelUsed || m.meta?.acpModel || m.usage?.model || '';
    const effectiveThought = m.thoughtLevel || m.meta?.thoughtLevel || '';
    const switchCount = Array.isArray(m.modelSwitches) ? m.modelSwitches.length : 0;
    const switchableModels = [
      'antigravity/gemini-4-hydrogen',
      'antigravity/gemini-4-neon',
      'antigravity/gemini-4-carbon',
      ...models.filter((opt) => opt.available !== false).map((opt) => opt.id),
    ].filter((v, i, arr) => v && arr.indexOf(v) === i);

    return `
      <div class="ac-msg ${isUser ? 'user' : 'agent'}" data-msg-id="${esc(m.id)}">
        ${avatarHtml}
        <div class="ac-msg-col">
          <div class="ac-msg-meta">
            <span class="ac-msg-name">${esc(senderName)}</span>
            ${subTag}
            ${
              !isUser && !isAiUnconfigured && effectiveModel
                ? `<span class="ac-msg-model" title="${esc(effectiveModel)}">${esc(shortModelName(effectiveModel))}${effectiveThought ? ` · ${esc(effectiveThought)}` : ''}</span>`
                : ''
            }
            ${!isUser && !isAiUnconfigured && m.autoModelSelected ? `<span class="ac-pill indigo" title="${esc(m.tierReason || '助理根据复杂度动态选型')}">✦ 助理自动选择</span>` : ''}
            ${!isUser && !isAiUnconfigured && switchCount > 0 ? `<span class="ac-pill teal" title="执行过程中动态切换了模型或思考强度">⇄ 切换 ${switchCount} 次</span>` : ''}
            ${routeBadge}
            ${statusPill}
            <span class="mono">${esc(fmtClock(m.createdAt))}</span>
            ${!isUser && m.elapsedMs ? `<span class="mono">⏱ ${esc(fmtElapsed(m.elapsedMs))}</span>` : ''}
            ${!isUser && !isAiUnconfigured && m.tokenEst ? `<span class="mono">~${esc(fmtTokens(m.tokenEst))} tok</span>` : ''}
          </div>
          <div class="ac-msg-bubble">
            ${quoteHtml}
            ${stepsHtml}
            ${displayContent ? `<div class="ac-msg-text">${renderMarkdownLite(displayContent)}</div>` : ''}
            ${panelCardsHtml}
            ${
              isAiUnconfigured
                ? `
              <div class="ac-unconfigured-cta">
                <button type="button" class="ac-btn primary sm" data-go-ai-config="agent-settings">配置 12 号机 DSH / 角色池 ↗</button>
                <button type="button" class="ac-btn subtle sm" data-go-ai-config="agent-usage">配置模型网关与额度 ↗</button>
              </div>
            `
                : ''
            }
            ${
              m.spawnedChannel
                ? renderSpawnedChannelCardHtml(m.spawnedChannel, roles, {
                    editingKey: editingSpawnCardKey,
                    draftName: editingSpawnDraftName,
                    cardKey: `chat-${m.id}`,
                  })
                : ''
            }
            ${egmHtml}
            ${approvalHtml}
          </div>
          <div class="ac-msg-actions">
            <button
              type="button"
              class="ac-act-btn"
              data-reply-msg="${esc(m.id)}"
              data-reply-sender="${esc(senderName + (m.subagentSeq > 1 ? ` #${m.subagentSeq}` : ''))}"
              data-reply-excerpt="${esc(excerpt)}"
              data-reply-time="${esc(fmtClock(m.createdAt))}"
              data-reply-role="${esc(m.roleId || '')}"
            >↩ 引用回复</button>
            ${!isUser && role && !isChiefInAssistant ? `<button type="button" class="ac-act-btn" data-insert-at="@${esc(role.name)}">@${esc(role.name)}</button>` : ''}
            ${
              !isUser && (m.status === 'running' || m.status === 'queued')
                ? `
              <select class="ac-input ac-role-bind-select ac-compact-select" data-native-select="true" data-switch-model-msg="${esc(m.id)}" title="运行中动态切换模型">
                ${switchableModels
                  .map(
                    (mid) =>
                      `<option value="${esc(mid)}" ${mid === effectiveModel ? 'selected' : ''}>${esc(shortModelName(mid))}</option>`
                  )
                  .join('')}
              </select>
              <select class="ac-input ac-compact-select" data-native-select="true" data-switch-thought-msg="${esc(m.id)}" title="运行中动态切换思考强度" style="width:auto;height:26px;font-size:11.5px;padding:2px 8px;border-radius:8px;">
                <option value="low" ${effectiveThought === 'low' ? 'selected' : ''}>思考: low</option>
                <option value="medium" ${!effectiveThought || effectiveThought === 'medium' ? 'selected' : ''}>思考: medium</option>
                <option value="high" ${effectiveThought === 'high' ? 'selected' : ''}>思考: high</option>
              </select>
              <button type="button" class="ac-act-btn" data-cancel-msg="${esc(m.id)}">⏹ 停止子代理</button>
            `
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderChatWorkspace() {
    const room = activeRoom();
    const rMap = roleMap();
    const inAssistant = isAssistantRoom(room) || activeRoomId === ASSISTANT_ROOM_ID;
    const isSpawned = isSpawnedChannel(room);
    const isHeaderEditing = !inAssistant && Boolean(room?.id && editingHeaderRoomId === room.id);

    const roomMembers = inAssistant
      ? roles
      : (room?.members || []).map((id) => rMap.get(id)).filter(Boolean);
    const defaultRole = rMap.get(room?.lastActiveRoleId || room?.defaultRoleId);

    const subagentBarHtml = activeSubagents.length
      ? `
        <div class="ac-subagent-bar">
          <span style="font-size:11px;font-weight:700;color:var(--accent-text);">并发子代理 (${activeSubagents.length})：</span>
          ${activeSubagents
            .map(
              (s) => `
            <span class="ac-subagent-chip">
              <span class="ac-pulse"></span>
              ${renderRoleAvatar(rMap.get(s.roleId) || { id: s.roleId, name: s.roleName || s.senderName }, 'xs')}
              <span>${esc(s.roleName || s.senderName || s.roleId)} #${esc(String(s.subagentSeq || 1))}</span>
              <span class="mono" style="opacity:0.8;">${esc(fmtElapsed(s.elapsedMs) || '执行中')}</span>
              <button type="button" class="ac-divider-undo" data-cancel-msg="${esc(s.messageId || s.msgId || '')}" title="中止该子代理">✕</button>
            </span>
          `
            )
            .join('')}
        </div>
      `
      : '';

    // Build per-role tasks & completed results for the upgraded right inspector
    const stripMdExcerpt = (raw, maxLen = 120) => {
      const plain = String(raw || '')
        .replace(/```[\s\S]*?```/g, ' [代码片段] ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/^#+\s*/gm, '')
        .replace(/\s+/g, ' ')
        .trim();
      return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
    };

    const inspectorTasks = [];
    const seenTaskMsgIds = new Set();
    for (let i = 0; i < messages.length; i += 1) {
      const m = messages[i];
      if (!m || m.senderType !== 'agent' || m.meta?.aiNotConfigured) continue;
      seenTaskMsgIds.add(m.id);

      let goal = String(m.replyQuote?.excerpt || '').trim();
      if (!goal) {
        for (let j = i - 1; j >= 0; j -= 1) {
          if (messages[j]?.senderType === 'user' && messages[j]?.content) {
            goal = stripMdExcerpt(messages[j].content, 68);
            break;
          }
        }
      }
      if (!goal) goal = stripMdExcerpt(m.content || '角色协同执行任务', 68);

      const isSpawnRun = Number(m.spawnedChannel?.runningCount || 0) > 0;
      const isRun = m.status === 'running' || m.status === 'queued' || isSpawnRun;
      const isPending = m.status === 'approval_required' || m.approval?.state === 'pending';
      const isFailed = m.status === 'failed';
      const isCancelled = m.status === 'cancelled';
      const isDone = !isRun && !isPending && !isFailed && !isCancelled;

      const roleObj = rMap.get(m.roleId) || { id: m.roleId || 'chief', name: m.roleName || m.senderName || 'Agent' };
      const isChiefInAssistant = inAssistant && (!m.roleId || m.roleId === 'chief');
      const roleDisplay = isChiefInAssistant ? '小黑' : m.roleName || m.senderName || roleObj.name || m.roleId || 'Agent';

      const ts = Date.parse(m.updatedAt || m.createdAt || '') || i;
      const priority = isRun ? 0 : isPending ? 1 : 2;
      inspectorTasks.push({
        id: m.id,
        msg: m,
        role: roleObj,
        roleDisplay,
        isChiefInAssistant,
        goal,
        isRun,
        isPending,
        isFailed,
        isCancelled,
        isDone,
        priority,
        ts,
      });
    }

    for (const s of activeSubagents) {
      const sid = s.messageId || s.msgId || '';
      if (sid && seenTaskMsgIds.has(sid)) continue;
      const roleObj = rMap.get(s.roleId) || { id: s.roleId || 'chief', name: s.roleName || s.senderName || 'Agent' };
      const isChiefInAssistant = inAssistant && (!s.roleId || s.roleId === 'chief');
      inspectorTasks.push({
        id: sid || `sub-${s.roleId}-${s.subagentSeq || 1}`,
        msg: {
          id: sid,
          roleId: s.roleId,
          subagentSeq: s.subagentSeq || 1,
          status: 'running',
          modelUsed: s.model || '',
          elapsedMs: s.elapsedMs || 0,
          createdAt: s.startedAt || '',
        },
        role: roleObj,
        roleDisplay: isChiefInAssistant ? '小黑' : s.roleName || s.senderName || roleObj.name || s.roleId || 'Agent',
        isChiefInAssistant,
        goal: s.goal || '子代理正在并行执行中…',
        isRun: true,
        isPending: false,
        isFailed: false,
        isCancelled: false,
        isDone: false,
        priority: 0,
        ts: Date.now(),
      });
    }

    inspectorTasks.sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : b.ts - a.ts));

    const taskSummary = {
      running: inspectorTasks.filter((t) => t.isRun).length,
      pending: inspectorTasks.filter((t) => t.isPending).length,
      completed: inspectorTasks.filter((t) => t.isDone).length,
      total: inspectorTasks.length,
    };
    taskSummary.pct = taskSummary.total > 0 ? Math.round((taskSummary.completed / taskSummary.total) * 100) : 0;

    const completedResults = messages
      .filter(
        (m) =>
          m &&
          m.senderType === 'agent' &&
          m.status === 'completed' &&
          !m.meta?.aiNotConfigured &&
          (String(m.content || '').trim() || (Array.isArray(m.panelCards) && m.panelCards.length > 0))
      )
      .slice()
      .reverse()
      .slice(0, 12);

    const deliverableTotal = artifacts.length + completedResults.length;

    let rightHtml = '';
    if (rightTab === 'tasks') {
      const summaryCardHtml = `
        <div class="ac-task-summary">
          <div class="ac-task-stats">
            <div class="ac-task-stat tone-blue">
              <span class="ac-task-stat-val mono">${esc(String(taskSummary.running))}</span>
              <span class="ac-task-stat-lbl">进行中</span>
            </div>
            <div class="ac-task-stat tone-warn">
              <span class="ac-task-stat-val mono">${esc(String(taskSummary.pending))}</span>
              <span class="ac-task-stat-lbl">待审批</span>
            </div>
            <div class="ac-task-stat tone-ok">
              <span class="ac-task-stat-val mono">${esc(String(taskSummary.completed))}</span>
              <span class="ac-task-stat-lbl">已完成</span>
            </div>
            <div class="ac-task-stat">
              <span class="ac-task-stat-val mono">${esc(String(taskSummary.total))}</span>
              <span class="ac-task-stat-lbl">总任务</span>
            </div>
          </div>
          <div class="ac-task-prog-head">
            <span>整体完成进度</span>
            <span class="mono">${esc(String(taskSummary.pct))}%</span>
          </div>
          <div class="ac-task-progress-track">
            <div class="ac-task-progress-fill ${taskSummary.running > 0 ? 'is-pulsing' : ''}" style="width:${taskSummary.pct}%;"></div>
          </div>
        </div>
      `;

      const taskCardsHtml = inspectorTasks.length
        ? inspectorTasks
            .map((t) => {
              const m = t.msg;
              const statusPillHtml = t.isRun
                ? `<span class="ac-pill blue"><span class="ac-pulse"></span>执行中</span>`
                : t.isPending
                  ? `<span class="ac-pill warn">待审批</span>`
                  : t.isFailed
                    ? `<span class="ac-pill danger">失败</span>`
                    : t.isCancelled
                      ? `<span class="ac-pill">已中止</span>`
                      : `<span class="ac-pill ok">已完成</span>`;

              const modelTxt = shortModelName(m.modelUsed || m.meta?.acpModel || m.usage?.model || '');
              const elapsedTxt = fmtElapsed(m.elapsedMs);
              const roleBadge = t.isChiefInAssistant
                ? '<span class="ac-pill indigo">小黑</span>'
                : t.role?.isSteward || m.roleId === 'chief'
                  ? '<span class="ac-pill indigo">管家</span>'
                  : '';
              const seqBadge = m.subagentSeq > 1 || (m.subagentSeq === 1 && t.isRun)
                ? `<span class="ac-pill blue mono">#${esc(String(m.subagentSeq))}</span>`
                : '';

              const subStepRows = [];
              if (Array.isArray(m.traces) && m.traces.length) {
                for (const tr of m.traces.slice(0, 6)) {
                  const st = tr.status === 'error' ? 'err' : tr.status === 'running' ? 'run' : 'ok';
                  const dot = st === 'err' ? '✕' : st === 'run' ? '●' : '✓';
                  const dur = tr.status === 'running' ? '执行中' : fmtElapsed(tr.durationMs);
                  subStepRows.push(`
                    <div class="ac-task-step-row is-${st}">
                      <span class="ac-task-step-dot">${dot}</span>
                      <span class="ac-task-step-name mono">${esc(tr.name || tr.tool || 'tool')}</span>
                      ${dur ? `<span class="ac-task-step-meta mono">${esc(dur)}</span>` : ''}
                    </div>
                  `);
                }
              }

              const egm = m.egmReview || m.reviewCard;
              const egmTracks = Array.isArray(egm?.axes) && egm.axes.length
                ? egm.axes
                : Array.isArray(egm?.tracks) && egm.tracks.length
                  ? egm.tracks
                  : Array.isArray(egm?.checks)
                    ? egm.checks
                    : [];
              for (let idx = 0; idx < egmTracks.length && idx < 4; idx += 1) {
                const rawAx = egmTracks[idx];
                const ax = typeof rawAx === 'string' ? { title: rawAx, status: 'passed' } : rawAx || {};
                const axSt = String(ax.status || '').toLowerCase();
                const isOk = ['completed', 'passed', 'approved', 'ok'].includes(axSt);
                const isErr = ['failed', 'rejected', 'error'].includes(axSt);
                const stCls = isErr ? 'err' : isOk ? 'ok' : 'run';
                const dot = isErr ? '✕' : isOk ? '✓' : '●';
                subStepRows.push(`
                  <div class="ac-task-step-row is-${stCls}">
                    <span class="ac-task-step-dot">${dot}</span>
                    <span class="ac-task-step-name">EGM · ${esc(ax.title || ax.name || ax.track || `复核 #${idx + 1}`)}</span>
                  </div>
                `);
              }

              let spawnedSubHtml = '';
              if (m.spawnedChannel && m.spawnedChannel.roomId) {
                const sc = m.spawnedChannel;
                const scRun = Number(sc.runningCount || 0);
                const scRoles = (Array.isArray(sc.memberRoleIds) ? sc.memberRoleIds : [])
                  .map((rid) => rMap.get(rid) || { id: rid, name: rid })
                  .slice(0, 4);
                spawnedSubHtml = `
                  <div class="ac-task-spawn-box">
                    <div class="ac-task-spawn-top">
                      <span class="ac-task-spawn-title">✦ #${esc(sc.name || '协同频道')}</span>
                      <span class="ac-pill ${scRun > 0 ? 'blue' : 'ok'}">${scRun > 0 ? `${scRun} 协同中` : `${Number(sc.messageCount || 0)} 条进展`}</span>
                    </div>
                    <div class="ac-task-progress-track sm">
                      <div class="ac-task-progress-fill ${scRun > 0 ? 'is-pulsing' : ''}" style="width:${scRun > 0 ? 64 : 100}%;"></div>
                    </div>
                    <div class="ac-task-spawn-foot">
                      <div class="ac-spawn-avatars">
                        ${scRoles.map((sr) => `<span class="ac-spawn-av-item" title="${esc(sr.name || sr.id)}">${renderRoleAvatar(sr, 'xs')}</span>`).join('')}
                      </div>
                      ${sc.exists !== false ? `<button type="button" class="ac-btn subtle sm" data-enter-spawn-channel="${esc(sc.roomId)}">进入 #频道 ↗</button>` : ''}
                    </div>
                  </div>
                `;
              }

              const singleRunningBar =
                t.isRun && subStepRows.length === 0 && !spawnedSubHtml
                  ? `
                    <div class="ac-task-live-row">
                      <div class="ac-task-indeterminate"><span class="ac-task-indeterminate-bar"></span></div>
                      ${m.id ? `<button type="button" class="ac-btn danger sm" data-cancel-msg="${esc(m.id)}">⏹ 停止</button>` : ''}
                    </div>
                  `
                  : '';

              return `
                <div class="ac-task-card ${t.isRun ? 'is-running' : t.isPending ? 'is-pending' : ''}">
                  <div class="ac-task-head">
                    ${renderRoleAvatar(t.role, '')}
                    <div class="ac-task-head-main">
                      <div class="ac-task-head-title">
                        <strong>${esc(t.roleDisplay)}</strong>
                        ${seqBadge}
                        ${roleBadge}
                      </div>
                      <div class="ac-task-head-meta mono">
                        ${modelTxt ? `<span>${esc(modelTxt)}</span>` : ''}
                        ${elapsedTxt ? `<span>⏱ ${esc(elapsedTxt)}</span>` : ''}
                      </div>
                    </div>
                    ${statusPillHtml}
                  </div>
                  <div class="ac-task-goal" title="${esc(t.goal)}">${esc(t.goal)}</div>
                  ${subStepRows.length ? `<div class="ac-task-steps">${subStepRows.join('')}</div>` : ''}
                  ${spawnedSubHtml}
                  ${singleRunningBar}
                  <div class="ac-task-foot">
                    <span class="mono" style="font-size:10.5px;color:var(--text-muted);">${esc(fmtClock(m.updatedAt || m.createdAt))}</span>
                    <div style="display:flex;align-items:center;gap:5px;">
                      ${t.isRun && m.id && !singleRunningBar ? `<button type="button" class="ac-btn danger sm" data-cancel-msg="${esc(m.id)}">⏹ 停止</button>` : ''}
                      ${m.id ? `<button type="button" class="ac-btn subtle sm" data-jump-msg="${esc(m.id)}">定位消息 ↗</button>` : ''}
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="ac-inspector-empty">发送指令或拉多角色协同后，这里会实时展示每个角色的任务拆分与执行进度</div>`;

      rightHtml = `${summaryCardHtml}${taskCardsHtml}`;
    } else if (rightTab === 'artifacts') {
      const artSectionHtml = `
        <div class="ac-inspector-sec-head">
          <span>📦 交付产物</span>
          <span class="ac-pill mono">${esc(String(artifacts.length))}</span>
        </div>
        ${
          artifacts.length
            ? artifacts
                .map(
                  (a) => `
              <div class="ac-card">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <span class="mono" style="font-size:12px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.title)}</span>
                  <span class="ac-pill">${esc(a.kind || '片段')}</span>
                </div>
                <pre class="ac-code" style="max-height:92px;">${esc(a.content || '')}</pre>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                  <span class="mono" style="font-size:10.5px;color:var(--text-muted);">${esc(fmtClock(a.createdAt))}</span>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    <button type="button" class="ac-btn subtle sm" data-ac-copy="${esc(a.content || '')}">复制</button>
                    ${
                      a.exportedNoteId
                        ? `<button type="button" class="ac-btn subtle sm" data-go-notes>✓ 已存随手记 ↗</button>`
                        : `<button type="button" class="ac-btn subtle sm" data-export-art="${esc(a.id)}">存随手记</button>`
                    }
                    ${
                      a.messageId || a.msgId
                        ? `<button type="button" class="ac-btn subtle sm" data-jump-msg="${esc(a.messageId || a.msgId)}">定位 ↗</button>`
                        : ''
                    }
                  </div>
                </div>
              </div>
            `
                )
                .join('')
            : `<div class="ac-inspector-empty compact">对话中生成的脚本、配置与结构化片段会自动沉淀在这里</div>`
        }
      `;

      const resultsSectionHtml = `
        <div class="ac-inspector-sec-head" style="margin-top:4px;">
          <span>📋 阶段结果汇报</span>
          <span class="ac-pill mono">${esc(String(completedResults.length))}</span>
        </div>
        ${
          completedResults.length
            ? completedResults
                .map((m) => {
                  const roleObj = rMap.get(m.roleId) || { id: m.roleId || 'chief', name: m.roleName || m.senderName || 'Agent' };
                  const isChiefInAssistant = inAssistant && (!m.roleId || m.roleId === 'chief');
                  const roleDisplay = isChiefInAssistant ? '小黑' : m.roleName || m.senderName || roleObj.name || 'Agent';
                  const egm = m.egmReview || m.reviewCard;
                  const egmVerdict = String(egm?.status || egm?.verdict || '').toLowerCase();
                  const egmPassed = ['completed', 'passed', 'approved', 'ok'].includes(egmVerdict);
                  const panelTags = Array.isArray(m.panelCards)
                    ? m.panelCards.slice(0, 2).map((pc) => {
                        const firstKpi = Array.isArray(pc?.kpis) && pc.kpis[0] ? `${pc.kpis[0].label} ${pc.kpis[0].value}` : pc?.badge || '';
                        return `<span class="ac-pill teal">📊 ${esc(pc?.title || '面板')}${firstKpi ? ` · ${esc(firstKpi)}` : ''}</span>`;
                      }).join('')
                    : '';
                  const summaryTxt = stripMdExcerpt(m.content || '', 130);
                  return `
                    <div class="ac-card ac-result-card">
                      <div class="ac-result-head">
                        ${renderRoleAvatar(roleObj, 'xs')}
                        <strong style="font-size:12px;">${esc(roleDisplay)}</strong>
                        ${egmPassed ? '<span class="ac-pill ok">✓ EGM 通过</span>' : ''}
                        <span class="mono" style="margin-left:auto;font-size:10px;color:var(--text-muted);">${esc(fmtClock(m.updatedAt || m.createdAt))}</span>
                      </div>
                      ${panelTags ? `<div class="ac-tags">${panelTags}</div>` : ''}
                      ${summaryTxt ? `<div class="ac-result-excerpt">${esc(summaryTxt)}</div>` : ''}
                      <div class="ac-task-foot">
                        <button type="button" class="ac-btn subtle sm" data-ac-copy="${esc(m.content || summaryTxt)}">复制结论</button>
                        <button type="button" class="ac-btn subtle sm" data-jump-msg="${esc(m.id)}">定位消息 ↗</button>
                      </div>
                    </div>
                  `;
                })
                .join('')
            : `<div class="ac-inspector-empty compact">角色完成任务后，核心结论与面板摘要将自动汇总在此</div>`
        }
      `;

      rightHtml = `${artSectionHtml}${resultsSectionHtml}`;
    } else {
      rightHtml = roomMembers
        .map((r) => {
          const runningCnt = activeSubagents.filter((s) => s.roleId === r.id).length;
          return `
            <div
              class="ac-card ac-member-card is-clickable"
              data-open-role-detail="${esc(r.id)}"
              role="button"
              tabindex="0"
              title="点击查看或编辑「${esc(r.name)}」详情与配置"
            >
              <div style="display:flex;align-items:center;gap:9px;">
                ${renderRoleAvatar(r, 'lg')}
                <div style="flex:1;min-width:0;">
                  <div style="font-size:13px;font-weight:700;display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                    <span>${esc(r.name)}</span>
                    ${r.isSteward ? '<span class="ac-pill indigo">群管家</span>' : ''}
                    ${r.isReviewer ? '<span class="ac-pill ok">自动审核</span>' : ''}
                    ${runningCnt > 0 ? `<span class="ac-pill blue">${runningCnt} 并发中</span>` : ''}
                  </div>
                  <div style="font-size:11px;color:var(--text-secondary);">${esc(r.roleDesc || r.desc || '')}</div>
                </div>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span class="ac-msg-model">${esc(shortModelName(r.model || r.defaultModel || 'dsh-auto'))}</span>
                <div style="display:flex;align-items:center;gap:6px;">
                  <button type="button" class="ac-btn subtle sm" data-insert-at="@${esc(r.name)}">@ 点名</button>
                  <span class="ac-member-detail-cue">详情 ›</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    const stageHeadHtml = inAssistant
      ? `
        <div class="ac-pane-head ac-stage-head is-assistant">
          <div class="ac-stage-head-left">
            ${renderRoleAvatar({ id: 'chief', name: '小黑', avatar: 'chief' }, 'lg')}
            <div style="min-width:0;">
              <div class="ac-pane-title">
                <span>✦ 主助理 · 小黑</span>
                <span class="ac-pill indigo">1v1 常驻助理</span>
              </div>
              <div class="ac-stage-sub">1v1 个人常驻助理 · 与 Work 右侧悬浮栏互通，复杂任务自动拉起 #频道 多角色协同</div>
            </div>
          </div>
          <div class="ac-stage-head-actions">
            <button
              type="button"
              class="ac-btn ${forceSpawnChannel ? 'primary' : 'subtle'} sm"
              id="acBtnSpawnChannel"
              title="让小黑针对下一条需求直接自动拉起 #频道 并组织多角色协同执行"
            >${forceSpawnChannel ? '✓ 已开启派生 #频道' : '🤝 派生多角色 #频道'}</button>
          </div>
        </div>
      `
      : `
        <div class="ac-pane-head ac-stage-head">
          <div class="ac-stage-head-left" style="min-width:0;flex:1;">
            <div style="min-width:0;flex:1;">
              <div class="ac-pane-title" style="flex-wrap:wrap;">
                ${isSpawned ? '<span class="ac-pill indigo">✦ 助理派生</span>' : ''}
                ${
                  isHeaderEditing
                    ? `
                    <div class="ac-channel-title-edit-wrap">
                      <span class="ac-channel-hash">#</span>
                      <input
                        id="acChannelTitleInput"
                        class="ac-input ac-inline-rename-input"
                        type="text"
                        maxlength="40"
                        value="${esc(editingHeaderDraftName)}"
                        aria-label="修改频道名称"
                      />
                      <span class="mono" style="font-size:10.5px;color:var(--text-muted);font-weight:500;">Enter 保存 · Esc 取消</span>
                    </div>
                  `
                    : `
                    <span class="ac-channel-title-click" id="acChannelTitleText" title="点击修改频道名称"># ${esc(room?.name || '未选择频道')}</span>
                    <button type="button" class="ac-btn subtle sm" id="acBtnRenameChannel" title="原地修改当前频道名称">✎ 改名</button>
                  `
                }
                ${room?.pinned ? '<span class="ac-pill teal">📌 已置顶</span>' : ''}
                ${room?.archived ? '<span class="ac-pill warn">已归档</span>' : ''}
                ${room?.autoEgmReview ? '<span class="ac-pill ok">EGM 自动审核</span>' : ''}
              </div>
              <div class="ac-stage-sub">${esc(room?.description || room?.topic || '多角色协作频道')}</div>
            </div>
          </div>
          <div class="ac-stage-head-actions">
            <button type="button" class="ac-btn subtle sm" id="acBtnPinChannel" title="${room?.pinned ? '取消置顶频道' : '置顶当前频道'}">${room?.pinned ? '取消置顶' : '📌 置顶'}</button>
            <button type="button" class="ac-btn subtle sm" id="acBtnArchiveChannel" title="${room?.archived ? '取消归档并恢复至活跃列表' : '归档当前频道'}">${room?.archived ? '恢复活跃' : '🗄️ 归档'}</button>
            <span class="ac-pill indigo" title="未@消息在连续回复窗口内直接静默发给该角色">默认：${esc(defaultRole?.name || '开发员')}</span>
          </div>
        </div>
      `;

    return `
      <div class="ac-workbench ac-workbench-2col ${inspectorCollapsed ? 'inspector-collapsed' : ''}">
        <!-- Main Conversation Stage (No Nested Left Room Column!) -->
        <section class="ac-pane ac-pane-chat">
          ${stageHeadHtml}

          ${subagentBarHtml}

          ${
            !inAssistant
              ? `
            <div class="ac-role-strip">
              <span style="font-size:11px;color:var(--text-muted);font-weight:600;white-space:nowrap;">频道角色：</span>
              ${roomMembers
                .map(
                  (r) => `
                <button type="button" class="ac-role-chip" data-insert-at="@${esc(r.name)}" title="${esc(r.roleDesc || r.desc || '')}">
                  ${renderRoleAvatar(r, 'xs')}
                  <span>${esc(r.name)}</span>
                </button>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          <div class="ac-stream" id="acStream">
            ${
              messages.length
                ? messages
                    .map((m, idx) => {
                      let gapHtml = '';
                      const curTs = Date.parse(m.createdAt || '');
                      const prevTs = idx > 0 ? Date.parse(messages[idx - 1]?.createdAt || '') : 0;
                      if (idx > 0 && Number.isFinite(curTs) && Number.isFinite(prevTs) && curTs - prevTs >= 3600000) {
                        gapHtml = `<div class="ac-time-gap">${esc(fmtClock(curTs))}</div>`;
                      }
                      return gapHtml + renderMessageItem(m, rMap);
                    })
                    .join('')
                : inAssistant
                  ? `<div style="margin:auto;text-align:center;padding:32px;color:var(--text-muted);max-width:440px;">
                      <div style="font-size:14.5px;font-weight:700;color:var(--text-primary);margin-bottom:6px;">✦ 你好，我是主助理 · 小黑</div>
                      <div style="font-size:12.5px;line-height:1.6;">本会话与 <strong>Work 右侧悬浮栏 (Ctrl+J)</strong> 实时互通。日常排障、随手记与状态速查直接 1v1 秒回；遇到复杂多领域任务会自动拉起专属 <code>#频道</code> 组织多角色协同并回传进度卡。</div>
                    </div>`
                  : `<div style="margin:auto;text-align:center;padding:32px;color:var(--text-muted);max-width:420px;">
                      <div style="font-size:14px;font-weight:700;color:var(--text-primary);margin-bottom:6px;">开始在 #${esc(room?.name || '频道')} 多角色协作</div>
                      <div style="font-size:12.5px;line-height:1.6;">直接发需求由群管家自动分配角色；连续回复自动直通默认角色；键入 <code>@</code> 可点名任意角色；给同一角色连派两个无关任务将自动并发新建子代理。</div>
                    </div>`
            }
          </div>

          ${
            activeSubagents.length
              ? `
            <div class="ac-activity-banner">
              <span class="ac-shimmer">✦ ${esc(activeSubagents.map((s) => `${s.roleName || s.senderName || s.roleId}#${s.subagentSeq || 1}`).join('、'))} 正在并行思考与执行…</span>
              <span class="mono" style="font-size:10.5px;color:var(--text-muted);">连续发问可在下方选择「打断重跑 / 补充上下文 / 新开子代理」</span>
            </div>
          `
              : ''
          }

          <div class="ac-composer-wrap">
            <div class="ac-mention-pop ${mentionOpen ? 'open' : ''}" id="acMentionPop">
              ${mentionCandidates
                .map(
                  (r, i) => `
                <button type="button" class="ac-mention-opt ${i === mentionIdx ? 'selected' : ''}" data-pick-mention="@${esc(r.name)}">
                  ${renderRoleAvatar(r, '')}
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:12.5px;font-weight:650;">@${esc(r.name)} <span class="mono" style="font-size:10px;color:var(--text-muted);">(${esc(r.id)})</span></div>
                    <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.roleDesc || r.desc || '')}</div>
                  </div>
                </button>
              `
                )
                .join('')}
            </div>

            <div class="ac-mention-pop ac-skill-pop ${skillMenuOpen ? 'open' : ''}" id="acSkillPop">
              ${skillCandidates
                .map(
                  (sk, i) => `
                <button type="button" class="ac-mention-opt ${i === skillMenuIdx ? 'selected' : ''}" data-pick-skill="${esc(sk.id)}">
                  <span class="ac-skill-pop-badge">✦</span>
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:12.5px;font-weight:650;display:flex;align-items:center;gap:6px;">
                      <span class="mono" style="color:var(--indigo-text);">${esc(sk.cmd)}</span>
                      <span>${esc(sk.label)}</span>
                    </div>
                    <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(sk.desc)}</div>
                  </div>
                </button>
              `
                )
                .join('')}
            </div>

            ${
              replyTarget
                ? `
              <div class="ac-quote-bar">
                <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong>↩ 引用 ${esc(replyTarget.sender)}：</strong>
                  <span>${esc(replyTarget.excerpt)}</span>
                </div>
                <button type="button" class="ac-btn subtle sm" id="acClearQuote">取消引用</button>
              </div>
            `
                : ''
            }

            <div class="ac-composer-box">
              <div class="ac-composer-labels ${renderComposerLabelsInnerHtml() ? '' : 'is-empty'}" id="acComposerLabels">${renderComposerLabelsInnerHtml()}</div>
              <textarea
                class="ac-textarea"
                id="acComposer"
                rows="2"
                placeholder="${
                  inAssistant
                    ? '向小黑提问或输入 / 调用技能；复杂任务将自动新建 #频道 多角色协同…（Enter 发送，Shift+Enter 换行）'
                    : '直接发话由群管家分配，输入 @ 点名角色或 / 调用技能…（Enter 发送，Shift+Enter 换行）'
                }"
              >${esc(composerText)}</textarea>
              <div class="ac-composer-foot">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  ${
                    inAssistant
                      ? `
                    <button
                      type="button"
                      class="ac-btn ${forceSpawnChannel ? 'primary' : 'subtle'} sm"
                      id="acBtnForceSpawnComposer"
                      title="点亮后，本条消息将强制拉起多角色新建独立 #频道 协同执行"
                    >${forceSpawnChannel ? '✓ 多角色建频道 (已开)' : '🤝 多角色建频道'}</button>
                    <button type="button" class="ac-btn ${skillMenuOpen ? 'primary' : 'subtle'} sm" id="acBtnSkill" title="插入 /技能 快捷标签">✦ 技能</button>
                  `
                      : `
                    <button type="button" class="ac-btn subtle sm" id="acBtnAt">@ 点名角色</button>
                    <button type="button" class="ac-btn ${skillMenuOpen ? 'primary' : 'subtle'} sm" id="acBtnSkill" title="插入 /技能 快捷标签">✦ 技能</button>
                    <button type="button" class="ac-btn ${teamEgmMode ? 'primary' : 'subtle'} sm" id="acBtnTeamEgm" title="以 DSH chief team + review_mode=egm 提交，触发自动审核角色">
                      ${teamEgmMode ? '✓ 团队 + EGM 审核' : '🔍 团队 + EGM 审核'}
                    </button>
                  `
                  }
                  <select class="ac-input ac-compact-select" data-native-select="true" id="acInFlightPolicy" title="连续发问且角色正在思考时的处理策略" style="width:auto;height:26px;font-size:11.5px;padding:2px 8px;border-radius:8px;">
                    <option value="auto" ${inFlightPolicy === 'auto' ? 'selected' : ''}>连续发问：智能判断</option>
                    <option value="interrupt_merge" ${inFlightPolicy === 'interrupt_merge' ? 'selected' : ''}>⏹ 打断旧思考并合并重跑</option>
                    <option value="guide" ${inFlightPolicy === 'guide' ? 'selected' : ''}>➕ 补充上下文(不打断)</option>
                    <option value="parallel" ${inFlightPolicy === 'parallel' ? 'selected' : ''}>🔀 新开并发子代理</option>
                  </select>
                </div>
                <button type="button" class="ac-btn primary" id="acBtnSend" ${sending ? 'disabled' : ''}>
                  ${sending ? '派发中…' : '发送'}
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Right: Collapsible Inspector -->
        <aside class="ac-pane ac-pane-right">
          <div class="ac-pane-head" style="padding:9px 10px;">
            <div class="ac-seg" style="width:100%;">
              <button type="button" class="ac-seg-btn ${rightTab === 'tasks' ? 'active' : ''}" data-rt="tasks" data-right-tab="tasks" style="flex:1;padding:0 5px;">任务进度 (${taskSummary.running > 0 ? `${taskSummary.running}/${taskSummary.total}` : taskSummary.total})</button>
              <button type="button" class="ac-seg-btn ${rightTab === 'artifacts' ? 'active' : ''}" data-rt="artifacts" data-right-tab="artifacts" style="flex:1;padding:0 5px;">结果与产物 (${deliverableTotal})</button>
              <button type="button" class="ac-seg-btn ${rightTab === 'members' ? 'active' : ''}" data-rt="members" data-right-tab="members" style="flex:1;padding:0 5px;">角色 (${roomMembers.length})</button>
            </div>
          </div>
          <div class="ac-right-body">${rightHtml}</div>
        </aside>
      </div>
    `;
  }

  function renderDailyTrendSvg(daily = [], mode = 'combo') {
    if (!Array.isArray(daily) || daily.length === 0) {
      return `<div style="padding:28px 12px;text-align:center;color:var(--text-muted);font-size:12px;">所选周期内暂无每日计量数据</div>`;
    }
    const maxTok = Math.max(1, ...daily.map((d) => Number(d.totalTokens || 0)));
    const W = 760;
    const H = 208;
    const padL = 52;
    const padR = 16;
    const padT = 18;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const n = daily.length;
    const step = plotW / n;
    const barW = Math.max(4, Math.min(26, step * 0.58));
    const labelEvery = n <= 10 ? 1 : n <= 35 ? 5 : 15;

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const y = padT + plotH * (1 - ratio);
      const val = Math.round(maxTok * ratio);
      return `
        <line class="ac-bar-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"></line>
        <text class="ac-bar-axis" x="${padL - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${esc(fmtTokens(val))}</text>
      `;
    });

    const totalPts = [];
    const cachePts = [];
    daily.forEach((d, i) => {
      const tot = Number(d.totalTokens || 0);
      const cacheR = Math.min(tot, Number(d.cacheReadTokens || 0));
      const cx = padL + i * step + step / 2;
      totalPts.push({ x: cx, y: padT + plotH - (tot / maxTok) * plotH });
      cachePts.push({ x: cx, y: padT + plotH - (cacheR / maxTok) * plotH });
    });

    const totalLineD = buildSmoothSplinePath(totalPts, padT, padT + plotH);
    const totalAreaD = `${totalLineD} L ${totalPts[totalPts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${totalPts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
    const cacheLineD = buildSmoothSplinePath(cachePts, padT, padT + plotH);
    const cacheAreaD = `${cacheLineD} L ${cachePts[cachePts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${cachePts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    const cols = daily.map((d, i) => {
      const tot = Number(d.totalTokens || 0);
      const cacheR = Math.min(tot, Number(d.cacheReadTokens || 0));
      const totH = Math.max(tot > 0 ? 4 : 0, (tot / maxTok) * plotH);
      const cx = totalPts[i].x;
      const x = cx - barW / 2;
      const yTot = padT + plotH - totH;
      const rx = Math.min(7, barW / 2);
      const showLabel = i === 0 || i === n - 1 || i % labelEvery === 0;
      const shortDate = String(d.date || '').slice(5);
      const delayMs = Math.min(600, i * 25);
      const hitX = padL + i * step;
      return `
        <g class="ac-day-group" data-day-idx="${i}">
          <rect x="${hitX.toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${plotH}" fill="transparent"></rect>
          ${
            mode === 'combo'
              ? `<rect class="ac-bar-rect" style="--bar-delay:${delayMs}ms;" x="${x.toFixed(1)}" y="${yTot.toFixed(1)}" width="${barW.toFixed(1)}" height="${totH.toFixed(1)}" rx="${rx.toFixed(1)}" fill="url(#acBarGrad)"></rect>`
              : `<circle class="ac-spline-dot" cx="${totalPts[i].x.toFixed(1)}" cy="${totalPts[i].y.toFixed(1)}" r="${n <= 14 ? 3.5 : 2.3}" fill="#007AFF" stroke="var(--ios-surface)" stroke-width="1.4"></circle>`
          }
          ${
            cacheR > 0 || n <= 14
              ? `<circle class="ac-spline-dot" cx="${cachePts[i].x.toFixed(1)}" cy="${cachePts[i].y.toFixed(1)}" r="${n <= 14 ? 3.6 : 2.2}" fill="#0EA5E9" stroke="var(--ios-surface)" stroke-width="1.4"></circle>`
              : ''
          }
          ${showLabel ? `<text class="ac-bar-axis" x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(shortDate)}</text>` : ''}
        </g>
      `;
    });

    return `
      <div class="ac-chart-stage" id="acTrendStage">
        <div class="ac-chart-wrap">
          <svg class="ac-bar-svg" id="acTrendSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="每日 Token 与缓存命中趋势">
            <defs>
              <linearGradient id="acBarGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#007AFF" stop-opacity="0.88"/>
                <stop offset="65%" stop-color="#5856D6" stop-opacity="0.46"/>
                <stop offset="100%" stop-color="#5856D6" stop-opacity="0.16"/>
              </linearGradient>
              <linearGradient id="acTotalAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#007AFF" stop-opacity="0.34"/>
                <stop offset="100%" stop-color="#5856D6" stop-opacity="0.02"/>
              </linearGradient>
              <linearGradient id="acCacheAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#2DD4BF" stop-opacity="0.30"/>
                <stop offset="100%" stop-color="#0EA5E9" stop-opacity="0.02"/>
              </linearGradient>
              <linearGradient id="acCacheLineGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#0EA5E9"/>
                <stop offset="100%" stop-color="#2DD4BF"/>
              </linearGradient>
            </defs>
            ${gridLines.join('')}
            ${
              mode === 'area'
                ? `<path d="${totalAreaD}" fill="url(#acTotalAreaGrad)"/><path class="ac-spline-path" d="${totalLineD}" stroke="#007AFF" stroke-width="2.4"/>`
                : ''
            }
            <path d="${cacheAreaD}" fill="url(#acCacheAreaGrad)"/>
            <path class="ac-spline-path" d="${cacheLineD}" stroke="url(#acCacheLineGrad)" stroke-width="2.2"/>
            ${cols.join('')}
          </svg>
        </div>
        <div class="ac-chart-tooltip" id="acTrendTooltip" aria-hidden="true"></div>
      </div>
    `;
  }

  function renderFamilyQuotaCards(providerQuotas = []) {
    const families = Array.isArray(providerQuotas) && providerQuotas.length
      ? providerQuotas
      : [
          { family: 'gemini', name: 'Google Gemini / Antigravity', channel: 'ACP 通道', healthStatus: 'healthy', healthLabel: '运行正常' },
          { family: 'codex', name: 'OpenAI Codex / GPT', channel: 'LiteLLM 网关', healthStatus: 'disabled', healthLabel: '已停用' },
          { family: 'deepseek', name: 'DeepSeek', channel: 'LiteLLM 网关', healthStatus: 'healthy', healthLabel: '运行正常' },
        ];

    return `
      <div class="ac-family-grid">
        ${families
          .map((fam) => {
            const healthCls =
              fam.healthStatus === 'degraded'
                ? 'degraded'
                : fam.healthStatus === 'drift'
                  ? 'drift'
                  : fam.healthStatus === 'disabled'
                    ? 'disabled'
                    : '';
            const healthBadgeCls =
              fam.healthStatus === 'healthy'
                ? 'ok'
                : fam.healthStatus === 'degraded'
                  ? 'danger'
                  : fam.healthStatus === 'drift'
                    ? 'warn'
                    : '';

            let bodyHtml = '';
            if (fam.family === 'gemini') {
              const oq = fam.officialQuota || {};
              const h5 = oq.fiveHour;
              const wk = oq.weekly;
              const cdSec = Number(oq.cooldownRemainingSec || 0);
              if (oq.status === 'ready' && (h5 || wk)) {
                bodyHtml = `
                  <div class="ac-dual-rings">
                    ${h5 ? renderGeminiRingTile('5 小时剩余', h5, 'acGemRing5h') : ''}
                    ${wk ? renderGeminiRingTile('周额度剩余', wk, 'acGemRingWk') : ''}
                  </div>
                `;
              } else {
                bodyHtml = `
                  <div style="font-size:11.5px;color:var(--text-secondary);padding:8px 10px;border-radius:12px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
                    ${esc(oq.reason || '点击下方按钮调用官方只读 agy /usage 查询 5h 与周剩余额度')}
                  </div>
                `;
              }
              bodyHtml += `
                <div class="ac-family-stats">
                  <div><div class="ac-family-stat-k">可用模型</div><div class="ac-family-stat-v">${fam.availableModels || 0}/${fam.totalModels || 0}</div></div>
                  <div><div class="ac-family-stat-k">期间 Token</div><div class="ac-family-stat-v">${esc(fmtTokens(fam.totalTokens || 0))}</div></div>
                  <div><div class="ac-family-stat-k">请求 / 缓存</div><div class="ac-family-stat-v">${fam.requests || 0} · ${esc(fmtHitRate(fam.cacheHitRate))}</div></div>
                </div>
                <div class="ac-family-foot">
                  <div class="ac-tags">
                    ${oq.planTier ? `<span class="ac-pill indigo">${esc(oq.planTier)}</span>` : ''}
                    <span class="ac-pill blue">ACP 通道</span>
                  </div>
                  <button type="button" class="ac-btn subtle sm" id="acBtnRefreshGeminiQuota" ${geminiRefreshing ? 'disabled' : ''}>
                    <span class="${geminiRefreshing ? 'ac-spin' : ''}">↻</span>
                    <span>${geminiRefreshing ? '查询中…' : cdSec > 0 ? `冷却 ${cdSec}s` : '刷新官方额度'}</span>
                  </button>
                </div>
              `;
            } else if (fam.family === 'codex') {
              const failPct = fam.requests > 0 ? Math.round(((fam.failedRequests || 0) / fam.requests) * 100) : 0;
              bodyHtml = `
                <div class="ac-family-stats">
                  <div><div class="ac-family-stat-k">可用模型</div><div class="ac-family-stat-v">${fam.availableModels || 0}/${fam.totalModels || 0}</div></div>
                  <div><div class="ac-family-stat-k">期间 Token</div><div class="ac-family-stat-v">${esc(fmtTokens(fam.totalTokens || 0))}</div></div>
                  <div><div class="ac-family-stat-k">缓存命中率</div><div class="ac-family-stat-v">${esc(fmtHitRate(fam.cacheHitRate))}</div></div>
                </div>
                ${
                  fam.healthStatus === 'disabled' || fam.healthStatus === 'degraded' || (fam.unsyncedModels || []).length > 0
                    ? `
                  <div style="font-size:11.5px;color:var(--danger-text);padding:6px 9px;border-radius:10px;background:var(--danger-dim);border:1px solid var(--danger-border);">
                    ${
                      fam.healthStatus === 'disabled'
                        ? '⚠ 所有 Codex/GPT 模型在目录中已不可用或订阅到期'
                        : fam.healthStatus === 'degraded'
                          ? `⚠ 近期失败率 ${failPct}%${fam.quotaLimitedCount ? ` · ${fam.quotaLimitedCount} 个额度受限任务` : ''}，疑似订阅失效`
                          : `⚠ 网关 /v1/models 未同步：${esc((fam.unsyncedModels || []).join(', '))}`
                    }
                  </div>
                `
                    : ''
                }
                <div class="ac-family-foot">
                  <div class="ac-tags">
                    <span class="ac-pill">请求 ${fam.requests || 0}</span>
                    ${fam.failedRequests > 0 ? `<span class="ac-pill danger">失败 ${fam.failedRequests}</span>` : ''}
                    ${fam.quotaLimitedCount > 0 ? `<span class="ac-pill warn">受限 ${fam.quotaLimitedCount}</span>` : ''}
                  </div>
                  <span style="font-size:11px;color:var(--text-muted);">${(fam.boundRoleIds || []).length ? `${fam.boundRoleIds.length} 个角色绑定` : '无角色绑定'}</span>
                </div>
              `;
            } else {
              const bal = fam.balance || {};
              const balText =
                bal.status === 'ready' && Array.isArray(bal.balanceInfos) && bal.balanceInfos.length
                  ? bal.balanceInfos.map((b) => `${b.currency} ${b.totalBalance}`).join(' / ')
                  : '';
              bodyHtml = `
                <div class="ac-family-stats">
                  <div><div class="ac-family-stat-k">可用模型</div><div class="ac-family-stat-v">${fam.availableModels || 0}/${fam.totalModels || 0}</div></div>
                  <div><div class="ac-family-stat-k">期间 Token</div><div class="ac-family-stat-v">${esc(fmtTokens(fam.totalTokens || 0))}</div></div>
                  <div><div class="ac-family-stat-k">缓存命中率</div><div class="ac-family-stat-v">${esc(fmtHitRate(fam.cacheHitRate))}</div></div>
                </div>
                ${
                  (fam.unsyncedModels || []).length > 0
                    ? `<div style="font-size:11.5px;color:var(--warn-text);padding:6px 9px;border-radius:10px;background:var(--warn-dim);border:1px solid var(--warn-border);">⚠ 网关未同步模型：${esc((fam.unsyncedModels || []).join(', '))}</div>`
                    : ''
                }
                <div class="ac-family-foot">
                  <div class="ac-tags">
                    <span class="ac-pill">请求 ${fam.requests || 0}</span>
                    ${
                      balText
                        ? `<span class="ac-pill ok mono">余额 ${esc(balText)}</span>`
                        : `<span class="ac-pill teal">网关计量模式</span>`
                    }
                  </div>
                  <span style="font-size:11px;color:var(--text-muted);">${(fam.boundRoleIds || []).length ? `${fam.boundRoleIds.length} 个角色绑定` : '可随时按需分配'}</span>
                </div>
              `;
            }

            return `
              <div class="ac-family-card ${healthCls}">
                <div class="ac-family-head">
                  <div class="ac-family-title">
                    <span class="ac-fam-svg-badge ${esc(fam.family)}">${renderFamilyBrandSvg(fam.family)}</span>
                    <span>${esc(fam.name)}</span>
                  </div>
                  <span class="ac-pill ${healthBadgeCls}">${esc(fam.healthLabel || fam.status || '')}</span>
                </div>
                ${bodyHtml}
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderGatewayModelsCard(data) {
    const gwInfo = data.gatewayModels || {};
    const gwList = Array.isArray(gwInfo.models) ? gwInfo.models : [];
    const hasKey = Boolean(data.hasModelGatewayKey ?? config?.hasModelGatewayKey);
    const gwUrl = data.gatewayUrl || config?.modelGatewayUrl || 'https://192.168.31.12:4400';

    let statusPill = `<span class="ac-pill warn">🔑 待配置网关管理密钥</span>`;
    if (hasKey && gwInfo.synced) {
      statusPill = `<span class="ac-pill ok">🟢 实时双向同步 · ${gwList.length} 个模型</span>`;
    } else if (hasKey && !gwInfo.synced) {
      statusPill = `<span class="ac-pill danger" title="${esc(gwInfo.error || '同步异常')}">⚠️ 网关同步异常</span>`;
    }

    const formHtml = gwFormMode
      ? `
        <form class="ac-gw-form-panel" id="acGwModelForm">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13px;">${gwFormMode === 'edit' ? `✏️ 编辑网关模型（ID: ${esc(gwFormEditingId.slice(0, 12))}）` : '＋ 新增模型至 LiteLLM 网关'}</strong>
            <button type="button" class="ac-btn subtle sm" id="acBtnGwFormCancel">收起</button>
          </div>
          ${
            gwFormMode === 'add'
              ? `
            <div class="ac-gw-tpl-row">
              <span style="font-size:11px;color:var(--text-muted);font-weight:600;">快捷模板：</span>
              ${GW_MODEL_TEMPLATES.map(
                (t) => `<button type="button" class="ac-gw-tpl-btn" data-gw-tpl="${esc(t.id)}">${esc(t.label)}</button>`
              ).join('')}
            </div>
          `
              : ''
          }
          <div class="ac-form-grid">
            <div>
              <label class="ac-field-label" for="acGwModelName">模型别名 (model_name) *</label>
              <input class="ac-input mono" id="acGwModelName" required maxlength="128" value="${esc(gwFormDraft.modelName)}" placeholder="例如：deepseek-chat" />
            </div>
            <div>
              <label class="ac-field-label" for="acGwProviderModel">上游模型标识 (litellm_params.model) *</label>
              <input class="ac-input mono" id="acGwProviderModel" required maxlength="200" value="${esc(gwFormDraft.providerModel)}" placeholder="例如：deepseek/deepseek-chat" />
            </div>
            <div>
              <label class="ac-field-label" for="acGwApiBase">上游 API Base（可选）</label>
              <input class="ac-input mono" id="acGwApiBase" value="${esc(gwFormDraft.apiBase)}" placeholder="https://api.deepseek.com/v1" />
            </div>
            <div>
              <label class="ac-field-label" for="acGwApiKey">上游 API Key（支持 os.environ/KEY）</label>
              <input class="ac-input mono" id="acGwApiKey" type="password" autocomplete="off" value="${esc(gwFormDraft.apiKey)}" placeholder="${gwFormMode === 'edit' ? '留空则保留网关原有密钥' : '明文 Key 或 os.environ/DEEPSEEK_API_KEY'}" />
            </div>
          </div>
          <div>
            <button type="button" class="ac-btn subtle sm" id="acBtnGwAdvToggle">${gwFormAdvancedOpen ? '▾ 收起高级参数' : '▸ 展开高级参数（Provider / RPM / TPM / 超时）'}</button>
          </div>
          ${
            gwFormAdvancedOpen
              ? `
            <div class="ac-gw-adv-box">
              <div class="ac-form-grid">
                <div>
                  <label class="ac-field-label" for="acGwCustomProvider">custom_llm_provider</label>
                  <input class="ac-input mono" id="acGwCustomProvider" value="${esc(gwFormDraft.customLlmProvider)}" placeholder="openai / deepseek / gemini" />
                </div>
                <div>
                  <label class="ac-field-label" for="acGwRpm">RPM 限流</label>
                  <input class="ac-input mono" id="acGwRpm" type="number" min="1" value="${esc(String(gwFormDraft.rpm ?? ''))}" placeholder="例如：60" />
                </div>
                <div>
                  <label class="ac-field-label" for="acGwTpm">TPM 限流</label>
                  <input class="ac-input mono" id="acGwTpm" type="number" min="1" value="${esc(String(gwFormDraft.tpm ?? ''))}" placeholder="例如：100000" />
                </div>
                <div>
                  <label class="ac-field-label" for="acGwTimeout">超时时间（秒）</label>
                  <input class="ac-input mono" id="acGwTimeout" type="number" min="1" max="3600" value="${esc(String(gwFormDraft.timeout ?? ''))}" placeholder="120" />
                </div>
                <div>
                  <label class="ac-field-label" for="acGwBaseModel">base_model（可选）</label>
                  <input class="ac-input mono" id="acGwBaseModel" value="${esc(gwFormDraft.baseModel)}" placeholder="用于计费映射的基础模型名" />
                </div>
              </div>
            </div>
          `
              : ''
          }
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="ac-btn subtle sm" id="acBtnGwFormCancel2">取消</button>
            <button type="submit" class="ac-btn primary sm" ${gwFormBusy ? 'disabled' : ''}>${gwFormBusy ? '同步写入中…' : gwFormMode === 'edit' ? '保存并同步至网关' : '新增并同步至网关'}</button>
          </div>
        </form>
      `
      : '';

    return `
      <div class="ac-usage-card">
        <div class="ac-usage-card-head">
          <div class="ac-usage-card-title">
            <span>⚙️ 网关模型管理（与 LiteLLM 双向同步）</span>
            ${statusPill}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button type="button" class="ac-btn subtle sm" id="acBtnSyncGwModels" ${gwSyncing ? 'disabled' : ''}>
              <span class="${gwSyncing ? 'ac-spin' : ''}">↻</span>
              <span>${gwSyncing ? '同步中…' : '从网关同步'}</span>
            </button>
            <button type="button" class="ac-btn primary sm" id="acBtnToggleAddGwModel">${gwFormMode === 'add' ? '收起表单' : '＋ 新增模型'}</button>
          </div>
        </div>

        ${
          !hasKey
            ? `
          <div class="ac-gw-key-bar">
            <div>
              <label class="ac-field-label" for="acInlineGwUrl">模型网关地址</label>
              <input class="ac-input mono" id="acInlineGwUrl" value="${esc(gwUrl)}" placeholder="https://192.168.31.12:4400" />
            </div>
            <div>
              <label class="ac-field-label" for="acInlineGwKey">LiteLLM Master Key（仅存于后端 SQLite，不回传明文）</label>
              <input class="ac-input mono" id="acInlineGwKey" type="password" autocomplete="off" placeholder="输入 sk-... 管理密钥以开启双向同步" />
            </div>
            <button type="button" class="ac-btn primary" id="acBtnInlineSaveGwKey" ${gwSyncing ? 'disabled' : ''}>${gwSyncing ? '连接中…' : '保存并同步'}</button>
          </div>
        `
            : ''
        }

        ${
          hasKey && !gwInfo.synced && gwInfo.error
            ? `<div style="font-size:12px;color:var(--danger-text);padding:8px 11px;border-radius:11px;background:var(--danger-dim);border:1px solid var(--danger-border);">⚠ ${esc(gwInfo.error)}</div>`
            : ''
        }

        ${formHtml}

        ${
          hasKey && gwInfo.synced
            ? `
          <div class="ac-table-wrap">
            <table class="ac-model-table">
              <thead>
                <tr>
                  <th>模型别名与上游参数</th>
                  <th>来源与状态</th>
                  <th>聊天室联动</th>
                  <th>网关双向管理</th>
                </tr>
              </thead>
              <tbody>
                ${
                  gwList.length
                    ? gwList
                        .map((gm) => {
                          const isDefault = config?.defaultAcpModel === gm.modelName;
                          const isDeleting = gwConfirmDeleteId === gm.id;
                          return `
                            <tr>
                              <td>
                                <div style="display:flex;flex-direction:column;gap:3px;">
                                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span class="mono" style="font-weight:700;">${esc(gm.modelName)}</span>
                                    ${isDefault ? '<span class="ac-pill blue">当前默认</span>' : ''}
                                    ${gm.rpm ? `<span class="ac-pill mono">RPM ${gm.rpm}</span>` : ''}
                                    ${gm.tpm ? `<span class="ac-pill mono">TPM ${esc(fmtTokens(gm.tpm))}</span>` : ''}
                                  </div>
                                  <div class="mono" style="font-size:11px;color:var(--text-secondary);">
                                    ${esc(gm.providerModel || '—')}${gm.apiBase ? ` · <span title="${esc(gm.apiBase)}">${esc(gm.apiBase.slice(0, 44))}${gm.apiBase.length > 44 ? '…' : ''}</span>` : ''}
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div class="ac-tags">
                                  ${gm.dbModel ? '<span class="ac-pill indigo">数据库动态</span>' : '<span class="ac-pill">YAML 静态</span>'}
                                  ${gm.blocked ? '<span class="ac-pill danger">已停用</span>' : '<span class="ac-pill ok">运行中</span>'}
                                </div>
                              </td>
                              <td>
                                ${
                                  !gm.blocked
                                    ? `
                                  <div class="ac-model-actions">
                                    <button type="button" class="ac-btn ${isDefault ? 'subtle' : 'primary'} sm" data-set-default-model="${esc(gm.modelName)}" ${isDefault ? 'disabled' : ''}>${isDefault ? '✓ 已默认' : '设为默认'}</button>
                                    <select class="ac-input ac-role-bind-select ac-compact-select" data-native-select="true" data-bind-role-model="${esc(gm.modelName)}" aria-label="分配给角色">
                                      <option value="">分配角色…</option>
                                      ${roles
                                        .map(
                                          (r) => `<option value="${esc(r.id)}">${esc(r.name)}${r.defaultModel === gm.modelName ? ' (已绑定)' : ''}</option>`
                                        )
                                        .join('')}
                                    </select>
                                  </div>
                                `
                                    : `<span style="font-size:11px;color:var(--text-muted);">已停用</span>`
                                }
                              </td>
                              <td>
                                ${
                                  gm.dbModel
                                    ? `
                                  <div class="ac-model-actions">
                                    <button type="button" class="ac-btn ${gm.blocked ? 'ok' : 'warn'} sm" data-gw-block="${esc(gm.id)}" data-gw-next-blocked="${gm.blocked ? '0' : '1'}">${gm.blocked ? '启用' : '停用'}</button>
                                    <button type="button" class="ac-btn subtle sm" data-gw-edit="${esc(gm.id)}">编辑</button>
                                    ${
                                      isDeleting
                                        ? `
                                      <span class="ac-gw-del-confirm">
                                        <button type="button" class="ac-btn danger sm" data-gw-delete-confirm="${esc(gm.id)}">确认删除</button>
                                        <button type="button" class="ac-btn subtle sm" data-gw-delete-cancel="1">取消</button>
                                      </span>
                                    `
                                        : `<button type="button" class="ac-btn danger sm" data-gw-delete-ask="${esc(gm.id)}">删除</button>`
                                    }
                                  </div>
                                `
                                    : `
                                  <div class="ac-model-actions">
                                    <span class="ac-pill">YAML 静态（只读）</span>
                                    <button type="button" class="ac-btn subtle sm" data-gw-clone="${esc(gm.id)}">克隆新增</button>
                                  </div>
                                `
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join('')
                    : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:18px;">网关中暂无已配置模型，点击右上角「＋ 新增模型」开始添加</td></tr>`
                }
              </tbody>
            </table>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  function renderRoleDonutCard(localByRole = [], localTotals = {}, days = 7) {
    if (!localByRole.length) {
      return `
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>🤖 按 DSH 角色消耗分布</span>
              <span class="ac-pill">近 ${days} 天本室</span>
            </div>
          </div>
          <div style="padding:26px 12px;text-align:center;color:var(--text-muted);font-size:12px;">最近 ${days} 天聊天室暂无角色调用记录</div>
        </div>
      `;
    }

    const rawTotalTok = localByRole.reduce((acc, r) => acc + Number(r.totalTokens || 0), 0);
    const denomTok = Math.max(1, rawTotalTok);
    const maxRoleTok = Math.max(1, ...localByRole.map((r) => Number(r.totalTokens || 0)));
    const radius = 54;
    const circumference = 2 * Math.PI * radius;
    let accumOffset = 0;

    const segments = localByRole.map((r, idx) => {
      const tok = Number(r.totalTokens || 0);
      const frac = rawTotalTok > 0 ? tok / denomTok : 0;
      const pct = Math.round(frac * 1000) / 10;
      const len = tok > 0 ? Math.max(2, frac * circumference - 2) : 0;
      const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
      const segHtml =
        tok > 0
          ? `<circle class="ac-donut-seg" data-role-idx="${idx}" cx="74" cy="74" r="${radius}" stroke="${color}" stroke-width="18" stroke-dasharray="${len.toFixed(1)} ${(circumference - len).toFixed(1)}" stroke-dashoffset="${(-accumOffset).toFixed(1)}"/>`
          : '';
      accumOffset += frac * circumference;
      return { r, idx, pct, color, segHtml };
    });

    return `
      <div class="ac-usage-card" id="acRoleDonutCard">
        <div class="ac-usage-card-head">
          <div class="ac-usage-card-title">
            <span>🤖 按 DSH 角色消耗分布</span>
            <span class="ac-pill">近 ${days} 天本室</span>
          </div>
          <span class="mono" style="font-size:11px;color:var(--text-muted);">平均耗时 ${esc(fmtElapsed(localTotals.avgElapsedMs) || '—')}</span>
        </div>
        <div class="ac-donut-layout">
          <div class="ac-donut-box">
            <svg class="ac-donut-svg" id="acRoleDonutSvg" viewBox="0 0 148 148" role="img" aria-label="按角色消耗占比圆环">
              <circle cx="74" cy="74" r="${radius}" fill="none" stroke="var(--ios-seg-track)" stroke-width="18"/>
              ${segments.map((s) => s.segHtml).join('')}
            </svg>
            <div class="ac-donut-center" data-default-val="${esc(fmtTokens(rawTotalTok))}" data-default-name="本室合计" data-default-sub="${localTotals.messages || 0} 次调用">
              <span class="ac-donut-center-val" id="acDonutCenterVal">${esc(fmtTokens(rawTotalTok))}</span>
              <span class="ac-donut-center-name" id="acDonutCenterName">本室合计</span>
              <span class="ac-donut-center-sub" id="acDonutCenterSub">${localTotals.messages || 0} 次调用</span>
            </div>
          </div>
          <div class="ac-role-usage-list">
            ${segments
              .map(({ r, idx, pct, color }) => {
                const roleTok = Number(r.totalTokens || 0);
                const share = roleTok > 0 ? Math.max(4, Math.round((roleTok / maxRoleTok) * 100)) : 0;
                return `
                  <div class="ac-role-usage-row" data-role-idx="${idx}" data-role-name="${esc(r.roleName)}" data-role-pct="${pct}%" data-role-tok="${esc(fmtTokens(r.totalTokens))}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                        <span class="ac-matrix-dot" style="background:${color};"></span>
                        ${renderRoleAvatar(roles.find((x) => x.id === r.roleId) || { id: r.roleId, name: r.roleName }, 'xs')}
                        <strong style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.roleName)}</strong>
                        <span class="ac-msg-model">${esc(shortModelName(r.defaultModel || 'gemini-4-neon'))}</span>
                      </div>
                      <div class="mono ac-tnum" style="font-size:11px;color:var(--text-secondary);white-space:nowrap;">
                        ${pct}% · ~${esc(fmtTokens(r.totalTokens))}
                        ${r.failed > 0 ? `<span class="ac-pill danger">${r.failed} 失败</span>` : ''}
                      </div>
                    </div>
                    <div class="ac-bar-track"><div class="ac-bar-fill" style="width:${share}%;background:${color};"></div></div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderUsageView() {
    if (usageLoading && !usageData) {
      return `<div class="ac-pane" style="padding:36px;text-align:center;color:var(--text-muted);">正在汇总 12 号主机模型网关计量、三大家族额度与本地聊天室统计…</div>`;
    }
    if (usageError && !usageData) {
      return `
        <div class="ac-pane" style="padding:36px;text-align:center;gap:12px;align-items:center;">
          <div style="font-size:14px;font-weight:700;color:var(--danger-text);">${esc(usageError)}</div>
          <button type="button" class="ac-btn primary" id="acBtnUsageRefresh">重试加载</button>
        </div>
      `;
    }

    const data = usageData || {};
    const gw = data.gatewayUsage || {};
    const totals = gw.totals || {};
    const localTotals = data.localUsage?.totals || {};
    const localByModel = Array.isArray(data.localUsage?.byModel) ? data.localUsage.byModel : [];
    const localByRole = Array.isArray(data.localUsage?.byRole) ? data.localUsage.byRole : [];
    const quotaTasks = Array.isArray(data.quotaLimitedTasks) ? data.quotaLimitedTasks : [];
    const catalog = Array.isArray(data.catalog) ? data.catalog : models;

    const gwUrl = data.gatewayUrl || config?.modelGatewayUrl || 'https://192.168.31.12:4400';
    const safeGwUrl = safeUrl(gwUrl);
    const sourceMode = data.sourceMode || 'demo';
    const sourceLabel =
      sourceMode === 'live'
        ? 'LiteLLM 实时计量'
        : sourceMode === 'unavailable'
          ? '网关计量暂不可用 · 本地统计'
          : '演示 / 本地统计';

    let gwPillCls = sourceMode === 'live' ? 'ok' : sourceMode === 'unavailable' ? 'danger' : 'warn';
    let gwProbeMeta = '';
    if (gatewayProbe) {
      gwPillCls = gatewayProbe.ok ? 'ok' : gatewayProbe.reachable ? 'warn' : 'danger';
      gwProbeMeta = gatewayProbe.ok
        ? ` · ${gatewayProbe.latencyMs}ms${gatewayProbe.modelCount ? ` (${gatewayProbe.modelCount} 模型)` : ''}`
        : ` · ${gatewayProbe.error || '不可达'}`;
    }

    // KPI 1: Total tokens & input/output ratio
    const totTokens = Number(totals.totalTokens || 0);
    const inTokens = Number(totals.inputTokens || 0);
    const outTokens = Number(totals.outputTokens || 0);
    const ioSum = Math.max(1, inTokens + outTokens);
    const inPct = Math.round((inTokens / ioSum) * 100);
    const outPct = 100 - inPct;

    // KPI 2: Requests & animated gradient success rate ring
    const reqTotal = Number(totals.requests || 0);
    const reqOk = Number(totals.successfulRequests || 0);
    const reqFail = Number(totals.failedRequests || 0);
    const okRate = reqTotal > 0 ? Math.round((reqOk / reqTotal) * 1000) / 10 : null;
    const kpiRingR = 20;
    const kpiRingC = 2 * Math.PI * kpiRingR;
    const safeOkRate = okRate === null ? 0 : Math.min(100, Math.max(0, okRate));
    const kpiRingOff = kpiRingC * (1 - safeOkRate / 100);
    const [reqC1, reqC2] =
      okRate === null
        ? ['#64748B', '#94A3B8']
        : okRate < 85
          ? ['#F43F5E', '#EF4444']
          : okRate < 97
            ? ['#F59E0B', '#FB923C']
            : ['#34C759', '#0EA5E9'];

    // KPI 3: Cache hit rate arc gauge
    const cachePct = hitRatePct(totals.cacheHitRate);

    // KPI 4: Catalog & 3-family breathing dot matrix
    const availCatalogCount = catalog.filter((m) => m.available !== false).length;
    const acpCatalogCount = catalog.filter((m) => m.isAcp || classifyClientModelFamily(m) === 'gemini').length;
    const gemAvail = catalog.filter((m) => classifyClientModelFamily(m) === 'gemini' && m.available !== false).length;
    const dsAvail = catalog.filter((m) => classifyClientModelFamily(m) === 'deepseek' && m.available !== false).length;
    const cdxAvail = catalog.filter((m) => classifyClientModelFamily(m) === 'codex' && m.available !== false).length;

    // Merge catalog + gatewayUsage.models + localUsage.byModel for unified model table
    const mergedMap = new Map();
    for (const c of catalog) {
      mergedMap.set(c.id, {
        id: c.id,
        provider: c.provider || '',
        isAcp: Boolean(c.isAcp || classifyClientModelFamily(c) === 'gemini'),
        family: c.family || classifyClientModelFamily(c),
        available: c.available !== false,
        reason: c.reason || '',
        aliasOf: c.aliasOf || '',
        gatewaySynced: c.gatewaySynced ?? null,
        requests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        cacheHitRate: null,
        localMessages: 0,
        localTokens: 0,
      });
    }
    for (const gm of Array.isArray(gw.models) ? gw.models : []) {
      const existing = mergedMap.get(gm.model) || {
        id: gm.model,
        provider: '',
        isAcp: classifyClientModelFamily(gm.model) === 'gemini',
        family: classifyClientModelFamily(gm.model),
        available: false,
        reason: '已不在当前活跃模型目录',
        aliasOf: '',
        gatewaySynced: null,
        localMessages: 0,
        localTokens: 0,
      };
      mergedMap.set(gm.model, {
        ...existing,
        requests: Number(gm.requests || 0),
        successfulRequests: Number(gm.successfulRequests || 0),
        failedRequests: Number(gm.failedRequests || 0),
        inputTokens: Number(gm.inputTokens || 0),
        outputTokens: Number(gm.outputTokens || 0),
        totalTokens: Number(gm.totalTokens || 0),
        cacheReadTokens: Number(gm.cacheReadTokens || 0),
        cacheHitRate: gm.cacheHitRate ?? null,
      });
    }
    for (const lm of localByModel) {
      if (lm.model === 'dsh-auto') continue;
      const existing = mergedMap.get(lm.model) || {
        id: lm.model,
        provider: '',
        isAcp: classifyClientModelFamily(lm.model) === 'gemini',
        family: classifyClientModelFamily(lm.model),
        available: false,
        reason: '已不在当前活跃模型目录',
        aliasOf: '',
        gatewaySynced: null,
        requests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        cacheHitRate: null,
      };
      mergedMap.set(lm.model, {
        ...existing,
        localMessages: Number(lm.messages || 0),
        localTokens: Number(lm.totalTokens || 0),
      });
    }

    const allModelRows = Array.from(mergedMap.values()).filter((m) =>
      usageFamilyFilter === 'all' ? true : m.family === usageFamilyFilter
    );
    const acpRows = allModelRows
      .filter((m) => m.isAcp)
      .sort((a, b) => Number(b.available) - Number(a.available) || b.totalTokens - a.totalTokens);
    const gwRows = allModelRows
      .filter((m) => !m.isAcp)
      .sort((a, b) => Number(b.available) - Number(a.available) || b.totalTokens - a.totalTokens);

    const renderModelRow = (m) => {
      const isDefault = config?.defaultAcpModel === m.id;
      const boundRoles = roles.filter((r) => r.defaultModel === m.id);
      const mOkRate = m.requests > 0 ? Math.round((m.successfulRequests / m.requests) * 100) : null;
      const mHitPct = hitRatePct(m.cacheHitRate);
      return `
        <tr>
          <td>
            <div style="display:flex;flex-direction:column;gap:4px;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="mono" style="font-weight:700;">${esc(m.id)}</span>
                <span class="ac-pill ${m.isAcp ? 'indigo' : 'teal'}">${m.isAcp ? 'ACP · Gemini' : 'LiteLLM 网关'}</span>
                ${isDefault ? '<span class="ac-pill blue">当前默认</span>' : ''}
                ${m.aliasOf ? `<span class="ac-pill mono">别名 → ${esc(m.aliasOf)}</span>` : ''}
                ${m.gatewaySynced === false ? '<span class="ac-pill danger" title="已比对模型网关 /v1/models，未在网关列表中找到该模型">网关未同步/已下线</span>' : ''}
              </div>
              ${
                boundRoles.length
                  ? `<div class="ac-tags">${boundRoles.map((r) => `<span class="ac-pill">${esc(r.name)}</span>`).join('')}</div>`
                  : ''
              }
            </div>
          </td>
          <td>
            ${
              m.available
                ? `<span class="ac-pill ok">可用</span>`
                : `<span class="ac-pill danger" title="${esc(m.reason || '不可用')}">不可用${m.reason ? ` · ${esc(m.reason.slice(0, 16))}` : ''}</span>`
            }
          </td>
          <td class="mono ac-tnum">
            <div>${fmtCompactInt(m.requests)} 次</div>
            ${
              mOkRate !== null
                ? `<span class="ac-pill ${mOkRate < 80 ? 'danger' : mOkRate < 98 ? 'warn' : 'ok'}">${mOkRate}% 成功</span>`
                : `<span style="font-size:10.5px;color:var(--text-muted);">—</span>`
            }
          </td>
          <td class="mono ac-tnum">
            <div style="font-weight:700;">${esc(fmtTokens(m.totalTokens))}</div>
            <div style="font-size:10.5px;color:var(--text-muted);">入 ${esc(fmtTokens(m.inputTokens))} / 出 ${esc(fmtTokens(m.outputTokens))}</div>
            ${m.localMessages > 0 ? `<div style="font-size:10px;color:var(--accent-text);">本室 ${m.localMessages} 条 (~${esc(fmtTokens(m.localTokens))})</div>` : ''}
          </td>
          <td>
            <div class="ac-micro-bar-wrap">
              <div class="ac-micro-bar"><div class="ac-bar-fill teal" style="width:${mHitPct !== null ? mHitPct.toFixed(1) : 0}%;"></div></div>
              <span class="mono ac-tnum" style="font-size:11px;min-width:40px;text-align:right;">${esc(fmtHitRate(m.cacheHitRate))}</span>
            </div>
          </td>
          <td>
            ${
              m.available
                ? `
              <div class="ac-model-actions">
                <button type="button" class="ac-btn ${isDefault ? 'subtle' : 'primary'} sm" data-set-default-model="${esc(m.id)}" ${isDefault ? 'disabled' : ''}>
                  ${isDefault ? '✓ 已默认' : '设为默认'}
                </button>
                <select class="ac-input ac-role-bind-select ac-compact-select" data-native-select="true" data-bind-role-model="${esc(m.id)}" aria-label="分配给角色">
                  <option value="">分配给角色…</option>
                  ${roles
                    .map(
                      (r) =>
                        `<option value="${esc(r.id)}">${esc(r.name)}${r.defaultModel === m.id ? ' (已绑定)' : ''}</option>`
                    )
                    .join('')}
                </select>
              </div>
            `
                : `<span style="font-size:11px;color:var(--text-muted);">暂不可选</span>`
            }
          </td>
        </tr>
      `;
    };

    return `
      <div class="ac-usage">
        <!-- Top Control Bar -->
        <div class="ac-usage-toolbar">
          <div class="ac-usage-toolbar-left">
            <div class="ac-seg" role="group" aria-label="统计周期">
              <button type="button" class="ac-seg-btn ${usageDays === 7 ? 'active' : ''}" data-usage-days="7">近 7 天</button>
              <button type="button" class="ac-seg-btn ${usageDays === 30 ? 'active' : ''}" data-usage-days="30">近 30 天</button>
              <button type="button" class="ac-seg-btn ${usageDays === 90 ? 'active' : ''}" data-usage-days="90">近 90 天</button>
            </div>
            <span class="ac-gw-pill ${gwPillCls}" title="${esc(gwUrl)}">
              <span class="ac-dot"></span>
              <span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(gwUrl)}</span>
              <span>· ${esc(sourceLabel)}${esc(gwProbeMeta)}</span>
            </span>
          </div>
          <div class="ac-usage-toolbar-right">
            <button type="button" class="ac-btn subtle sm" id="acBtnUsageRefresh" ${usageLoading ? 'disabled' : ''}>${usageLoading ? '刷新中…' : '↻ 刷新统计'}</button>
            <button type="button" class="ac-btn subtle sm" id="acBtnProbeGateway" ${gatewayProbing ? 'disabled' : ''}>${gatewayProbing ? '探测中…' : '⚡ 测试模型网关'}</button>
            ${
              safeGwUrl
                ? `<a class="ac-btn primary sm" href="${esc(safeGwUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">打开网关控制台 ↗</a>`
                : `<button type="button" class="ac-btn subtle sm" disabled>网关地址无效</button>`
            }
          </div>
        </div>

        <!-- 4 Expressive Bento KPI Cards -->
        <div class="ac-kpi-grid">
          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon tok">${renderKpiIconSvg('tok')}</span>
                <span class="ac-kpi-label">总 Token 消耗</span>
              </div>
              <span class="ac-pill blue">近 ${usageDays} 天</span>
            </div>
            <div class="ac-spark-row">
              <div class="ac-kpi-val" title="${esc(String(totTokens))}">${esc(fmtTokens(totTokens))}</div>
              ${renderSparklineSvg(gw.daily)}
            </div>
            <div class="ac-dual-bar" title="输入 ${inPct}% / 输出 ${outPct}%">
              <span class="ac-dual-bar-in" style="width:${inPct}%;"></span>
              <span class="ac-dual-bar-out" style="width:${outPct}%;"></span>
            </div>
            <div class="ac-kpi-sub">
              <span class="mono">入 ${esc(fmtTokens(inTokens))} (${inPct}%)</span>
              <span class="mono">出 ${esc(fmtTokens(outTokens))} (${outPct}%)</span>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon req">${renderKpiIconSvg('req')}</span>
                <span class="ac-kpi-label">请求总数与成功率</span>
              </div>
              <span class="ac-pill ${okRate === null ? '' : okRate < 85 ? 'danger' : okRate < 97 ? 'warn' : 'ok'} mono">${okRate !== null ? `${okRate}%` : '—'}</span>
            </div>
            <div class="ac-kpi-ring-row">
              <div>
                <div class="ac-kpi-val">${esc(fmtCompactInt(reqTotal))}</div>
                <div class="ac-kpi-sub" style="margin-top:5px;">
                  <span class="ac-pill ok">成功 ${fmtCompactInt(reqOk)}</span>
                  ${reqFail > 0 ? `<span class="ac-pill danger">失败 ${fmtCompactInt(reqFail)}</span>` : `<span class="ac-pill">0 失败</span>`}
                </div>
              </div>
              <svg class="ac-kpi-ring-lg" viewBox="0 0 52 52" aria-hidden="true">
                <defs>
                  <linearGradient id="acKpiReqGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="${reqC1}"/>
                    <stop offset="100%" stop-color="${reqC2}"/>
                  </linearGradient>
                </defs>
                <circle class="ac-kpi-ring-track" cx="26" cy="26" r="${kpiRingR}"></circle>
                ${
                  okRate !== null && safeOkRate > 0
                    ? `<circle class="ac-ring-anim" style="--ring-c:${kpiRingC.toFixed(1)};" cx="26" cy="26" r="${kpiRingR}" fill="none" stroke="url(#acKpiReqGrad)" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${kpiRingC.toFixed(1)}" stroke-dashoffset="${kpiRingOff.toFixed(1)}"></circle>`
                    : ''
                }
              </svg>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon cache">${renderKpiIconSvg('cache')}</span>
                <span class="ac-kpi-label">Prompt 缓存命中率</span>
              </div>
              <span class="ac-pill teal">KV / Prefix</span>
            </div>
            <div class="ac-arc-gauge-wrap">
              <div>
                <div class="ac-kpi-val">${esc(fmtHitRate(totals.cacheHitRate))}</div>
                <div class="ac-kpi-sub" style="margin-top:4px;">
                  <span class="mono">读 ${esc(fmtTokens(totals.cacheReadTokens || 0))}</span>
                  <span class="mono">写 ${esc(fmtTokens(totals.cacheWriteTokens || 0))}</span>
                </div>
              </div>
              ${renderArcGaugeSvg(cachePct)}
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon cat">${renderKpiIconSvg('cat')}</span>
                <span class="ac-kpi-label">模型目录与本室计量</span>
              </div>
              <span class="ac-pill indigo">ACP ${acpCatalogCount}</span>
            </div>
            <div class="ac-kpi-val">${availCatalogCount} <span style="font-size:14px;font-weight:600;color:var(--text-muted);">/ ${catalog.length} 可用</span></div>
            <div class="ac-dot-matrix">
              <span class="ac-dot-cluster"><i class="ac-matrix-dot ${gemAvail > 0 ? 'gemini live' : 'off'}"></i>Gemini ${gemAvail}</span>
              <span class="ac-dot-cluster"><i class="ac-matrix-dot ${dsAvail > 0 ? 'deepseek live' : 'off'}"></i>DeepSeek ${dsAvail}</span>
              <span class="ac-dot-cluster"><i class="ac-matrix-dot ${cdxAvail > 0 ? 'codex live' : 'off'}"></i>Codex ${cdxAvail}</span>
            </div>
            <div class="ac-kpi-sub">
              <span>本室 ${localTotals.messages || 0} 条响应</span>
              <span class="mono">~${esc(fmtTokens(localTotals.totalTokens || 0))} tok</span>
            </div>
          </div>
        </div>

        <!-- Three-Family Quota Row (Gemini · Codex · DeepSeek) -->
        ${renderFamilyQuotaCards(data.providerQuotas)}

        <!-- Daily Token & Cache Trend Interactive Combo / Area SVG Chart -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>📈 每日 Token 与缓存命中趋势</span>
              ${gw.period?.start ? `<span class="ac-pill mono">${esc(gw.period.start)} ~ ${esc(gw.period.end || '')}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <div class="ac-chart-legend">
                <span><i class="ac-ctx-dot" style="background:var(--accent);"></i>总 Token</span>
                <span><i class="ac-ctx-dot" style="background:var(--teal);"></i>缓存命中趋势</span>
              </div>
              <div class="ac-seg" role="group" aria-label="趋势图视图">
                <button type="button" class="ac-seg-btn ${usageTrendMode === 'combo' ? 'active' : ''}" data-trend-mode="combo">柱线混合</button>
                <button type="button" class="ac-seg-btn ${usageTrendMode === 'area' ? 'active' : ''}" data-trend-mode="area">面积曲线</button>
              </div>
            </div>
          </div>
          ${renderDailyTrendSvg(gw.daily, usageTrendMode)}
        </div>

        <!-- Bidirectional LiteLLM Gateway Model Management Card -->
        ${renderGatewayModelsCard(data)}

        <!-- Model Catalog & Usage Interactive Table -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>🧩 模型目录与用量联动表</span>
              <span class="ac-pill">${allModelRows.length} 个模型</span>
              <span class="ac-pill indigo">助理可按轮次动态自动切换思考强度</span>
            </div>
            <div class="ac-seg" role="group" aria-label="模型家族过滤">
              <button type="button" class="ac-seg-btn ${usageFamilyFilter === 'all' ? 'active' : ''}" data-usage-family="all">全部</button>
              <button type="button" class="ac-seg-btn ${usageFamilyFilter === 'gemini' ? 'active' : ''}" data-usage-family="gemini">Gemini</button>
              <button type="button" class="ac-seg-btn ${usageFamilyFilter === 'codex' ? 'active' : ''}" data-usage-family="codex">Codex</button>
              <button type="button" class="ac-seg-btn ${usageFamilyFilter === 'deepseek' ? 'active' : ''}" data-usage-family="deepseek">DeepSeek</button>
            </div>
          </div>
          <div class="ac-table-wrap">
            <table class="ac-model-table">
              <thead>
                <tr>
                  <th>模型与通道</th>
                  <th>状态</th>
                  <th>请求 / 成功率</th>
                  <th>Token 消耗（入 / 出 / 总）</th>
                  <th>缓存命中率</th>
                  <th>聊天室联动</th>
                </tr>
              </thead>
              <tbody>
                ${
                  acpRows.length
                    ? `<tr class="ac-model-group-row"><td colspan="6">✦ ACP · Gemini / Antigravity 通道 (${acpRows.length})</td></tr>${acpRows.map(renderModelRow).join('')}`
                    : ''
                }
                ${
                  gwRows.length
                    ? `<tr class="ac-model-group-row"><td colspan="6">🌐 LiteLLM 模型网关通道 (${gwRows.length})</td></tr>${gwRows.map(renderModelRow).join('')}`
                    : ''
                }
                ${
                  allModelRows.length === 0
                    ? `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:20px;">当前筛选下暂无模型</td></tr>`
                    : ''
                }
              </tbody>
            </table>
          </div>
        </div>

        <!-- Bottom Two Cards: Interactive Donut Role Breakdown + Quota-Limited Tasks -->
        <div class="ac-usage-bottom-grid">
          ${renderRoleDonutCard(localByRole, localTotals, usageDays)}

          <div class="ac-usage-card">
            <div class="ac-usage-card-head">
              <div class="ac-usage-card-title">
                <span>🛡️ 额度受限任务监控</span>
                <span class="ac-pill ${quotaTasks.length ? 'warn' : 'ok'}">${quotaTasks.length} 个受限</span>
              </div>
            </div>
            ${
              quotaTasks.length
                ? quotaTasks
                    .map(
                      (t) => `
                  <div class="ac-quota-task-row">
                    <div style="min-width:0;display:flex;flex-direction:column;gap:3px;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <strong style="font-size:12.5px;">${esc(t.roleName)}</strong>
                        <span class="ac-pill">${esc(t.roomName)}</span>
                        <span class="ac-msg-model">${esc(shortModelName(t.model))}</span>
                        ${t.dshTaskId ? `<span class="mono" style="font-size:10.5px;color:var(--text-muted);">${esc(t.dshTaskId.slice(0, 10))}</span>` : ''}
                      </div>
                      <div style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.contentExcerpt || '任务因额度受限挂起')}</div>
                    </div>
                    <button type="button" class="ac-btn warn sm" data-resume-quota="${esc(t.dshTaskId || t.messageId)}">↻ 一键恢复</button>
                  </div>
                `
                    )
                    .join('')
                : `
                <div class="ac-empty-healthy">
                  <div style="font-size:18px;">✅</div>
                  <div style="font-size:13px;font-weight:700;color:var(--ok-text);">当前无额度受限任务</div>
                  <div style="font-size:11.5px;color:var(--text-secondary);">所有正在运行的 DSH 角色与模型通道状态健康</div>
                </div>
              `
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderStudioView() {
    return `
      <div class="ac-studio">
        <div class="ac-pane" style="padding:16px;overflow:visible;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:700;">12 号主机 DSH Workbench 连接与群管家策略</div>
              <div style="font-size:12px;color:var(--text-muted);">后端直连 <code>https://192.168.31.12:4414</code>（Bearer Token 仅保存在 HomeNet 服务端 SQLite，绝不回传明文）</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="ac-btn subtle" id="acBtnTestConn">测试连通性</button>
              <button type="button" class="ac-btn primary" id="acBtnSaveConfig">保存配置</button>
            </div>
          </div>

          <div class="ac-form-grid">
            <div>
              <label class="ac-field-label" for="acCfgUrl">DSH Workbench 地址</label>
              <input class="ac-input mono" id="acCfgUrl" value="${esc(config?.dshUrl || 'https://192.168.31.12:4414')}" />
            </div>
            <div>
              <label class="ac-field-label" for="acCfgGatewayUrl">模型网关地址 (modelGatewayUrl)</label>
              <input class="ac-input mono" id="acCfgGatewayUrl" value="${esc(config?.modelGatewayUrl || 'https://192.168.31.12:4400')}" placeholder="https://192.168.31.12:4400" />
            </div>
            <div>
              <div class="ac-field-label" style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                <label for="acCfgGatewayKey" style="cursor:pointer;">LiteLLM 网关管理密钥（${config?.hasModelGatewayKey ? `已保存 ${esc(config.modelGatewayKeyMask || '****')}，留空保持不变` : '未配置，配置后启用模型双向同步'}）</label>
                ${
                  config?.hasModelGatewayKey
                    ? `<label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--danger-text);cursor:pointer;"><input type="checkbox" id="acCfgClearGatewayKey" /><span>清除已保存的网关管理密钥</span></label>`
                    : ''
                }
              </div>
              <input class="ac-input mono" id="acCfgGatewayKey" type="password" placeholder="粘贴 LiteLLM Master Key (sk-...)" autocomplete="off" />
            </div>
            <div>
              <div class="ac-field-label" style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                <label for="acCfgToken" style="cursor:pointer;">Bearer Token（${config?.hasToken ? `已保存 ${esc(config.tokenMask || '****')}，留空保持不变` : '未配置，当前为演示模式'}）</label>
                ${
                  config?.hasToken
                    ? `<label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--danger-text);cursor:pointer;"><input type="checkbox" id="acCfgClearToken" /><span>清除已保存的 DSH Token</span></label>`
                    : ''
                }
              </div>
              <input class="ac-input mono" id="acCfgToken" type="password" placeholder="粘贴 12 号机 /etc/dsh-workbench/tokens.json 中的 Token" autocomplete="off" />
            </div>
            <div>
              <label class="ac-field-label" for="acCfgExecMode">执行接入方式（支持 12 号机 Gemini ACP 订阅）</label>
              <select class="ac-input" id="acCfgExecMode">
                <option value="dsh_acp" ${(config?.executionMode || 'dsh_acp') === 'dsh_acp' ? 'selected' : ''}>DSH 12 · ACP 执行器（优先 Gemini/Antigravity 订阅）</option>
                <option value="local_acp" ${config?.executionMode === 'local_acp' ? 'selected' : ''}>本机直连 · Gemini ACP（Hermes 热会话池优化）</option>
                <option value="dsh_role" ${config?.executionMode === 'dsh_role' ? 'selected' : ''}>DSH 12 · 原生角色路由（走角色默认网关/工具）</option>
              </select>
            </div>
            <div>
              <label class="ac-field-label" for="acCfgAcpModel">默认 ACP 模型（来自 DSH plan-models）</label>
              <input class="ac-input mono" id="acCfgAcpModel" list="acAcpModelsList" value="${esc(config?.defaultAcpModel || 'antigravity/gemini-4-neon')}" placeholder="antigravity/gemini-4-neon" />
              <datalist id="acAcpModelsList">
                ${models
                  .filter((m) => m.isAcp || m.provider === 'antigravity' || String(m.id || '').includes('gemini'))
                  .map((m) => `<option value="${esc(m.id)}"></option>`)
                  .join('')}
              </datalist>
            </div>
            <div>
              <label class="ac-field-label" for="acCfgContSec">连续回复免唤醒直通窗口（秒）</label>
              <input class="ac-input mono" id="acCfgContSec" type="number" min="15" max="1800" value="${esc(String(config?.continuousWindowSec || 180))}" />
            </div>
            <div>
              <label class="ac-field-label" for="acCfgIdleMin">后台管家静默自动画线（分钟）</label>
              <input class="ac-input mono" id="acCfgIdleMin" type="number" min="5" max="240" value="${esc(String(config?.idleSplitMinutes || 30))}" />
            </div>
            <div>
              <label class="ac-field-label" for="acCfgBudget">单次上下文 Token 硬预算</label>
              <input class="ac-input mono" id="acCfgBudget" type="number" min="1500" max="32000" value="${esc(String(config?.contextBudgetTokens || 4000))}" />
            </div>
            <div style="display:flex;flex-direction:row;align-items:flex-end;gap:14px;margin-top:auto;">
              <label style="display:flex;align-items:center;gap:6px;height:34px;font-size:12px;cursor:pointer;">
                <input type="checkbox" id="acCfgTls" ${config?.tlsInsecure !== false ? 'checked' : ''} />
                <span>信任局域网自签证书</span>
              </label>
              <label style="display:flex;align-items:center;gap:6px;height:34px;font-size:12px;cursor:pointer;">
                <input type="checkbox" id="acCfgEgm" ${config?.autoEgmReview !== false ? 'checked' : ''} />
                <span>默认开启 EGM 审核</span>
              </label>
            </div>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:14.5px;font-weight:700;">已复用 DSH 角色池（${roles.length} 个 · 栖序原版罗小黑外观与群管家/EGM 审核角色）</div>
            <div style="font-size:11.5px;color:var(--text-muted);">点击角色卡片「🐾 选一只小黑」可按做事方式切换 19 款栖序原版罗小黑外观，并与 12 号机 DSH 实时互通</div>
          </div>
          <button type="button" class="ac-btn primary" id="acBtnStudioAddRole">+ 新增角色</button>
        </div>

        <div class="ac-studio-grid">
          ${roles
            .map((r) => {
              const isPickerOpen = openRoleAvatarPickerId === r.id;
            const curLookKey = resolveRoleLookKey(r) || 'custom';
              return `
            <div class="ac-pane" style="padding:14px;gap:9px;overflow:visible;">
              <div style="display:flex;align-items:center;gap:11px;">
                ${renderRoleAvatar(r, 'xl')}
                <div style="flex:1;min-width:0;">
                  <div style="font-size:14px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span>${esc(r.name)}</span>
                    <span class="mono" style="font-size:11px;color:var(--accent-text);">@${esc(r.id)}</span>
                    ${r.isSteward ? '<span class="ac-pill indigo">群管家</span>' : ''}
                    ${r.isReviewer ? '<span class="ac-pill ok">EGM 自动审核</span>' : ''}
                    ${r.builtin ? '<span class="ac-pill">DSH 内置</span>' : '<span class="ac-pill teal">DSH 自定义</span>'}
                  </div>
                  <div style="font-size:12px;color:var(--text-secondary);">${esc(r.roleDesc || r.desc || '')}</div>
                </div>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:11px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
                <span style="font-size:11.5px;font-weight:650;color:var(--text-secondary);">模型路由</span>
                <span class="ac-msg-model">${esc(shortModelName(r.model || r.defaultModel || 'dsh-auto'))}</span>
              </div>
              ${
                isPickerOpen
                  ? `
                <div class="ac-inline-avatar-drawer">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <span style="font-size:11.5px;font-weight:650;color:var(--text-secondary);">🐾 选一只小黑 · 更换「${esc(r.name)}」外观</span>
                    <button type="button" class="ac-btn subtle sm" data-toggle-role-avatar="${esc(r.id)}">收起</button>
                  </div>
                  ${renderAvatarPickerGrid(curLookKey, 'data-save-role-avatar', `data-target-role="${esc(r.id)}"`, inlineAvatarGroup, 'data-inline-avatar-group')}
                </div>
              `
                  : ''
              }
              <div class="ac-tags">
                ${(r.keywords || []).map((k) => `<span class="ac-pill indigo">#${esc(k)}</span>`).join('')}
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:auto;flex-wrap:wrap;">
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  <button type="button" class="ac-btn ${isPickerOpen ? 'primary' : 'subtle'} sm" data-toggle-role-avatar="${esc(r.id)}" ${savingRoleAvatarId === r.id ? 'disabled' : ''}>
                    ${savingRoleAvatarId === r.id ? '保存中…' : isPickerOpen ? '✕ 收起小黑库' : '🐾 选一只小黑'}
                  </button>
                  <button type="button" class="ac-btn subtle sm" data-open-studio-role="${esc(r.id)}">详情配置 ›</button>
                </div>
                <button type="button" class="ac-btn subtle sm" data-studio-at="@${esc(r.name)}">去聊天室 @测试 ↗</button>
              </div>
            </div>
          `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderRoleDetailPanel() {
    if (!focusedRoleId) return '';
    const roleObj = roles.find((r) => r.id === focusedRoleId);
    if (!roleObj) return '';
    const draft = ensureRoleDetailDraft(roleObj);
    if (!draft) return '';

    const modelOpts = [
      { id: 'dsh-auto', label: '跟随系统默认模型 (dsh-auto)' },
      ...models.filter((m) => m.available !== false).map((m) => ({
        id: m.id,
        label: `${shortModelName(m.id)}${m.provider ? ` · ${m.provider}` : ''}`,
      })),
    ];
    if (draft.model && draft.model !== 'dsh-auto' && !modelOpts.some((o) => o.id === draft.model)) {
      modelOpts.push({ id: draft.model, label: shortModelName(draft.model) });
    }

    const parsedKeywords = String(draft.keywordsText || '')
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const joinedChannels = rooms.filter(
      (rm) => !isAssistantRoom(rm) && Array.isArray(rm.members) && rm.members.includes(roleObj.id)
    );
    const backRoomObj = returnRoomId ? rooms.find((rm) => rm.id === returnRoomId) : null;
    const backBtnLabel = returnRoomId
      ? backRoomObj && !isAssistantRoom(backRoomObj)
        ? `← 返回 #${backRoomObj.name}`
        : '← 返回频道'
      : '← 返回角色列表';

    return `
      <section class="ac-pane ac-role-detail-page" id="acRoleDetailPage">
        <div class="ac-rd-top">
          <div class="ac-rd-top-left">
            <button type="button" class="ac-btn subtle sm" id="acBtnRoleBackChannel">${esc(backBtnLabel)}</button>
            <div class="ac-rd-hero">
              ${renderRoleAvatar({ ...roleObj, name: draft.name || roleObj.name, avatar: draft.avatar }, 'xl')}
              <div style="min-width:0;">
                <div class="ac-rd-hero-title">
                  <span>${esc(draft.name || roleObj.name)}</span>
                  <span class="mono" style="font-size:11.5px;color:var(--accent-text);">@${esc(roleObj.id)}</span>
                  ${roleObj.isSteward ? '<span class="ac-pill indigo">群管家</span>' : ''}
                  ${roleObj.isReviewer ? '<span class="ac-pill ok">EGM 自动审核</span>' : ''}
                  ${roleObj.builtin ? '<span class="ac-pill">DSH 内置</span>' : '<span class="ac-pill teal">DSH 自定义</span>'}
                  <span class="ac-pill ${draft.enabled ? 'ok' : 'warn'}">${draft.enabled ? '已启用' : '已停用'}</span>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);">${esc(draft.desc || '配置角色人设、默认绑定模型、路由触发词与罗小黑外观')}</div>
              </div>
            </div>
          </div>
          <div class="ac-rd-top-actions">
            <button type="button" class="ac-btn subtle sm" data-studio-at="@${esc(draft.name || roleObj.name)}">去聊天室 @点名 ↗</button>
            <button type="button" class="ac-btn primary" id="acBtnSaveRoleDetail" ${roleDetailSaving ? 'disabled' : ''}>
              ${roleDetailSaving ? '保存中…' : '保存角色配置'}
            </button>
          </div>
        </div>

        <div class="ac-role-detail-grid">
          <div class="ac-rd-col">
            <div class="ac-rd-section-title">核心身份与指令配置</div>
            <div class="ac-form-grid">
              <div>
                <label class="ac-field-label" for="acRdName">角色名称</label>
                <input class="ac-input" id="acRdName" maxlength="32" value="${esc(draft.name)}" placeholder="例如：开发员 / 夜巡员" />
              </div>
              <div>
                <label class="ac-field-label" for="acRdModel">绑定默认模型</label>
                <select class="ac-input" id="acRdModel">
                  ${modelOpts
                    .map(
                      (opt) =>
                        `<option value="${esc(opt.id)}" ${(draft.model || 'dsh-auto') === opt.id ? 'selected' : ''}>${esc(opt.label)}</option>`
                    )
                    .join('')}
                </select>
              </div>
            </div>

            <div>
              <label class="ac-field-label" for="acRdDesc">定位与职责说明 (desc)</label>
              <input class="ac-input" id="acRdDesc" maxlength="500" value="${esc(draft.desc)}" placeholder="一句话说明该角色负责哪类问题" />
            </div>

            <div>
              <label class="ac-field-label" for="acRdDef">系统提示词 / 行为定义 (definition)</label>
              <textarea class="ac-input ac-rd-textarea" id="acRdDef" rows="4" maxlength="500" placeholder="描述角色思考风格、输出格式、权限边界与复核规范…">${esc(draft.definition)}</textarea>
            </div>

            <div>
              <label class="ac-field-label" for="acRdKeywords">路由触发关键词（逗号或空格分隔）</label>
              <input class="ac-input" id="acRdKeywords" value="${esc(draft.keywordsText)}" placeholder="例如：pve, 虚拟机, 巡检, 证书, waf" />
              ${
                parsedKeywords.length
                  ? `<div class="ac-tags" style="margin-top:6px;">${parsedKeywords.map((k) => `<span class="ac-pill indigo">#${esc(k)}</span>`).join('')}</div>`
                  : ''
              }
            </div>

            <label class="ac-rd-switch-row">
              <input type="checkbox" id="acRdEnabled" ${draft.enabled ? 'checked' : ''} />
              <span>启用该角色（允许群管家自动路由及频道 @点名调用）</span>
            </label>
          </div>

          <div class="ac-rd-col">
            <div class="ac-rd-section-title">🐾 选一只小黑 · 19 款角色外观</div>
            <div class="ac-rd-avatar-box">
              ${renderAvatarPickerGrid(
                draft.avatar,
                'data-rd-pick-avatar',
                '',
                roleDetailAvatarGroup,
                'data-rd-avatar-group'
              )}
            </div>

            <div class="ac-rd-section-title" style="margin-top:4px;">能力与参与频道一览</div>
            <div class="ac-card" style="gap:8px;">
              <div class="ac-tags">
                <span class="ac-pill blue">模型：${esc(shortModelName(draft.model || 'dsh-auto'))}</span>
                <span class="ac-pill teal">触发词 ${esc(String(parsedKeywords.length))} 个</span>
                <span class="ac-pill indigo">已加入 ${esc(String(joinedChannels.length))} 个 #频道</span>
              </div>
              ${
                joinedChannels.length
                  ? `
                <div class="ac-rd-channels-list">
                  ${joinedChannels
                    .slice(0, 8)
                    .map(
                      (rm) => `
                    <button type="button" class="ac-btn subtle sm" data-rd-jump-room="${esc(rm.id)}"># ${esc(rm.name)} ↗</button>
                  `
                    )
                    .join('')}
                </div>
              `
                  : `<div style="font-size:11.5px;color:var(--text-muted);">该角色当前可在主助理与任意多角色频道中通过 @点名 或关键词自动唤醒。</div>`
              }
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderAiSettingsView() {
    const isLive = connection?.mode === 'live' && connection?.connected;
    const connCls = isLive ? 'live' : 'demo';
    const connLabel = isLive
      ? `DSH 12 在线 · ${connection.latencyMs ?? 0}ms`
      : config?.hasToken
        ? `DSH 12 异常`
        : `演示模式`;
    const toolsCount = Number(mcpData?.stats?.toolsTotal || mcpData?.toolsCatalog?.length || 42);
    const tokensEnabled = Number(
      mcpData?.stats?.tokensEnabled ?? (mcpData?.tokens || []).filter((t) => t.enabled).length
    );

    return `
      <div class="ac-settings-hub">
        <div class="ac-head-bar ac-settings-subbar">
          <div class="ac-head-left">
            <div class="ac-seg" role="tablist" aria-label="AI 底座与 MCP 子模块切换">
              <button type="button" class="ac-seg-btn ${settingsSection === 'dsh' ? 'active' : ''}" data-settings-sec="dsh">🤖 DSH 连接与角色池 (${roles.length})</button>
              <button type="button" class="ac-seg-btn ${settingsSection === 'mcp' ? 'active' : ''}" data-settings-sec="mcp">🔌 HomeNet MCP ${toolsCount} 工具授权</button>
              <button type="button" class="ac-seg-btn ${settingsSection === 'all' ? 'active' : ''}" data-settings-sec="all">✦ 全部展开</button>
            </div>
          </div>
          <div class="ac-head-right">
            <span class="ac-conn-pill ${connCls}" style="cursor:default;">
              <span class="ac-dot"></span>
              <span>${esc(connLabel)}</span>
            </span>
            <span class="ac-pill indigo">MCP 活跃令牌 ${tokensEnabled} 枚</span>
            <button type="button" class="ac-btn primary sm" id="acBtnNewRole">+ 新增角色</button>
          </div>
        </div>

        ${renderRoleDetailPanel()}
        ${settingsSection === 'dsh' || settingsSection === 'all' ? renderStudioView() : ''}
        ${settingsSection === 'mcp' || settingsSection === 'all' ? renderMcpView() : ''}
      </div>
    `;
  }

  function renderSchedulesView() {
    const items = Array.isArray(schedulesData?.items) ? schedulesData.items : [];
    const summary = schedulesData?.summary || {
      total: items.length,
      enabledCount: items.filter((x) => x.enabled).length,
      dshCount: items.filter((x) => x.engine === 'dsh').length,
      localCount: items.filter((x) => x.engine !== 'dsh').length,
    };
    const dshSynced = Boolean(schedulesData?.dshSynced);
    const dshError = String(schedulesData?.dshError || '');
    const isDshLive = Boolean(connection?.mode === 'live' && connection?.connected);

    const filteredItems = items.filter((it) => {
      if (schedEngineFilter === 'local') return it.engine !== 'dsh';
      if (schedEngineFilter === 'dsh') return it.engine === 'dsh';
      return true;
    });

    const activeRatePct =
      summary.total > 0 ? Math.round((summary.enabledCount / summary.total) * 100) : 0;
    const ringR = 20;
    const ringC = 2 * Math.PI * ringR;
    const ringOff = ringC * (1 - activeRatePct / 100);

    const rMap = roleMap();
    const roomById = new Map(rooms.map((rm) => [rm.id, rm]));
    const isFormOpen = schedFormMode === 'add' || schedFormMode === 'edit';
    const curEng = schedFormDraft.engine === 'dsh' ? 'dsh' : 'local';
    const curType =
      curEng === 'dsh'
        ? ['daily', 'weekdays', 'weekly', 'once'].includes(schedFormDraft.freq)
          ? schedFormDraft.freq
          : 'daily'
        : ['cron', 'interval', 'daily', 'weekdays', 'weekly', 'once'].includes(
              schedFormDraft.scheduleType
            )
          ? schedFormDraft.scheduleType
          : 'daily';

    const showTimeField = ['daily', 'weekdays', 'weekly', 'once'].includes(curType);
    const showWeekdayField = curType === 'weekly';
    const showDateField = curType === 'once';
    const showCronField = curEng === 'local' && curType === 'cron';
    const showIntervalField = curEng === 'local' && curType === 'interval';

    return `
      <div class="ac-schedules">
        <!-- Top 4 Expressive Bento Summary Cards -->
        <div class="ac-kpi-grid">
          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon tok">${renderKpiIconSvg('sched_total')}</span>
                <span class="ac-kpi-label">总定时计划数</span>
              </div>
              <span class="ac-pill indigo mono">UTC+8 东八区</span>
            </div>
            <div class="ac-kpi-val ac-tnum">${esc(String(summary.total ?? 0))}</div>
            <div class="ac-kpi-sub">
              <span>🏠 本地增强 ${esc(String(summary.localCount ?? 0))} 项</span>
              <span>🤖 DSH 底座 ${esc(String(summary.dshCount ?? 0))} 项</span>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon req">${renderKpiIconSvg('sched_active')}</span>
                <span class="ac-kpi-label">启用中计划</span>
              </div>
              <span class="ac-pill ${summary.enabledCount > 0 ? 'ok' : ''}">${summary.total > 0 ? `${activeRatePct}% 活跃` : '待创建'}</span>
            </div>
            <div class="ac-kpi-ring-row">
              <div>
                <div class="ac-kpi-val ac-tnum">${esc(String(summary.enabledCount ?? 0))}</div>
                <div class="ac-kpi-sub" style="margin-top:4px;">暂停/已完成 ${esc(String(Math.max(0, (summary.total || 0) - (summary.enabledCount || 0))))} 项</div>
              </div>
              <svg class="ac-kpi-ring" viewBox="0 0 48 48" aria-hidden="true">
                <circle class="ac-kpi-ring-track" cx="24" cy="24" r="${ringR}"></circle>
                ${
                  activeRatePct > 0
                    ? `<circle class="ac-kpi-ring-fill" cx="24" cy="24" r="${ringR}" stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${ringOff.toFixed(1)}"></circle>`
                    : ''
                }
              </svg>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon cat">${renderKpiIconSvg('sched_dsh')}</span>
                <span class="ac-kpi-label">DSH 底座同步</span>
              </div>
              <span class="ac-pill ${dshSynced ? 'ok' : 'warn'}">${dshSynced ? 'desk_plans 在线' : '本地自治'}</span>
            </div>
            <div class="ac-kpi-val" style="font-size:19px;padding-top:2px;">
              ${dshSynced ? '🟢 已双向同步' : '🟡 本地独立运行'}
            </div>
            <div class="ac-kpi-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(dshError || '直连 12 号机 DSH Workbench 定时计划池')}">
              <span>${esc(dshSynced ? `已同步 ${summary.dshCount || 0} 条远端计划` : dshError || '未连接 DSH 时本地引擎照常准点调度')}</span>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon cache">${renderKpiIconSvg('sched_local')}</span>
                <span class="ac-kpi-label">本地入房增强</span>
              </div>
              <span class="ac-pill teal">5段Cron · 入房</span>
            </div>
            <div class="ac-kpi-val ac-tnum">${esc(String(summary.localCount ?? 0))}</div>
            <div class="ac-kpi-sub">
              <span>支持分钟级巡检 &amp; 自动发入房间唤醒角色</span>
            </div>
          </div>
        </div>

        <!-- Top Filter & Action Toolbar -->
        <div class="ac-usage-toolbar">
          <div class="ac-usage-toolbar-left">
            <div class="ac-seg" role="tablist" aria-label="调度引擎筛选">
              <button type="button" class="ac-seg-btn ${schedEngineFilter === 'all' ? 'active' : ''}" data-sched-filter="all">全部 (${esc(String(summary.total ?? 0))})</button>
              <button type="button" class="ac-seg-btn ${schedEngineFilter === 'local' ? 'active' : ''}" data-sched-filter="local">🏠 本地入房增强 (${esc(String(summary.localCount ?? 0))})</button>
              <button type="button" class="ac-seg-btn ${schedEngineFilter === 'dsh' ? 'active' : ''}" data-sched-filter="dsh">🤖 DSH 底座同步 (${esc(String(summary.dshCount ?? 0))})</button>
            </div>
          </div>
          <div class="ac-usage-toolbar-right">
            <button type="button" class="ac-btn subtle" id="acBtnSchedRefresh" ${schedulesLoading ? 'disabled' : ''}>
              <span class="${schedulesLoading ? 'ac-spin' : ''}">↻</span>
              <span>${schedulesLoading ? '同步中…' : '刷新计划'}</span>
            </button>
            <button type="button" class="ac-btn ${isFormOpen ? 'subtle' : 'primary'}" id="acBtnSchedToggleForm">
              ${isFormOpen ? '✕ 收起表单' : '＋ 新建定时任务'}
            </button>
          </div>
        </div>

        ${
          schedulesError
            ? `
          <div class="ac-pane" style="padding:16px;border-color:var(--danger-border);flex-direction:row;align-items:center;justify-content:space-between;gap:12px;">
            <span style="color:var(--danger-text);font-size:12.5px;font-weight:600;">⚠️ ${esc(schedulesError)}</span>
            <button type="button" class="ac-btn primary sm" id="acBtnSchedRetry">重试加载</button>
          </div>
        `
            : ''
        }

        <!-- Collapsible Inline Add / Edit Schedule Glass Form -->
        ${
          isFormOpen
            ? `
          <form class="ac-sched-form-card" id="acSchedForm">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <div>
                <div style="font-size:14.5px;font-weight:700;color:var(--text-primary);">
                  ${schedFormMode === 'edit' ? `✏️ 编辑定时任务 · ${esc(schedFormEditingId)}` : '✨ 新建自动化定时任务'}
                </div>
                <div style="font-size:11.5px;color:var(--text-muted);">所有输入实时缓存至草稿，切换引擎或频率不会丢失已填内容</div>
              </div>
              <button type="button" class="ac-btn subtle sm" id="acBtnSchedCancelTop">取消</button>
            </div>

            <!-- Quick Scenario Template Chips -->
            <div class="ac-tpl-bar">
              <span style="font-size:11.5px;font-weight:650;color:var(--text-muted);">⚡ 快捷场景模板：</span>
              ${SCHED_TEMPLATES.map(
                (tpl) => `
                <button type="button" class="ac-tpl-chip" data-sched-tpl="${esc(tpl.id)}">
                  <span>${tpl.engine === 'dsh' ? '🤖' : '🏠'}</span>
                  <span>${esc(tpl.label)}</span>
                </button>
              `
              ).join('')}
            </div>

            <!-- Engine Radio Capsules -->
            <div class="ac-engine-grid">
              <button type="button" class="ac-engine-opt ${curEng === 'local' ? 'active' : ''}" data-sched-engine="local" ${schedFormMode === 'edit' && curEng !== 'local' ? 'disabled' : ''}>
                <div class="ac-engine-opt-title">
                  <span>🏠 HomeNet 增强调度（推荐）</span>
                  <span class="ac-pill teal">local</span>
                </div>
                <div class="ac-engine-opt-desc">支持标准 5 段东八区 Cron、分钟级间隔巡检、到期自动发入协作聊天室并唤醒指定角色或 DSH 团队</div>
              </button>
              <button type="button" class="ac-engine-opt ${curEng === 'dsh' ? 'active' : ''}" data-sched-engine="dsh" ${schedFormMode === 'edit' && curEng !== 'dsh' ? 'disabled' : ''}>
                <div class="ac-engine-opt-title">
                  <span>🤖 12 机 DSH 原生计划（双向同步 desk_plans）</span>
                  <span class="ac-pill indigo">dsh</span>
                </div>
                <div class="ac-engine-opt-desc">直接写入 12 号主机 DSH Workbench 原生计划表，支持每日/工作日/每周/单次及任务/节点汇总报告</div>
              </button>
            </div>

            ${
              curEng === 'dsh' && !isDshLive
                ? `
              <div class="ac-sched-notice">
                <span>💡 当前处于演示模式或尚未连通 12 号机 DSH（未配置在线 Token）。保存 DSH 原生计划需先配置 DSH Token；若需本地立即运行，可切换为「🏠 HomeNet 增强调度」。</span>
                <button type="button" class="ac-btn subtle sm" data-go-studio="1">前往配置 DSH Token ↗</button>
              </div>
            `
                : ''
            }

            <div class="ac-form-grid">
              <div>
                <label class="ac-field-label" for="acSchedName">任务名称 * ${curEng === 'dsh' ? '（≤48 字）' : '（≤80 字）'}</label>
                <input class="ac-input" id="acSchedName" maxlength="${curEng === 'dsh' ? 48 : 80}" required placeholder="例如：每日晨间全网安全与证书巡检" value="${esc(schedFormDraft.name)}" />
              </div>

              <div>
                <label class="ac-field-label" for="acSchedType">触发频率规则</label>
                <select class="ac-input" id="acSchedType" data-native-select="true">
                  ${
                    curEng === 'local'
                      ? `
                    <option value="cron" ${curType === 'cron' ? 'selected' : ''}>⏱️ 5 段 Cron 表达式 (cron)</option>
                    <option value="interval" ${curType === 'interval' ? 'selected' : ''}>🔄 固定分钟间隔 (interval)</option>
                  `
                      : ''
                  }
                  <option value="daily" ${curType === 'daily' ? 'selected' : ''}>📅 每日定时 (daily)</option>
                  <option value="weekdays" ${curType === 'weekdays' ? 'selected' : ''}>💼 工作日周一至周五 (weekdays)</option>
                  <option value="weekly" ${curType === 'weekly' ? 'selected' : ''}>🗓️ 每周指定星期 (weekly)</option>
                  <option value="once" ${curType === 'once' ? 'selected' : ''}>🎯 单次指定日期 (once)</option>
                </select>
              </div>

              ${
                showCronField
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedCron">Cron 表达式（分 时 日 月 周 · 东八区）</label>
                  <input class="ac-input mono" id="acSchedCron" placeholder="例如：*/30 * * * * 或 0 8 * * 1-5" value="${esc(schedFormDraft.cronExpr)}" />
                </div>
              `
                  : ''
              }

              ${
                showIntervalField
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedInterval">间隔分钟数（1 ~ 10080 分钟）</label>
                  <input class="ac-input mono" id="acSchedInterval" type="number" min="1" max="10080" value="${esc(String(schedFormDraft.intervalMinutes || '30'))}" />
                </div>
              `
                  : ''
              }

              ${
                showTimeField
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedTime">执行时刻 HH:MM（东八区 UTC+8）</label>
                  <input class="ac-input mono" id="acSchedTime" type="time" value="${esc(schedFormDraft.time || '09:00')}" />
                </div>
              `
                  : ''
              }

              ${
                showWeekdayField
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedWeekday">星期几</label>
                  <select class="ac-input" id="acSchedWeekday" data-native-select="true">
                    ${WEEKDAY_LABELS.map(
                      (lbl, idx) =>
                        `<option value="${idx}" ${Number(schedFormDraft.weekday ?? 1) === idx ? 'selected' : ''}>${esc(lbl)} (${idx})</option>`
                    ).join('')}
                  </select>
                </div>
              `
                  : ''
              }

              ${
                showDateField
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedDate">指定执行日期 YYYY-MM-DD（东八区）</label>
                  <input class="ac-input mono" id="acSchedDate" type="date" value="${esc(schedFormDraft.date || tomorrowShanghaiYmd())}" />
                </div>
              `
                  : ''
              }

              ${
                curEng === 'local'
                  ? `
                <div>
                  <label class="ac-field-label" for="acSchedTargetType">投递目标方式 (targetType)</label>
                  <select class="ac-input" id="acSchedTargetType" data-native-select="true">
                    <option value="room_message" ${schedFormDraft.targetType === 'room_message' ? 'selected' : ''}>💬 自动发入聊天室并唤醒角色 (room_message)</option>
                    <option value="dsh_acp" ${schedFormDraft.targetType === 'dsh_acp' ? 'selected' : ''}>⚡ DSH ACP 直连执行 (dsh_acp)</option>
                    <option value="dsh_role" ${schedFormDraft.targetType === 'dsh_role' ? 'selected' : ''}>🤖 DSH 单角色后台任务 (dsh_role)</option>
                    <option value="dsh_team" ${schedFormDraft.targetType === 'dsh_team' ? 'selected' : ''}>🛡️ DSH 团队拆解 + EGM 审核 (dsh_team)</option>
                  </select>
                </div>
                ${
                  schedFormDraft.targetType === 'room_message'
                    ? `
                  <div>
                    <label class="ac-field-label" for="acSchedRoomId">目标聊天室房间</label>
                    <select class="ac-input" id="acSchedRoomId" data-native-select="true">
                      ${rooms
                        .map(
                          (rm) =>
                            `<option value="${esc(rm.id)}" ${(schedFormDraft.roomId || activeRoomId) === rm.id ? 'selected' : ''}>${esc(rm.name)} (${esc(rm.id)})</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                `
                    : ''
                }
                ${
                  schedFormDraft.targetType === 'room_message' || schedFormDraft.targetType === 'dsh_role'
                    ? `
                  <div>
                    <label class="ac-field-label" for="acSchedRoleId">承接执行角色</label>
                    <select class="ac-input" id="acSchedRoleId" data-native-select="true">
                      ${roles
                        .map(
                          (r) =>
                            `<option value="${esc(r.id)}" ${schedFormDraft.roleId === r.id ? 'selected' : ''}>${esc(r.name)} (@${esc(r.id)})</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                `
                    : ''
                }
              `
                  : `
                <div>
                  <label class="ac-field-label" for="acSchedKind">DSH 计划类型 (kind)</label>
                  <select class="ac-input" id="acSchedKind" data-native-select="true">
                    <option value="custom" ${schedFormDraft.kind === 'custom' ? 'selected' : ''}>✨ 自定义提示词任务 (custom)</option>
                    <option value="tasks" ${schedFormDraft.kind === 'tasks' ? 'selected' : ''}>📋 12 机任务汇总报告 (tasks)</option>
                    <option value="nodes" ${schedFormDraft.kind === 'nodes' ? 'selected' : ''}>🖥️ 12 机节点健康报告 (nodes)</option>
                  </select>
                </div>
              `
              }

              <div>
                <label class="ac-field-label" for="acSchedModel">指定执行模型（${curEng === 'dsh' && schedFormDraft.kind === 'custom' ? '必填' : '留空跟随角色默认'}）</label>
                <input class="ac-input mono" id="acSchedModel" list="acSchedModelList" placeholder="${esc(config?.defaultAcpModel || 'antigravity/gemini-4-neon')}" value="${esc(schedFormDraft.model)}" />
                <datalist id="acSchedModelList">
                  ${models
                    .filter((m) => m.available !== false)
                    .map((m) => `<option value="${esc(m.id)}"></option>`)
                    .join('')}
                </datalist>
              </div>

              <div>
                <label class="ac-field-label" for="acSchedEffort">思考强度 (effort)</label>
                <select class="ac-input" id="acSchedEffort" data-native-select="true">
                  <option value="low" ${schedFormDraft.effort === 'low' ? 'selected' : ''}>low · 快速轻量巡检</option>
                  <option value="medium" ${(schedFormDraft.effort || 'medium') === 'medium' ? 'selected' : ''}>medium · 标准均衡推理</option>
                  <option value="high" ${schedFormDraft.effort === 'high' ? 'selected' : ''}>high · 深度排障与周报</option>
                  <option value="xhigh" ${schedFormDraft.effort === 'xhigh' ? 'selected' : ''}>xhigh · 极限全量推演</option>
                </select>
              </div>
            </div>

            <div>
              <label class="ac-field-label" for="acSchedGoal">定时执行提示词 / 目标指令 (goal) *</label>
              <textarea class="ac-input" id="acSchedGoal" rows="3" style="height:auto;padding:9px 11px;" required placeholder="详细描述到期触发时希望 Agent 自动巡检、汇总或执行的指令…">${esc(schedFormDraft.goal)}</textarea>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <label style="display:inline-flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer;">
                <input type="checkbox" id="acSchedEnabled" ${schedFormDraft.enabled !== false ? 'checked' : ''} />
                <span>保存后立即启用调度</span>
              </label>
              <div style="display:flex;gap:8px;">
                <button type="button" class="ac-btn subtle" id="acBtnSchedCancelBottom">取消</button>
                <button type="submit" class="ac-btn primary" ${schedFormBusy ? 'disabled' : ''}>
                  ${schedFormBusy ? '正在保存…' : schedFormMode === 'edit' ? '保存修改' : '创建定时任务'}
                </button>
              </div>
            </div>
          </form>
        `
            : ''
        }

        <!-- Schedules List + Inline Expandable Run History -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>📋 自动化计划列表</span>
              <span class="ac-pill">${esc(String(filteredItems.length))} 项</span>
            </div>
            <span style="font-size:11.5px;color:var(--text-muted);">点击「📜 历史记录」可在行内展开历次输出或一键定位到聊天室消息</span>
          </div>

          ${
            schedulesLoading && !schedulesData
              ? `<div style="padding:28px;text-align:center;color:var(--text-muted);font-size:12.5px;">正在读取本地 Cron 引擎与 12 号机 DSH 定时计划…</div>`
              : filteredItems.length === 0
                ? `
                <div class="ac-empty-healthy" style="padding:28px 16px;">
                  <div style="font-size:20px;">⏰</div>
                  <div style="font-size:13.5px;font-weight:700;color:var(--text-primary);">当前筛选下暂无定时任务</div>
                  <div style="font-size:12px;color:var(--text-secondary);">点击右上角「＋ 新建定时任务」选用预设安全巡检、PVE/VPS 快检或周报模板一键创建</div>
                </div>
              `
                : `
                <div class="ac-sched-list">
                  ${filteredItems
                    .map((it) => {
                      const itemKey = `${it.engine}:${it.id}`;
                      const isExpanded = schedExpandedRunsKey === itemKey;
                      const isRunningNow = schedRunningKey === itemKey;
                      const isAskingDel = schedConfirmDeleteKey === itemKey;
                      const roleObj = it.roleId ? rMap.get(it.roleId) : null;
                      const roomObj = it.roomId ? roomById.get(it.roomId) : null;
                      const targetDesc =
                        it.engine === 'dsh'
                          ? `DSH ${it.kind || 'custom'}${it.model ? ` · ${shortModelName(it.model)}` : ''}`
                          : it.targetType === 'room_message'
                            ? `房间「${roomObj?.name || it.roomId || '默认主控室'}」→ @${roleObj?.name || it.roleId || '群管家'}`
                            : `${it.targetType}${it.roleId ? ` · @${roleObj?.name || it.roleId}` : ''}`;

                      const statusCls = it.finished
                        ? ''
                        : it.enabled
                          ? 'ok'
                          : 'warn';
                      const statusText = it.finished
                        ? '已完成'
                        : it.enabled
                          ? '启用中'
                          : '已暂停';

                      const runsState = schedRunsByKey.get(itemKey);

                      return `
                        <div class="ac-sched-item ${!it.enabled ? 'is-disabled' : ''} ${isExpanded ? 'is-expanded' : ''}">
                          <div class="ac-sched-main">
                            <div class="ac-sched-info">
                              <div class="ac-sched-title-row">
                                <span class="ac-pill ${it.engine === 'dsh' ? 'indigo' : 'teal'}">${it.engine === 'dsh' ? '🤖 DSH 原生' : '🏠 本地增强'}</span>
                                <span class="ac-sched-name">${esc(it.name || it.id)}</span>
                                <span class="ac-pill blue mono">${esc(describeScheduleFreq(it))}</span>
                                <span class="ac-pill ${statusCls}">${esc(statusText)}</span>
                                ${
                                  it.lastStatus
                                    ? `<span class="ac-pill ${it.lastStatus === 'completed' || it.lastStatus === 'ok' ? 'ok' : it.lastStatus === 'failed' ? 'danger' : 'indigo'}">上次: ${esc(it.lastStatus)}</span>`
                                    : ''
                                }
                              </div>
                              <div class="ac-sched-goal">${esc(it.goal || '')}</div>
                              <div class="ac-sched-meta-row">
                                <span>🎯 ${esc(targetDesc)}</span>
                                ${it.model ? `<span class="ac-msg-model">${esc(shortModelName(it.model))}</span>` : ''}
                                ${it.effort ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">effort=${esc(it.effort)}</span>` : ''}
                                <span>⏳ 下次触发：<strong class="mono" style="color:var(--text-primary);">${esc(it.enabled ? fmtCountdown(it.nextRunAt || it.nextRunIso) : '已暂停')}</strong>${it.nextRunAt || it.nextRunIso ? ` <span class="mono">(${esc(fmtShanghaiDateTime(it.nextRunAt || it.nextRunIso))})</span>` : ''}</span>
                                ${it.lastRunAt || it.lastRunIso ? `<span>🕒 最近运行：<span class="mono">${esc(fmtShanghaiDateTime(it.lastRunAt || it.lastRunIso))}</span></span>` : ''}
                              </div>
                            </div>

                            <div class="ac-sched-actions">
                              <button type="button" class="ac-btn primary sm" data-sched-run="${esc(it.id)}" data-sched-engine="${esc(it.engine)}" ${isRunningNow ? 'disabled' : ''}>
                                ${isRunningNow ? '⏳ 执行中…' : '▶ 立即执行'}
                              </button>
                              <button type="button" class="ac-btn subtle sm" data-sched-toggle="${esc(it.id)}" data-sched-engine="${esc(it.engine)}" data-sched-next-enabled="${it.enabled ? '0' : '1'}">
                                ${it.enabled ? '⏸ 暂停' : '▶ 启用'}
                              </button>
                              <button type="button" class="ac-btn ${isExpanded ? 'primary' : 'subtle'} sm" data-sched-runs="${esc(it.id)}" data-sched-engine="${esc(it.engine)}">
                                📜 历史记录
                              </button>
                              <button type="button" class="ac-btn subtle sm" data-sched-edit="${esc(it.id)}" data-sched-engine="${esc(it.engine)}">
                                编辑
                              </button>
                              ${
                                isAskingDel
                                  ? `
                                <span class="ac-gw-del-confirm">
                                  <button type="button" class="ac-btn danger sm" data-sched-del-confirm="${esc(it.id)}" data-sched-engine="${esc(it.engine)}">确认删除</button>
                                  <button type="button" class="ac-btn subtle sm" data-sched-del-cancel="1">取消</button>
                                </span>
                              `
                                  : `<button type="button" class="ac-btn subtle sm" style="color:var(--danger-text);" data-sched-del-ask="${esc(itemKey)}">删除</button>`
                              }
                            </div>
                          </div>

                          ${
                            isExpanded
                              ? `
                            <div class="ac-sched-runs-drawer">
                              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                                <strong style="font-size:12px;color:var(--text-primary);">📜 最近执行历史与输出报告（${esc(it.name)}）</strong>
                                <button type="button" class="ac-btn subtle sm" data-sched-runs-refresh="${esc(it.id)}" data-sched-engine="${esc(it.engine)}">↻ 刷新记录</button>
                              </div>
                              ${
                                runsState?.loading
                                  ? `<div style="font-size:12px;color:var(--text-muted);padding:8px 0;">正在加载执行记录…</div>`
                                  : runsState?.error
                                    ? `<div style="font-size:12px;color:var(--danger-text);padding:6px 0;">⚠️ ${esc(runsState.error)}</div>`
                                    : !runsState?.items?.length
                                      ? `<div style="font-size:12px;color:var(--text-muted);padding:8px 0;">暂无历史执行记录，可点击上方「▶ 立即执行」测试首跑。</div>`
                                      : runsState.items
                                          .map((run) => {
                                            const rEng = run.engine || it.engine;
                                            const rStatus = String(run.status || run.runStatus || 'completed').toLowerCase();
                                            const rTone =
                                              rStatus === 'completed' || rStatus === 'ok' || rStatus === 'succeeded'
                                                ? 'ok'
                                                : rStatus === 'running' || rStatus === 'queued'
                                                  ? 'blue'
                                                  : 'danger';
                                            const detKey = `${rEng}:${run.id}`;
                                            const isDetOpen = schedOpenRunDetailKey === detKey;
                                            const detState = schedRunDetailByKey.get(detKey);
                                            const detObj = detState?.detail || null;
                                            const excerpt =
                                              run.error ||
                                              run.failure ||
                                              run.summary ||
                                              run.answer ||
                                              run.title ||
                                              '执行完成';

                                            return `
                                              <div class="ac-sched-run-row">
                                                <div class="ac-sched-run-head">
                                                  <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                                                    <span class="ac-pill ${rTone}">${esc(rStatus)}</span>
                                                    <span class="mono" style="font-size:11.5px;font-weight:650;">${esc(fmtShanghaiDateTime(run.startedAt || run.at))}</span>
                                                    ${run.durationMs != null ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">耗时 ${esc(fmtElapsed(run.durationMs) || `${run.durationMs}ms`)}</span>` : ''}
                                                    ${run.actualModel || run.model ? `<span class="ac-msg-model">${esc(shortModelName(run.actualModel || run.model))}</span>` : ''}
                                                  </div>
                                                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                                    ${
                                                      run.roomId
                                                        ? `<button type="button" class="ac-btn subtle sm" data-sched-jump-room="${esc(run.roomId)}" data-sched-jump-msg="${esc(run.messageId || '')}">💬 定位房间消息 ↗</button>`
                                                        : ''
                                                    }
                                                    <button type="button" class="ac-btn subtle sm" data-sched-run-detail="${esc(run.id)}" data-sched-engine="${esc(rEng)}">
                                                      ${isDetOpen ? '收起报告 ▲' : '查看详情 ▼'}
                                                    </button>
                                                  </div>
                                                </div>
                                                <div style="font-size:11.5px;color:${run.error || run.failure ? 'var(--danger-text)' : 'var(--text-secondary)'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                                  ${esc(excerpt)}
                                                </div>
                                                ${
                                                  isDetOpen
                                                    ? `
                                                  <div class="ac-sched-run-detail mono">
                                                    ${
                                                      detState?.loading
                                                        ? '正在读取完整执行报告…'
                                                        : detState?.error
                                                          ? `读取失败：${esc(detState.error)}`
                                                          : esc(
                                                              detObj?.answer ||
                                                                detObj?.summary ||
                                                                detObj?.output ||
                                                                detObj?.error ||
                                                                detObj?.failure ||
                                                                JSON.stringify(detObj || run, null, 2)
                                                            )
                                                    }
                                                  </div>
                                                `
                                                    : ''
                                                }
                                              </div>
                                            `;
                                          })
                                          .join('')
                              }
                            </div>
                          `
                              : ''
                          }
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `
          }
        </div>
      </div>
    `;
  }

  function renderMcpView() {
    const tokens = Array.isArray(mcpData?.tokens) ? mcpData.tokens : [];
    const toolsCatalog = Array.isArray(mcpData?.toolsCatalog) ? mcpData.toolsCatalog : [];
    const recentCalls = Array.isArray(mcpData?.recentCalls) ? mcpData.recentCalls : [];
    const stats = mcpData?.stats || {
      tokensTotal: tokens.length,
      tokensEnabled: tokens.filter((t) => t.enabled).length,
      toolsTotal: toolsCatalog.length || 42,
      recentLoggedCalls: recentCalls.length,
      okCalls: recentCalls.filter((c) => c.status === 'ok').length,
      deniedCalls: recentCalls.filter((c) => c.status === 'denied').length,
      errorCalls: recentCalls.filter((c) => c.status === 'error').length,
    };
    const connGuides = mcpData?.connectionGuides || { mcpEndpoint: '', bridgeScriptUrl: '', guides: [] };
    const guidesList = Array.isArray(connGuides.guides) ? connGuides.guides : [];
    const activeGuide = guidesList.find((g) => g.id === mcpActiveGuideId) || guidesList[0] || null;

    const totalCalls = Number(stats.recentLoggedCalls || 0);
    const okCalls = Number(stats.okCalls || 0);
    const okRatePct = totalCalls > 0 ? Math.round((okCalls / totalCalls) * 100) : null;
    const ringR = 20;
    const ringC = 2 * Math.PI * ringR;
    const ringOff = okRatePct !== null ? ringC * (1 - okRatePct / 100) : ringC;

    const injectToken = (rawCode) => {
      const s = String(rawCode || '');
      if (!lastCreatedRawToken) return s;
      return s.split('<YOUR_MCP_TOKEN>').join(lastCreatedRawToken);
    };

    const activeDomDef =
      MCP_DOMAIN_FILTERS.find((d) => d.id === mcpDomainFilter) || MCP_DOMAIN_FILTERS[0];
    const searchLower = String(mcpToolSearch || '').trim().toLowerCase();

    const filteredTools = toolsCatalog.filter((tool) => {
      if (activeDomDef.domains && !activeDomDef.domains.includes(tool.domain)) {
        return false;
      }
      if (mcpScopeFilter !== 'all' && tool.scope !== mcpScopeFilter) {
        return false;
      }
      if (searchLower) {
        const hay = `${tool.name} ${tool.description || ''} ${tool.domain || ''} ${MCP_DOMAIN_LABELS[tool.domain] || ''}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const selectedTool =
      toolsCatalog.find((t) => t.name === mcpSelectedToolName) ||
      filteredTools[0] ||
      toolsCatalog[0] ||
      null;

    const schemaProps = selectedTool?.inputSchema?.properties || {};
    const schemaReq = new Set(
      Array.isArray(selectedTool?.inputSchema?.required) ? selectedTool.inputSchema.required : []
    );

    const scopesOrder = ['read', 'write', 'high_risk', 'personal_notes', 'personal_ledger'];

    return `
      <div class="ac-mcp">
        <!-- Top 4 Expressive Bento KPI Cards -->
        <div class="ac-kpi-grid">
          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon tok">${renderKpiIconSvg('mcp_tools')}</span>
                <span class="ac-kpi-label">全站暴露工具总数</span>
              </div>
              <span class="ac-pill indigo mono">10 大业务域</span>
            </div>
            <div class="ac-kpi-val ac-tnum">${esc(String(stats.toolsTotal || toolsCatalog.length || 42))}</div>
            <div class="ac-kpi-sub">
              <span>JSON-RPC 2.0 Streamable HTTP + Stdio 桥接</span>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon req">${renderKpiIconSvg('mcp_tokens')}</span>
                <span class="ac-kpi-label">活跃分级授权令牌</span>
              </div>
              <span class="ac-pill ${stats.tokensEnabled > 0 ? 'ok' : ''}">共 ${esc(String(stats.tokensTotal ?? 0))} 枚</span>
            </div>
            <div class="ac-kpi-val ac-tnum">${esc(String(stats.tokensEnabled ?? 0))} <span style="font-size:13px;font-weight:600;color:var(--text-muted);">/ ${esc(String(stats.tokensTotal ?? 0))}</span></div>
            <div class="ac-kpi-sub">
              <span>SHA-256 摘要存储 · 支持实时增减 5 级 Scope</span>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon cache">${renderKpiIconSvg('req')}</span>
                <span class="ac-kpi-label">MCP 累计调用与成功率</span>
              </div>
              <span class="ac-pill ${okRatePct === null ? '' : okRatePct >= 90 ? 'ok' : 'warn'} mono">${okRatePct === null ? '—' : `${okRatePct}%`}</span>
            </div>
            <div class="ac-kpi-ring-row">
              <div>
                <div class="ac-kpi-val ac-tnum">${esc(fmtCompactInt(totalCalls))}</div>
                <div class="ac-kpi-sub" style="margin-top:4px;">成功 ${esc(String(okCalls))} · 异常 ${esc(String(stats.errorCalls ?? 0))}</div>
              </div>
              <svg class="ac-kpi-ring" viewBox="0 0 48 48" aria-hidden="true">
                <circle class="ac-kpi-ring-track" cx="24" cy="24" r="${ringR}"></circle>
                ${
                  okRatePct !== null && okRatePct > 0
                    ? `<circle class="ac-kpi-ring-fill ${okRatePct < 80 ? 'warn' : ''}" cx="24" cy="24" r="${ringR}" stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${ringOff.toFixed(1)}"></circle>`
                    : ''
                }
              </svg>
            </div>
          </div>

          <div class="ac-kpi-card">
            <div class="ac-kpi-top-row">
              <div class="ac-kpi-title-group">
                <span class="ac-kpi-icon amber">${renderKpiIconSvg('mcp_guard')}</span>
                <span class="ac-kpi-label">越权拦截与安全护栏</span>
              </div>
              <span class="ac-pill ${Number(stats.deniedCalls || 0) > 0 ? 'warn' : 'ok'}">${Number(stats.deniedCalls || 0) > 0 ? `${stats.deniedCalls} 次越权已拦` : '护栏就绪'}</span>
            </div>
            <div class="ac-kpi-val ac-tnum">${esc(String(stats.deniedCalls ?? 0))} <span style="font-size:13px;font-weight:600;color:var(--text-muted);">次越权拦截</span></div>
            <div class="ac-kpi-sub">
              <span>🛡️ PVE 保护 VM 双确认 · 🔒 往来账 PIN 锁</span>
            </div>
          </div>
        </div>

        ${
          mcpError
            ? `
          <div class="ac-pane" style="padding:14px 16px;border-color:var(--danger-border);flex-direction:row;align-items:center;justify-content:space-between;gap:10px;">
            <span style="color:var(--danger-text);font-size:12.5px;font-weight:600;">⚠️ ${esc(mcpError)}</span>
            <button type="button" class="ac-btn primary sm" id="acBtnMcpRetry">重试加载</button>
          </div>
        `
            : ''
        }

        <!-- One-Time Raw Token Reveal Frosted Glass Banner -->
        ${
          lastCreatedRawToken
            ? `
          <div class="ac-mcp-secret-banner">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="ac-pill ok">仅此一次可见</span>
                <strong style="font-size:13.5px;color:var(--text-primary);">🔑 令牌「${esc(lastCreatedTokenName)}」明文密钥已生成，请立即复制保存！</strong>
              </div>
              <button type="button" class="ac-btn subtle sm" id="acBtnDismissRawToken">已知晓并收起</button>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);">
              数据库仅保存不可逆 SHA-256 哈希；同时下方「🚀 12 号机 DSH 与多 Agent 一键接入向导」中的 <code>&lt;YOUR_MCP_TOKEN&gt;</code> 已自动替换为您刚生成的真实密钥，可直接一键复制完整命令！
            </div>
            <div class="ac-mcp-secret-box">
              <code class="ac-mcp-secret-val">${esc(lastCreatedRawToken)}</code>
              <button type="button" class="ac-btn primary sm" data-ac-copy="${esc(lastCreatedRawToken)}" data-ac-copy-msg="已复制一次性 MCP 明文密钥">📋 一键复制明文密钥</button>
            </div>
          </div>
        `
            : ''
        }

        <!-- Module 1: 🔑 Scoped MCP Tokens -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>🔑 模块一：分级授权令牌管理（Scoped MCP Tokens）</span>
              <span class="ac-pill">${esc(String(tokens.length))} 枚已签发</span>
            </div>
            <button type="button" class="ac-btn subtle sm" id="acBtnMcpRefresh" ${mcpLoading ? 'disabled' : ''}>
              <span class="${mcpLoading ? 'ac-spin' : ''}">↻</span>
              <span>刷新状态</span>
            </button>
          </div>

          <form id="acMcpCreateTokenForm" style="display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:16px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);">
            <div style="display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;">
              <div style="flex:1;min-width:240px;">
                <label class="ac-field-label" for="acMcpTokenName">新建令牌名称（标识接入客户端）</label>
                <input class="ac-input" id="acMcpTokenName" maxlength="64" placeholder="例如：12机 dsh-agy 巡检 / DSH Worker 运维 / Hermes 助手" value="${esc(mcpTokenName)}" />
              </div>
              <div class="ac-tpl-bar" style="padding-bottom:2px;">
                <button type="button" class="ac-tpl-chip" data-mcp-name-preset="12机 dsh-agy 只读巡检" data-mcp-preset-scopes="read">12机 dsh-agy 只读</button>
                <button type="button" class="ac-tpl-chip" data-mcp-name-preset="12机 DSH 常规运维" data-mcp-preset-scopes="read,write">12机 DSH 读写运维</button>
                <button type="button" class="ac-tpl-chip" data-mcp-name-preset="Hermes 全栈助理" data-mcp-preset-scopes="read,write,personal_notes">Hermes + 随手记</button>
              </div>
              <button type="submit" class="ac-btn primary" ${mcpCreatingToken ? 'disabled' : ''}>
                ${mcpCreatingToken ? '签发中…' : '＋ 签发 MCP 令牌'}
              </button>
            </div>

            <div class="ac-mcp-scope-grid">
              ${scopesOrder
                .map((sc) => {
                  const meta = MCP_SCOPE_META[sc];
                  const active = mcpTokenScopes.has(sc);
                  return `
                    <button type="button" class="ac-mcp-scope-card ${active ? `active ${meta.tone}` : ''}" data-mcp-new-scope="${esc(sc)}">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                        <strong style="font-size:12px;color:var(--text-primary);">${esc(meta.title)}</strong>
                        <span class="ac-pill ${active ? meta.tone : ''}">${active ? '✓ 已选' : '未选'}</span>
                      </div>
                      <div style="font-size:11px;color:var(--text-secondary);line-height:1.42;">${esc(meta.desc)}</div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </form>

          ${
            tokens.length === 0
              ? `<div style="padding:14px;text-align:center;color:var(--text-muted);font-size:12px;">尚未签发外部 MCP 令牌。输入名称并勾选权限域后点击「＋ 签发 MCP 令牌」即可生成。</div>`
              : `
              <div class="ac-mcp-token-list">
                ${tokens
                  .map((tok) => {
                    const tokScopes = new Set(Array.isArray(tok.scopes) ? tok.scopes : []);
                    const isAskingRevoke = mcpConfirmDeleteTokenId === tok.id;
                    return `
                      <div class="ac-mcp-token-row ${!tok.enabled ? 'is-disabled' : ''}">
                        <div style="display:flex;flex-direction:column;gap:5px;min-width:220px;flex:1;">
                          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                            <strong style="font-size:13px;">${esc(tok.name)}</strong>
                            <code class="ac-inline-code">${esc(tok.tokenPrefix || 'hm_mcp_****')}…</code>
                            <span class="ac-pill ${tok.enabled ? 'ok' : 'warn'}">${tok.enabled ? '启用中' : '已停用'}</span>
                            <span class="mono" style="font-size:11px;color:var(--text-muted);">调用 ${esc(String(tok.callCount ?? 0))} 次 · 最近 ${esc(tok.lastUsedAt ? fmtRelative(tok.lastUsedAt) : '从未')}</span>
                          </div>
                          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                            <span style="font-size:11px;color:var(--text-muted);">点击胶囊实时增减权限：</span>
                            ${scopesOrder
                              .map((sc) => {
                                const has = tokScopes.has(sc);
                                const tone = MCP_SCOPE_META[sc]?.tone || 'blue';
                                return `<button type="button" class="ac-mcp-scope-chip ${has ? `on ${tone}` : ''}" data-mcp-tok-scope="${esc(tok.id)}" data-scope="${esc(sc)}" title="${esc(MCP_SCOPE_META[sc]?.desc || sc)}">${has ? '✓ ' : '+ '}${esc(sc)}</button>`;
                              })
                              .join('')}
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <button type="button" class="ac-btn subtle sm" data-mcp-tok-toggle="${esc(tok.id)}" data-next-enabled="${tok.enabled ? '0' : '1'}">
                            ${tok.enabled ? '⏸ 停用' : '▶ 启用'}
                          </button>
                          ${
                            isAskingRevoke
                              ? `
                            <span class="ac-gw-del-confirm">
                              <button type="button" class="ac-btn danger sm" data-mcp-tok-del-confirm="${esc(tok.id)}">确认吊销</button>
                              <button type="button" class="ac-btn subtle sm" data-mcp-tok-del-cancel="1">取消</button>
                            </span>
                          `
                              : `<button type="button" class="ac-btn subtle sm" style="color:var(--danger-text);" data-mcp-tok-del-ask="${esc(tok.id)}">吊销删除</button>`
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
          }
        </div>

        <!-- Module 2: 🚀 12 号机 DSH & Multi-Agent Connection Guides -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>🚀 模块二：12 号机 DSH 底座与多 Agent 一键接入向导</span>
              ${
                lastCreatedRawToken
                  ? `<span class="ac-pill ok">✨ 已自动填入新令牌密钥预览</span>`
                  : `<span class="ac-pill">签发令牌后可自动替换 &lt;YOUR_MCP_TOKEN&gt;</span>`
              }
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${
                connGuides.mcpEndpoint
                  ? `<button type="button" class="ac-btn subtle sm mono" data-ac-copy="${esc(connGuides.mcpEndpoint)}" data-ac-copy-msg="已复制 MCP HTTP 端点">📋 ${esc(connGuides.mcpEndpoint)}</button>`
                  : ''
              }
            </div>
          </div>

          <div class="ac-mcp-guide-tabs" role="tablist">
            ${guidesList
              .map(
                (g) => `
              <button type="button" class="ac-mcp-guide-tab ${activeGuide?.id === g.id ? 'active' : ''}" data-mcp-guide="${esc(g.id)}">
                ${esc(g.title)}
              </button>
            `
              )
              .join('')}
          </div>

          ${
            activeGuide
              ? `
            <div style="display:flex;flex-direction:column;gap:10px;">
              ${
                activeGuide.command
                  ? `
                <div class="ac-mcp-code-wrap">
                  <div class="ac-mcp-code-head">
                    <span>终端一键注册命令 · <code class="mono">${esc(activeGuide.format || 'bash')}</code></span>
                    <button type="button" class="ac-btn primary sm" data-ac-copy="${esc(injectToken(activeGuide.command))}" data-ac-copy-msg="已复制接入命令">📋 一键复制命令</button>
                  </div>
                  <pre class="ac-mcp-code-pre">${esc(injectToken(activeGuide.command))}</pre>
                </div>
              `
                  : ''
              }

              ${
                activeGuide.streamableHttpSnippet
                  ? `
                <div class="ac-mcp-code-wrap">
                  <div class="ac-mcp-code-head">
                    <span>方案 A：Streamable HTTP 直连配置（<code>/etc/dsh-task/plugins.json</code>）</span>
                    <button type="button" class="ac-btn primary sm" data-ac-copy="${esc(injectToken(activeGuide.streamableHttpSnippet))}" data-ac-copy-msg="已复制 Streamable HTTP 配置">📋 复制 JSON</button>
                  </div>
                  <pre class="ac-mcp-code-pre">${esc(injectToken(activeGuide.streamableHttpSnippet))}</pre>
                </div>
              `
                  : ''
              }

              ${
                activeGuide.installBridgeCommand
                  ? `
                <div class="ac-mcp-code-wrap">
                  <div class="ac-mcp-code-head">
                    <span>零依赖 Stdio 防环境变量清洗桥接脚本一键安装命令</span>
                    <button type="button" class="ac-btn subtle sm" data-ac-copy="${esc(activeGuide.installBridgeCommand)}" data-ac-copy-msg="已复制桥接脚本安装命令">📋 复制安装命令</button>
                  </div>
                  <pre class="ac-mcp-code-pre">${esc(activeGuide.installBridgeCommand)}</pre>
                </div>
              `
                  : ''
              }

              ${
                activeGuide.stdioBridgeFallbackSnippet
                  ? `
                <div class="ac-mcp-code-wrap">
                  <div class="ac-mcp-code-head">
                    <span>方案 B：Stdio 防清洗桥接配置（兼容自签名证书与环境变量清洗沙箱）</span>
                    <button type="button" class="ac-btn subtle sm" data-ac-copy="${esc(injectToken(activeGuide.stdioBridgeFallbackSnippet))}" data-ac-copy-msg="已复制 Stdio 桥接配置">📋 复制 Stdio JSON</button>
                  </div>
                  <pre class="ac-mcp-code-pre">${esc(injectToken(activeGuide.stdioBridgeFallbackSnippet))}</pre>
                </div>
              `
                  : ''
              }

              ${
                activeGuide.snippet
                  ? `
                <div class="ac-mcp-code-wrap">
                  <div class="ac-mcp-code-head">
                    <span>配置文件片段 · <code class="mono">${esc(activeGuide.format || 'config')}</code></span>
                    <button type="button" class="ac-btn primary sm" data-ac-copy="${esc(injectToken(activeGuide.snippet))}" data-ac-copy-msg="已复制配置片段">📋 一键复制配置</button>
                  </div>
                  <pre class="ac-mcp-code-pre">${esc(injectToken(activeGuide.snippet))}</pre>
                </div>
              `
                  : ''
              }

              ${
                activeGuide.notes
                  ? `<div style="font-size:12px;color:var(--text-secondary);">💡 ${esc(activeGuide.notes)}</div>`
                  : ''
              }

              ${
                activeGuide.sandboxNote
                  ? `<div class="ac-mcp-sandbox-note">🛡️ <strong>12 机沙箱与网络放行必读：</strong>${esc(activeGuide.sandboxNote)}</div>`
                  : ''
              }
            </div>
          `
              : `<div style="font-size:12px;color:var(--text-muted);">正在加载接入向导…</div>`
          }
        </div>

        <!-- Module 3: 🧰 42-Tool Catalog & Live Test Console -->
        <div class="ac-mcp-workbench">
          <div class="ac-usage-card">
            <div class="ac-usage-card-head">
              <div class="ac-usage-card-title">
                <span>🧰 模块三：全站 42 工具目录浏览</span>
                <span class="ac-pill">${esc(String(filteredTools.length))} / ${esc(String(toolsCatalog.length || 42))}</span>
              </div>
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <select class="ac-input ac-compact-select" id="acMcpScopeSelect" data-native-select="true" style="height:29px;width:auto;padding:0 8px;font-size:11.5px;">
                  <option value="all" ${mcpScopeFilter === 'all' ? 'selected' : ''}>全部权限级别</option>
                  <option value="read" ${mcpScopeFilter === 'read' ? 'selected' : ''}>read · 只读 (18)</option>
                  <option value="write" ${mcpScopeFilter === 'write' ? 'selected' : ''}>write · 常规运维 (13)</option>
                  <option value="high_risk" ${mcpScopeFilter === 'high_risk' ? 'selected' : ''}>high_risk · 高危 (8)</option>
                  <option value="personal_notes" ${mcpScopeFilter === 'personal_notes' ? 'selected' : ''}>personal_notes · 随手记</option>
                  <option value="personal_ledger" ${mcpScopeFilter === 'personal_ledger' ? 'selected' : ''}>personal_ledger · 往来账</option>
                </select>
                <input class="ac-input" id="acMcpToolSearch" placeholder="搜索工具名或描述…" value="${esc(mcpToolSearch)}" style="height:29px;width:176px;font-size:12px;" />
              </div>
            </div>

            <div class="ac-mcp-domain-bar">
              ${MCP_DOMAIN_FILTERS.map((df) => {
                const cnt = df.domains
                  ? toolsCatalog.filter((t) => df.domains.includes(t.domain)).length
                  : toolsCatalog.length;
                return `
                  <button type="button" class="ac-mcp-domain-pill ${mcpDomainFilter === df.id ? 'active' : ''}" data-mcp-domain="${esc(df.id)}">
                    ${esc(df.label)} <span class="mono" style="opacity:0.72;">${cnt}</span>
                  </button>
                `;
              }).join('')}
            </div>

            ${
              filteredTools.length === 0
                ? `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:12px;">未匹配到符合筛选条件的 MCP 工具</div>`
                : `
                <div class="ac-mcp-catalog-list">
                  ${filteredTools
                    .map((t) => {
                      const scTone = MCP_SCOPE_META[t.scope]?.tone || 'blue';
                      const isSel = selectedTool?.name === t.name;
                      const reqArr = Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : [];
                      return `
                        <div class="ac-mcp-tool-card ${isSel ? 'selected' : ''}">
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                            <strong class="mono" style="font-size:12.5px;color:var(--text-primary);">${esc(t.name)}</strong>
                            <span class="ac-pill ${scTone} mono">${esc(t.scope)}</span>
                          </div>
                          <div class="ac-mcp-tool-desc">${esc(t.description || '')}</div>
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:auto;padding-top:4px;">
                            <span class="ac-pill">${esc(MCP_DOMAIN_LABELS[t.domain] || t.domain)}</span>
                            <div style="display:flex;align-items:center;gap:5px;">
                              ${reqArr.length ? `<span class="mono" style="font-size:10px;color:var(--text-muted);" title="必填参数: ${esc(reqArr.join(', '))}">必填:${reqArr.length}</span>` : ''}
                              <button type="button" class="ac-btn ${isSel ? 'primary' : 'subtle'} sm" data-mcp-pick-tool="${esc(t.name)}">⚡ 在线试跑</button>
                            </div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `
            }
          </div>

          <!-- Right Panel: Live MCP Tool Test Console -->
          <div class="ac-mcp-tester-card" id="acMcpTesterCard">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:13.5px;color:var(--text-primary);">⚡ 在线工具调试台</strong>
              ${
                selectedTool
                  ? `<span class="ac-pill ${MCP_SCOPE_META[selectedTool.scope]?.tone || 'blue'} mono">${esc(selectedTool.scope)}</span>`
                  : ''
              }
            </div>

            ${
              selectedTool
                ? `
              <div style="padding:9px 11px;border-radius:12px;background:var(--ios-surface-low);border:1px solid var(--ios-divider);display:flex;flex-direction:column;gap:4px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <code class="mono" style="font-size:13px;font-weight:700;color:var(--accent-text);">${esc(selectedTool.name)}</code>
                  <span class="ac-pill">${esc(MCP_DOMAIN_LABELS[selectedTool.domain] || selectedTool.domain)}</span>
                </div>
                <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.45;">${esc(selectedTool.description || '')}</div>
                ${
                  Object.keys(schemaProps).length
                    ? `
                  <div style="display:flex;flex-wrap:wrap;gap:4px;padding-top:3px;">
                    ${Object.entries(schemaProps)
                      .slice(0, 10)
                      .map(
                        ([pk, pdef]) =>
                          `<span class="ac-pill ${schemaReq.has(pk) ? 'warn' : ''} mono" style="font-size:10px;" title="${esc(pdef?.description || pdef?.type || '')}">${esc(pk)}${schemaReq.has(pk) ? '*' : ''}</span>`
                      )
                      .join('')}
                  </div>
                `
                    : `<div style="font-size:11px;color:var(--text-muted);">无必填参数，可直接传 <code>{}</code> 试跑</div>`
                }
              </div>

              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;">
                  <label class="ac-field-label" for="acMcpTestArgs" style="padding-bottom:0;">调用参数 JSON (arguments)</label>
                  <button type="button" class="ac-btn subtle sm" id="acBtnMcpResetArgs">重置示例参数</button>
                </div>
                <textarea class="ac-mcp-args-editor" id="acMcpTestArgs" spellcheck="false">${esc(mcpTestArgsText)}</textarea>
              </div>

              <div style="display:flex;justify-content:flex-end;gap:8px;">
                <button type="button" class="ac-btn primary" id="acBtnMcpRunTest" ${mcpTestingTool ? 'disabled' : ''}>
                  ${mcpTestingTool ? '⏳ 正在调用…' : `▶ 执行 ${esc(selectedTool.name)}`}
                </button>
              </div>

              ${
                mcpTestResult
                  ? `
                <div style="display:flex;flex-direction:column;gap:6px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="ac-pill ${mcpTestResult.ok && !mcpTestResult.isError ? 'ok' : 'danger'}">${mcpTestResult.ok && !mcpTestResult.isError ? '✓ OK' : '✕ Error / Guardrail'}</span>
                      <span class="mono" style="font-size:11.5px;color:var(--text-secondary);">${esc(mcpTestResult.toolName || '')}</span>
                    </div>
                    <span class="mono" style="font-size:11px;color:var(--text-muted);">耗时 ${esc(String(mcpTestResult.durationMs ?? 0))} ms</span>
                  </div>
                  <pre class="ac-mcp-test-output">${esc(JSON.stringify(mcpTestResult.result ?? mcpTestResult, null, 2))}</pre>
                </div>
              `
                  : ''
              }
            `
                : `<div style="font-size:12px;color:var(--text-muted);">请从左侧工具目录选择任意工具进行在线试跑</div>`
            }
          </div>
        </div>

        <!-- Bottom: Real-Time MCP Call Audit Table -->
        <div class="ac-usage-card">
          <div class="ac-usage-card-head">
            <div class="ac-usage-card-title">
              <span>📜 MCP 实时调用审计流（recentCalls）</span>
              <span class="ac-pill">${esc(String(recentCalls.length))} 条近期记录</span>
            </div>
            <span style="font-size:11.5px;color:var(--text-muted);">敏感密钥与二级密码 PIN 已在网关层强制脱敏，绝不落盘</span>
          </div>

          <div class="ac-table-wrap">
            <table class="ac-model-table">
              <thead>
                <tr>
                  <th>时间 (东八区)</th>
                  <th>调用端令牌</th>
                  <th>工具名称</th>
                  <th>所需权限域</th>
                  <th>状态</th>
                  <th>耗时</th>
                  <th>脱敏参数摘要 / 拦截原因</th>
                </tr>
              </thead>
              <tbody>
                ${
                  recentCalls.length === 0
                    ? `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:20px;">暂无 MCP 调用审计记录，可在上方调试台点击「▶ 执行」立即验证</td></tr>`
                    : recentCalls
                        .slice(0, 50)
                        .map((c) => {
                          const stTone =
                            c.status === 'ok'
                              ? 'ok'
                              : c.status === 'denied'
                                ? 'warn'
                                : 'danger';
                          const scTone = MCP_SCOPE_META[c.scopeRequired]?.tone || 'blue';
                          return `
                            <tr>
                              <td class="mono" style="white-space:nowrap;font-size:11.5px;">${esc(fmtShanghaiDateTime(c.createdAt))}</td>
                              <td style="white-space:nowrap;font-weight:600;">${esc(c.tokenName || '管理台在线试跑')}</td>
                              <td class="mono" style="white-space:nowrap;">${esc(c.toolName || '')}</td>
                              <td><span class="ac-pill ${scTone} mono">${esc(c.scopeRequired || 'read')}</span></td>
                              <td><span class="ac-pill ${stTone} mono">${esc(c.status || 'ok')}</span></td>
                              <td class="mono ac-tnum" style="white-space:nowrap;">${esc(String(c.durationMs ?? 0))} ms</td>
                              <td class="mono" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:${c.error ? 'var(--danger-text)' : 'var(--text-secondary)'};" title="${esc(c.error ? `${c.argsSummary || ''} | ${c.error}` : c.argsSummary || '{}')}">
                                ${esc(c.error ? `${c.argsSummary || '{}'} · ⚠️ ${c.error}` : c.argsSummary || '{}')}
                              </td>
                            </tr>
                          `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function insertAtText(handle) {
    const matched = findRoleByHandle(handle);
    if (matched) {
      if (!selectedMentionRoleIds.includes(matched.id)) {
        selectedMentionRoleIds = [...selectedMentionRoleIds, matched.id];
      }
    } else {
      const curVal = composerText.trim();
      composerText = curVal ? `${curVal} ${handle} ` : `${handle} `;
    }
    mentionOpen = false;
    skillMenuOpen = false;
    render({ preserveFocus: false });
    const ta = document.getElementById('acComposer');
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  function applyMentionChoice(handle) {
    const matched = findRoleByHandle(handle);
    if (matched) {
      if (!selectedMentionRoleIds.includes(matched.id)) {
        selectedMentionRoleIds = [...selectedMentionRoleIds, matched.id];
      }
      composerText = composerText.replace(/(^|\s)@[^\s@]*$/, '$1');
    } else {
      const replaced = composerText.replace(/@[^\s@]*$/, `${handle} `);
      composerText = replaced === composerText ? `${composerText} ${handle} ` : replaced;
    }
    mentionOpen = false;
    skillMenuOpen = false;
    render({ preserveFocus: false });
    const ta = document.getElementById('acComposer');
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  function applySkillChoice(skillId) {
    const sk = COMPOSER_SKILLS.find((x) => x.id === skillId);
    if (!sk) return;
    if (!selectedSkillIds.includes(sk.id)) {
      selectedSkillIds = [...selectedSkillIds, sk.id];
    }
    composerText = composerText.replace(/(^|\s)\/[^\s/]*$/, '$1');
    if (sk.teamEgm) {
      const curRoom = activeRoom();
      const inAssistant = isAssistantRoom(curRoom) || activeRoomId === ASSISTANT_ROOM_ID;
      if (inAssistant) forceSpawnChannel = true;
      else teamEgmMode = true;
    }
    skillMenuOpen = false;
    mentionOpen = false;
    render({ preserveFocus: false });
    const ta = document.getElementById('acComposer');
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  function bindEvents() {
    hostEl.querySelectorAll('[data-settings-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSec = btn.getAttribute('data-settings-sec') || 'all';
        settingsSection = ['dsh', 'mcp', 'all'].includes(nextSec) ? nextSec : 'all';
        if ((settingsSection === 'mcp' || settingsSection === 'all') && !mcpData && !mcpLoading) {
          fetchMcpOverview();
        }
        render({ preserveFocus: false });
      });
    });

    hostEl.querySelectorAll('[data-toggle-role-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-toggle-role-avatar') || '';
        openRoleAvatarPickerId = openRoleAvatarPickerId === rid ? '' : rid;
        inlineAvatarGroup = '全部';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-inline-avatar-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        inlineAvatarGroup = btn.getAttribute('data-inline-avatar-group') || '全部';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-save-role-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-target-role') || '';
        const avVal = btn.getAttribute('data-save-role-avatar') || '';
        handleChangeRoleAvatar(rid, avVal);
      });
    });

    // Tab 2: ⏰ 定时任务 delegated events
    hostEl.querySelectorAll('[data-sched-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        schedEngineFilter = btn.getAttribute('data-sched-filter') || 'all';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelector('#acBtnSchedRefresh')?.addEventListener('click', () => fetchSchedules());
    hostEl.querySelector('#acBtnSchedRetry')?.addEventListener('click', () => fetchSchedules());

    hostEl.querySelector('#acBtnSchedToggleForm')?.addEventListener('click', () => {
      if (schedFormMode === 'add' || schedFormMode === 'edit') {
        resetSchedForm();
      } else {
        resetSchedForm();
        schedFormMode = 'add';
      }
      render();
    });

    hostEl.querySelector('#acBtnSchedCancelTop')?.addEventListener('click', () => {
      resetSchedForm();
      render();
    });
    hostEl.querySelector('#acBtnSchedCancelBottom')?.addEventListener('click', () => {
      resetSchedForm();
      render();
    });

    hostEl.querySelectorAll('[data-go-studio]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (typeof ctx?.navigate === 'function') {
          ctx.navigate('agent-settings', { section: 'dsh' });
        }
      });
    });

    hostEl.querySelectorAll('[data-sched-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncSchedDraftFromDom();
        const tpl = SCHED_TEMPLATES.find((t) => t.id === btn.getAttribute('data-sched-tpl'));
        if (!tpl) return;
        schedFormDraft = {
          ...schedFormDraft,
          engine: tpl.engine,
          name: tpl.name,
          goal: tpl.goal,
          scheduleType: tpl.scheduleType || schedFormDraft.scheduleType || 'daily',
          freq: tpl.freq || tpl.scheduleType || 'daily',
          kind: tpl.kind || 'custom',
          cronExpr: tpl.cronExpr || schedFormDraft.cronExpr || '*/30 * * * *',
          time: tpl.time || schedFormDraft.time || '09:00',
          weekday: tpl.weekday !== undefined ? String(tpl.weekday) : schedFormDraft.weekday,
          targetType: tpl.targetType || schedFormDraft.targetType || 'room_message',
          roleId: tpl.roleId || schedFormDraft.roleId || 'chief',
          effort: tpl.effort || 'medium',
        };
        render();
      });
    });

    hostEl.querySelectorAll('[data-sched-engine]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        syncSchedDraftFromDom();
        const nextEng = btn.getAttribute('data-sched-engine') === 'dsh' ? 'dsh' : 'local';
        schedFormDraft.engine = nextEng;
        if (nextEng === 'dsh' && !['daily', 'weekdays', 'weekly', 'once'].includes(schedFormDraft.freq)) {
          schedFormDraft.freq = ['daily', 'weekdays', 'weekly', 'once'].includes(schedFormDraft.scheduleType)
            ? schedFormDraft.scheduleType
            : 'daily';
        }
        if (nextEng === 'dsh' && !schedFormDraft.model) {
          schedFormDraft.model = config?.defaultAcpModel || models[0]?.id || 'antigravity/gemini-4-neon';
        }
        render();
      });
    });

    const schedFormEl = hostEl.querySelector('#acSchedForm');
    if (schedFormEl) {
      const liveTextFields = [
        ['name', '#acSchedName'],
        ['goal', '#acSchedGoal'],
        ['cronExpr', '#acSchedCron'],
        ['intervalMinutes', '#acSchedInterval'],
        ['time', '#acSchedTime'],
        ['date', '#acSchedDate'],
        ['weekday', '#acSchedWeekday'],
        ['roomId', '#acSchedRoomId'],
        ['roleId', '#acSchedRoleId'],
        ['model', '#acSchedModel'],
        ['effort', '#acSchedEffort'],
      ];
      for (const [k, sel] of liveTextFields) {
        const el = schedFormEl.querySelector(sel);
        if (!el) continue;
        const onUpd = (e) => {
          schedFormDraft[k] = e.target.value;
        };
        el.addEventListener('input', onUpd);
        el.addEventListener('change', onUpd);
      }
      schedFormEl.querySelector('#acSchedEnabled')?.addEventListener('change', (e) => {
        schedFormDraft.enabled = Boolean(e.target.checked);
      });
      schedFormEl.querySelector('#acSchedType')?.addEventListener('change', (e) => {
        syncSchedDraftFromDom();
        if (schedFormDraft.engine === 'dsh') {
          schedFormDraft.freq = e.target.value;
        } else {
          schedFormDraft.scheduleType = e.target.value;
        }
        render();
      });
      schedFormEl.querySelector('#acSchedTargetType')?.addEventListener('change', (e) => {
        syncSchedDraftFromDom();
        schedFormDraft.targetType = e.target.value;
        render();
      });
      schedFormEl.querySelector('#acSchedKind')?.addEventListener('change', (e) => {
        syncSchedDraftFromDom();
        schedFormDraft.kind = e.target.value;
        render();
      });
      schedFormEl.addEventListener('submit', (e) => {
        e.preventDefault();
        handleSubmitScheduleForm();
      });
    }

    hostEl.querySelectorAll('[data-sched-run]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleRunScheduleNow(
          btn.getAttribute('data-sched-run'),
          btn.getAttribute('data-sched-engine') || 'local'
        );
      });
    });

    hostEl.querySelectorAll('[data-sched-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleToggleSchedule(
          btn.getAttribute('data-sched-toggle'),
          btn.getAttribute('data-sched-engine') || 'local',
          btn.getAttribute('data-sched-next-enabled') === '1'
        );
      });
    });

    hostEl.querySelectorAll('[data-sched-runs]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sched-runs');
        const eng = btn.getAttribute('data-sched-engine') || 'local';
        const key = `${eng}:${id}`;
        if (schedExpandedRunsKey === key) {
          schedExpandedRunsKey = '';
          render({ preserveFocus: true });
        } else {
          schedExpandedRunsKey = key;
          fetchScheduleRuns(id, eng);
        }
      });
    });

    hostEl.querySelectorAll('[data-sched-runs-refresh]').forEach((btn) => {
      btn.addEventListener('click', () => {
        fetchScheduleRuns(
          btn.getAttribute('data-sched-runs-refresh'),
          btn.getAttribute('data-sched-engine') || 'local'
        );
      });
    });

    hostEl.querySelectorAll('[data-sched-run-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleScheduleRunDetail(
          btn.getAttribute('data-sched-run-detail'),
          btn.getAttribute('data-sched-engine') || 'local'
        );
      });
    });

    hostEl.querySelectorAll('[data-sched-jump-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        jumpToScheduledRoomMessage(
          btn.getAttribute('data-sched-jump-room'),
          btn.getAttribute('data-sched-jump-msg') || ''
        );
      });
    });

    hostEl.querySelectorAll('[data-sched-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sched-edit');
        const eng = btn.getAttribute('data-sched-engine') || 'local';
        const item = (schedulesData?.items || []).find((x) => x.id === id && x.engine === eng);
        if (!item) return;
        schedFormMode = 'edit';
        schedFormEditingId = item.id;
        schedFormDraft = {
          engine: item.engine === 'dsh' ? 'dsh' : 'local',
          name: item.name || '',
          goal: item.goal || '',
          scheduleType: item.scheduleType || item.freq || 'daily',
          freq: item.freq || item.scheduleType || 'daily',
          kind: item.kind || 'custom',
          cronExpr: item.cronExpr || '*/30 * * * *',
          intervalMinutes: String(item.intervalMinutes || 30),
          time: item.time || item.timeHm || '09:00',
          date: item.date || tomorrowShanghaiYmd(),
          weekday: String(item.weekday ?? 1),
          targetType: item.targetType && item.targetType !== 'dsh_desk' ? item.targetType : 'room_message',
          roomId: item.roomId || activeRoomId || rooms[0]?.id || '',
          roleId: item.roleId || 'chief',
          model: item.model || '',
          effort: item.effort || 'medium',
          enabled: Boolean(item.enabled),
        };
        render();
        const cont = hostEl.querySelector('.ac-schedules');
        if (cont) cont.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    hostEl.querySelectorAll('[data-sched-del-ask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        schedConfirmDeleteKey = btn.getAttribute('data-sched-del-ask') || '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-sched-del-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        schedConfirmDeleteKey = '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-sched-del-confirm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleDeleteSchedule(
          btn.getAttribute('data-sched-del-confirm'),
          btn.getAttribute('data-sched-engine') || 'local'
        );
      });
    });

    // Tab 4: 🔌 MCP 底座接入 delegated events
    hostEl.querySelector('#acBtnMcpRefresh')?.addEventListener('click', () => fetchMcpOverview());
    hostEl.querySelector('#acBtnMcpRetry')?.addEventListener('click', () => fetchMcpOverview());

    hostEl.querySelector('#acBtnDismissRawToken')?.addEventListener('click', () => {
      lastCreatedRawToken = '';
      lastCreatedTokenName = '';
      render({ preserveFocus: true });
    });

    const mcpNameInput = hostEl.querySelector('#acMcpTokenName');
    if (mcpNameInput) {
      mcpNameInput.addEventListener('input', (e) => {
        mcpTokenName = e.target.value;
      });
    }

    hostEl.querySelectorAll('[data-mcp-name-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mcpTokenName = btn.getAttribute('data-mcp-name-preset') || '';
        const rawSc = btn.getAttribute('data-mcp-preset-scopes') || 'read';
        mcpTokenScopes = new Set(rawSc.split(',').filter(Boolean));
        render();
      });
    });

    hostEl.querySelectorAll('[data-mcp-new-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = btn.getAttribute('data-mcp-new-scope');
        if (!sc) return;
        if (mcpTokenScopes.has(sc)) {
          if (mcpTokenScopes.size <= 1) {
            toast('至少需保留 1 个授权权限域', 'warn');
            return;
          }
          mcpTokenScopes.delete(sc);
        } else {
          mcpTokenScopes.add(sc);
        }
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelector('#acMcpCreateTokenForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleCreateMcpToken();
    });

    hostEl.querySelectorAll('[data-mcp-tok-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tokId = btn.getAttribute('data-mcp-tok-scope');
        const sc = btn.getAttribute('data-scope');
        const tok = (mcpData?.tokens || []).find((t) => t.id === tokId);
        if (!tok || !sc) return;
        const set = new Set(Array.isArray(tok.scopes) ? tok.scopes : []);
        if (set.has(sc)) {
          if (set.size <= 1) {
            toast('每个令牌至少需保留 1 个权限域（如 read）', 'warn');
            return;
          }
          set.delete(sc);
        } else {
          set.add(sc);
        }
        handleUpdateMcpToken(tokId, { scopes: Array.from(set) }, `已更新令牌「${tok.name}」权限范围`);
      });
    });

    hostEl.querySelectorAll('[data-mcp-tok-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tokId = btn.getAttribute('data-mcp-tok-toggle');
        const nextEn = btn.getAttribute('data-next-enabled') === '1';
        handleUpdateMcpToken(tokId, { enabled: nextEn }, nextEn ? '已启用该 MCP 令牌' : '已停用该 MCP 令牌');
      });
    });

    hostEl.querySelectorAll('[data-mcp-tok-del-ask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mcpConfirmDeleteTokenId = btn.getAttribute('data-mcp-tok-del-ask') || '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-mcp-tok-del-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mcpConfirmDeleteTokenId = '';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-mcp-tok-del-confirm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleDeleteMcpToken(btn.getAttribute('data-mcp-tok-del-confirm'));
      });
    });

    hostEl.querySelectorAll('[data-mcp-guide]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mcpActiveGuideId = btn.getAttribute('data-mcp-guide') || 'dsh-agy';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-mcp-domain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mcpDomainFilter = btn.getAttribute('data-mcp-domain') || 'all';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelector('#acMcpScopeSelect')?.addEventListener('change', (e) => {
      mcpScopeFilter = e.target.value || 'all';
      render({ preserveFocus: true });
    });

    hostEl.querySelector('#acMcpToolSearch')?.addEventListener('input', (e) => {
      mcpToolSearch = e.target.value;
      render({ preserveFocus: true });
    });

    hostEl.querySelectorAll('[data-mcp-pick-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tName = btn.getAttribute('data-mcp-pick-tool');
        const tool = (mcpData?.toolsCatalog || []).find((t) => t.name === tName);
        if (!tool) return;
        mcpSelectedToolName = tool.name;
        mcpTestArgsText = buildSampleMcpArgs(tool);
        mcpTestResult = null;
        render({ preserveFocus: false });
        if (window.innerWidth <= 1060) {
          hostEl.querySelector('#acMcpTesterCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    });

    const mcpArgsEl = hostEl.querySelector('#acMcpTestArgs');
    if (mcpArgsEl) {
      mcpArgsEl.addEventListener('input', (e) => {
        mcpTestArgsText = e.target.value;
      });
    }

    hostEl.querySelector('#acBtnMcpResetArgs')?.addEventListener('click', () => {
      const tool = (mcpData?.toolsCatalog || []).find((t) => t.name === mcpSelectedToolName);
      if (tool) {
        mcpTestArgsText = buildSampleMcpArgs(tool);
        render({ preserveFocus: false });
      }
    });

    hostEl.querySelector('#acBtnMcpRunTest')?.addEventListener('click', handleRunMcpTestTool);

    // Usage & Quota tab events
    hostEl.querySelectorAll('[data-usage-days]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.getAttribute('data-usage-days') || 7);
        if (d !== usageDays) fetchUsage({ days: d });
      });
    });

    hostEl.querySelectorAll('[data-usage-family]').forEach((btn) => {
      btn.addEventListener('click', () => {
        usageFamilyFilter = btn.getAttribute('data-usage-family') || 'all';
        render();
      });
    });

    hostEl.querySelectorAll('[data-trend-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        usageTrendMode = btn.getAttribute('data-trend-mode') || 'combo';
        render();
      });
    });

    // Interactive Trend Chart Hover Focus & Floating Glass Tooltip (delegated)
    const trendStage = hostEl.querySelector('#acTrendStage');
    const trendSvg = hostEl.querySelector('#acTrendSvg');
    const trendTip = hostEl.querySelector('#acTrendTooltip');
    const dailyRows = Array.isArray(usageData?.gatewayUsage?.daily) ? usageData.gatewayUsage.daily : [];
    if (trendStage && trendSvg && trendTip && dailyRows.length) {
      const clearTrendFocus = () => {
        trendSvg.classList.remove('is-focusing');
        trendSvg.querySelectorAll('.ac-day-group.is-active').forEach((g) => g.classList.remove('is-active'));
        trendTip.classList.remove('visible');
      };
      trendStage.addEventListener('pointermove', (e) => {
        const grp = e.target?.closest?.('[data-day-idx]');
        if (!grp) return;
        const idx = Number(grp.getAttribute('data-day-idx'));
        const row = dailyRows[idx];
        if (!row) return;
        trendSvg.classList.add('is-focusing');
        trendSvg.querySelectorAll('.ac-day-group.is-active').forEach((g) => {
          if (g !== grp) g.classList.remove('is-active');
        });
        grp.classList.add('is-active');

        const stageRect = trendStage.getBoundingClientRect();
        const relX = Math.max(110, Math.min(stageRect.width - 110, e.clientX - stageRect.left));
        trendTip.style.left = `${relX}px`;
        trendTip.innerHTML = `
          <div style="font-weight:700;color:var(--text-primary);margin-bottom:2px;" class="mono">${esc(row.date || '')}</div>
          <div class="ac-chart-tt-row"><span>总 Token</span><strong>${esc(fmtCompactInt(row.totalTokens || 0))}</strong></div>
          <div class="ac-chart-tt-row"><span>输入 / 输出</span><strong>${esc(fmtTokens(row.inputTokens || 0))} / ${esc(fmtTokens(row.outputTokens || 0))}</strong></div>
          <div class="ac-chart-tt-row"><span>缓存读取</span><strong>${esc(fmtTokens(row.cacheReadTokens || 0))} (${esc(fmtHitRate(row.cacheHitRate))})</strong></div>
          <div class="ac-chart-tt-row"><span>请求数</span><strong>${esc(fmtCompactInt(row.requests || 0))} 次</strong></div>
        `;
        trendTip.classList.add('visible');
      });
      trendStage.addEventListener('pointerleave', clearTrendFocus);
    }

    // Interactive Role Donut Hover Highlight (delegated)
    const donutCard = hostEl.querySelector('#acRoleDonutCard');
    const donutSvg = hostEl.querySelector('#acRoleDonutSvg');
    if (donutCard && donutSvg) {
      const centerBox = donutCard.querySelector('.ac-donut-center');
      const valEl = donutCard.querySelector('#acDonutCenterVal');
      const nameEl = donutCard.querySelector('#acDonutCenterName');
      const subEl = donutCard.querySelector('#acDonutCenterSub');
      const resetDonut = () => {
        donutSvg.classList.remove('is-focusing');
        donutCard.querySelectorAll('[data-role-idx].is-active').forEach((el) => el.classList.remove('is-active'));
        if (centerBox && valEl && nameEl && subEl) {
          valEl.textContent = centerBox.getAttribute('data-default-val') || '';
          nameEl.textContent = centerBox.getAttribute('data-default-name') || '';
          subEl.textContent = centerBox.getAttribute('data-default-sub') || '';
        }
      };
      donutCard.addEventListener('pointerover', (e) => {
        const hit = e.target?.closest?.('[data-role-idx]');
        if (!hit) return;
        const idx = hit.getAttribute('data-role-idx');
        const rowEl = donutCard.querySelector(`.ac-role-usage-row[data-role-idx="${CSS.escape(idx)}"]`);
        donutSvg.classList.add('is-focusing');
        donutCard.querySelectorAll('[data-role-idx]').forEach((el) => {
          el.classList.toggle('is-active', el.getAttribute('data-role-idx') === idx);
        });
        if (rowEl && valEl && nameEl && subEl) {
          valEl.textContent = rowEl.getAttribute('data-role-pct') || '';
          nameEl.textContent = rowEl.getAttribute('data-role-name') || '';
          subEl.textContent = `~${rowEl.getAttribute('data-role-tok') || '0'} tok`;
        }
      });
      donutCard.addEventListener('pointerleave', resetDonut);
    }

    // Gateway Bidirectional Model Management Events
    hostEl.querySelector('#acBtnSyncGwModels')?.addEventListener('click', () => handleSyncGatewayModels({ showToast: true }));
    hostEl.querySelector('#acBtnInlineSaveGwKey')?.addEventListener('click', handleInlineSaveGatewayKey);

    hostEl.querySelector('#acBtnToggleAddGwModel')?.addEventListener('click', () => {
      if (gwFormMode === 'add') {
        resetGwForm();
      } else {
        resetGwForm();
        gwFormMode = 'add';
      }
      render();
    });

    hostEl.querySelector('#acBtnGwFormCancel')?.addEventListener('click', () => {
      resetGwForm();
      render();
    });
    hostEl.querySelector('#acBtnGwFormCancel2')?.addEventListener('click', () => {
      resetGwForm();
      render();
    });

    hostEl.querySelector('#acBtnGwAdvToggle')?.addEventListener('click', () => {
      syncGwDraftFromDom();
      gwFormAdvancedTouched = true;
      gwFormAdvancedOpen = !gwFormAdvancedOpen;
      render();
    });

    const gwFormEl = hostEl.querySelector('#acGwModelForm');
    if (gwFormEl) {
      const gwFieldBindings = [
        ['modelName', '#acGwModelName', false],
        ['providerModel', '#acGwProviderModel', false],
        ['apiBase', '#acGwApiBase', false],
        ['apiKey', '#acGwApiKey', false],
        ['customLlmProvider', '#acGwCustomProvider', true],
        ['rpm', '#acGwRpm', true],
        ['tpm', '#acGwTpm', true],
        ['timeout', '#acGwTimeout', true],
        ['baseModel', '#acGwBaseModel', true],
      ];
      for (const [draftKey, selector, isAdv] of gwFieldBindings) {
        const inputEl = gwFormEl.querySelector(selector);
        if (!inputEl) continue;
        const onFieldUpdate = (e) => {
          gwFormDraft[draftKey] = e.target.value;
          if (isAdv) gwFormAdvancedTouched = true;
        };
        inputEl.addEventListener('input', onFieldUpdate);
        inputEl.addEventListener('change', onFieldUpdate);
      }
    }

    hostEl.querySelectorAll('[data-gw-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tplId = btn.getAttribute('data-gw-tpl');
        const tpl = GW_MODEL_TEMPLATES.find((t) => t.id === tplId);
        if (!tpl) return;
        gwFormDraft = {
          ...gwFormDraft,
          modelName: tpl.modelName,
          providerModel: tpl.providerModel,
          apiBase: tpl.apiBase,
          customLlmProvider: tpl.customLlmProvider,
        };
        render();
      });
    });

    hostEl.querySelector('#acGwModelForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleSubmitGwModelForm();
    });

    hostEl.querySelectorAll('[data-gw-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-gw-edit');
        const gm = (usageData?.gatewayModels?.models || []).find((x) => x.id === id);
        if (!gm) return;
        gwFormMode = 'edit';
        gwFormEditingId = gm.id;
        gwFormAdvancedOpen = Boolean(gm.customLlmProvider || gm.rpm || gm.tpm || gm.timeout || gm.baseModel);
        gwFormAdvancedTouched = false;
        gwFormDraft = {
          modelName: gm.modelName || '',
          providerModel: gm.providerModel || '',
          apiBase: gm.apiBase || '',
          apiKey: '',
          customLlmProvider: gm.customLlmProvider || '',
          rpm: gm.rpm != null ? String(gm.rpm) : '',
          tpm: gm.tpm != null ? String(gm.tpm) : '',
          timeout: gm.timeout != null ? String(gm.timeout) : '',
          baseModel: gm.baseModel || '',
        };
        render();
      });
    });

    hostEl.querySelectorAll('[data-gw-clone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-gw-clone');
        const gm = (usageData?.gatewayModels?.models || []).find((x) => x.id === id);
        if (!gm) return;
        gwFormMode = 'add';
        gwFormEditingId = '';
        gwFormAdvancedOpen = Boolean(gm.customLlmProvider || gm.rpm || gm.tpm || gm.timeout || gm.baseModel);
        gwFormAdvancedTouched = gwFormAdvancedOpen;
        gwFormDraft = {
          modelName: `${gm.modelName}-copy`,
          providerModel: gm.providerModel || '',
          apiBase: gm.apiBase || '',
          apiKey: '',
          customLlmProvider: gm.customLlmProvider || '',
          rpm: gm.rpm != null ? String(gm.rpm) : '',
          tpm: gm.tpm != null ? String(gm.tpm) : '',
          timeout: gm.timeout != null ? String(gm.timeout) : '',
          baseModel: gm.baseModel || '',
        };
        render();
      });
    });

    hostEl.querySelectorAll('[data-gw-block]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-gw-block');
        const nextBlocked = btn.getAttribute('data-gw-next-blocked') === '1';
        handleToggleGwModelBlock(id, nextBlocked);
      });
    });

    hostEl.querySelectorAll('[data-gw-delete-ask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gwConfirmDeleteId = btn.getAttribute('data-gw-delete-ask') || '';
        render();
      });
    });

    hostEl.querySelectorAll('[data-gw-delete-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gwConfirmDeleteId = '';
        render();
      });
    });

    hostEl.querySelectorAll('[data-gw-delete-confirm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleDeleteGwModel(btn.getAttribute('data-gw-delete-confirm'));
      });
    });

    hostEl.querySelector('#acBtnUsageRefresh')?.addEventListener('click', () => fetchUsage({ days: usageDays }));
    hostEl.querySelector('#acBtnProbeGateway')?.addEventListener('click', handleProbeGateway);
    hostEl.querySelector('#acBtnRefreshGeminiQuota')?.addEventListener('click', handleRefreshGeminiQuota);

    hostEl.querySelectorAll('[data-set-default-model]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const model = btn.getAttribute('data-set-default-model');
        if (model) handleSetModelBinding({ model });
      });
    });

    hostEl.querySelectorAll('[data-bind-role-model]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const roleId = e.target.value;
        const model = sel.getAttribute('data-bind-role-model');
        if (roleId && model) {
          handleSetModelBinding({ model, roleId });
        }
      });
    });

    hostEl.querySelectorAll('[data-resume-quota]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.getAttribute('data-resume-quota');
        if (tid) handleResumeQuotaTask(tid);
      });
    });

    hostEl.querySelectorAll('[data-switch-model-msg]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const msgId = sel.getAttribute('data-switch-model-msg');
        const model = e.target.value;
        if (msgId && model) handleSwitchMessageModel(msgId, { model });
      });
    });

    hostEl.querySelectorAll('[data-switch-thought-msg]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const msgId = sel.getAttribute('data-switch-thought-msg');
        const thoughtLevel = e.target.value;
        if (msgId && thoughtLevel) handleSwitchMessageModel(msgId, { thoughtLevel });
      });
    });

    hostEl.querySelector('#acBtnConnConfig')?.addEventListener('click', () => {
      if (typeof ctx?.navigate === 'function') {
        ctx.navigate('agent-settings', { section: 'dsh' });
      }
    });

    hostEl.querySelector('#acBtnNewRoom')?.addEventListener('click', openCreateRoomModal);
    hostEl.querySelector('#acBtnNewRole')?.addEventListener('click', openCreateRoleModal);
    hostEl.querySelector('#acBtnStudioAddRole')?.addEventListener('click', openCreateRoleModal);

    // Channel header inline rename, pin & archive bindings
    const startHeaderChannelRename = () => {
      const rm = activeRoom();
      if (!rm || isAssistantRoom(rm)) return;
      editingHeaderRoomId = rm.id;
      editingHeaderDraftName = rm.name || '';
      render({ preserveFocus: false });
      const inp = hostEl.querySelector('#acChannelTitleInput');
      if (inp) {
        inp.focus();
        inp.select();
      }
    };

    hostEl.querySelector('#acChannelTitleText')?.addEventListener('click', startHeaderChannelRename);
    hostEl.querySelector('#acBtnRenameChannel')?.addEventListener('click', startHeaderChannelRename);

    const headerTitleInput = hostEl.querySelector('#acChannelTitleInput');
    if (headerTitleInput) {
      let headerCommitted = false;
      const commitHeaderRename = () => {
        if (headerCommitted) return;
        headerCommitted = true;
        const rm = activeRoom();
        const nextName = headerTitleInput.value.trim();
        if (!rm || !nextName || nextName === rm.name) {
          editingHeaderRoomId = '';
          editingHeaderDraftName = '';
          render({ preserveFocus: false });
          return;
        }
        handlePatchRoom(rm.id, { name: nextName }, `已将频道重命名为 #${nextName}`);
      };
      headerTitleInput.addEventListener('input', (e) => {
        editingHeaderDraftName = e.target.value;
      });
      headerTitleInput.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commitHeaderRename();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          headerCommitted = true;
          editingHeaderRoomId = '';
          editingHeaderDraftName = '';
          render({ preserveFocus: false });
        }
      });
      headerTitleInput.addEventListener('blur', () => {
        commitHeaderRename();
      });
    }

    hostEl.querySelector('#acBtnPinChannel')?.addEventListener('click', () => {
      const rm = activeRoom();
      if (!rm || isAssistantRoom(rm)) return;
      const nextPinned = !rm.pinned;
      handlePatchRoom(
        rm.id,
        { pinned: nextPinned },
        nextPinned ? `已置顶频道 #${rm.name}` : `已取消置顶 #${rm.name}`
      );
    });

    hostEl.querySelector('#acBtnArchiveChannel')?.addEventListener('click', () => {
      const rm = activeRoom();
      if (!rm || isAssistantRoom(rm)) return;
      const nextArchived = !rm.archived;
      handlePatchRoom(
        rm.id,
        { archived: nextArchived },
        nextArchived ? `已归档频道 #${rm.name}` : `已恢复频道 #${rm.name}`
      );
    });

    // Assistant main header & composer forceSpawnChannel bindings
    hostEl.querySelector('#acBtnSpawnChannel')?.addEventListener('click', () => {
      if (composerText.trim()) {
        forceSpawnChannel = true;
        handleSend();
        return;
      }
      forceSpawnChannel = !forceSpawnChannel;
      toast(
        forceSpawnChannel
          ? '已开启「派生多角色 #频道」：输入复杂需求发送后将自动拉起新 #频道协同'
          : '已恢复由主助理小黑自动判断是否新建 #频道',
        'info'
      );
      render({ preserveFocus: false });
      hostEl.querySelector('#acComposer')?.focus();
    });

    hostEl.querySelector('#acBtnForceSpawnComposer')?.addEventListener('click', () => {
      forceSpawnChannel = !forceSpawnChannel;
      render({ preserveFocus: false });
      hostEl.querySelector('#acComposer')?.focus();
    });

    // Spawned channel card interactions (inline rename + jump into #channel)
    hostEl.querySelectorAll('[data-enter-spawn-channel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-enter-spawn-channel') || '';
        if (targetId) {
          selectChannelInPlace(targetId);
        }
      });
    });

    const openSpawnCardRename = (cardKey, curName) => {
      if (!cardKey) return;
      editingSpawnCardKey = cardKey;
      editingSpawnDraftName = curName || '';
      render({ preserveFocus: false });
      const inp = hostEl.querySelector(`[data-spawn-card-key="${CSS.escape(cardKey)}"][data-spawn-rename-input]`);
      if (inp) {
        inp.focus();
        inp.select();
      }
    };

    hostEl.querySelectorAll('[data-spawn-rename-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openSpawnCardRename(
          btn.getAttribute('data-spawn-card-key') || '',
          btn.getAttribute('data-spawn-cur-name') || ''
        );
      });
    });

    hostEl.querySelectorAll('[data-spawn-title-dbl]').forEach((el) => {
      el.addEventListener('dblclick', () => {
        openSpawnCardRename(
          el.getAttribute('data-spawn-card-key') || '',
          el.getAttribute('data-spawn-cur-name') || ''
        );
      });
    });

    hostEl.querySelectorAll('[data-spawn-rename-input]').forEach((inp) => {
      let cardCommitted = false;
      const roomId = inp.getAttribute('data-spawn-rename-input') || '';
      const commitCardRename = () => {
        if (cardCommitted) return;
        cardCommitted = true;
        const nextName = inp.value.trim();
        const curRoom = rooms.find((r) => r.id === roomId);
        if (!roomId || !nextName || (curRoom && curRoom.name === nextName)) {
          editingSpawnCardKey = '';
          editingSpawnDraftName = '';
          render({ preserveFocus: false });
          return;
        }
        handlePatchRoom(roomId, { name: nextName }, `已将协同频道改名为 #${nextName}`);
      };
      inp.addEventListener('input', (e) => {
        editingSpawnDraftName = e.target.value;
      });
      inp.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commitCardRename();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cardCommitted = true;
          editingSpawnCardKey = '';
          editingSpawnDraftName = '';
          render({ preserveFocus: false });
        }
      });
      inp.addEventListener('blur', () => {
        commitCardRename();
      });
    });

    hostEl.querySelector('#acBtnToggleRight')?.addEventListener('click', () => {
      inspectorCollapsed = !inspectorCollapsed;
      render({ preserveFocus: true });
    });

    hostEl.querySelectorAll('[data-right-tab], [data-rt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        rightTab = btn.getAttribute('data-right-tab') || btn.getAttribute('data-rt') || 'tasks';
        render({ preserveFocus: true });
      });
    });

    hostEl.querySelectorAll('[data-open-role-detail]').forEach((card) => {
      const openDetail = () => {
        const rid = card.getAttribute('data-open-role-detail') || '';
        if (!rid) return;
        ctx?.navigate?.('agent-settings', {
          section: 'dsh',
          focusRoleId: rid,
          returnRoomId: activeRoomId || ASSISTANT_ROOM_ID,
        });
      };
      card.addEventListener('click', openDetail);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDetail();
        }
      });
    });

    hostEl.querySelectorAll('[data-open-studio-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-open-studio-role') || '';
        if (!rid) return;
        focusedRoleId = rid;
        roleDetailDraft = null;
        roleDetailAvatarGroup = '全部';
        render({ preserveFocus: false });
        hostEl.querySelector('#acRoleDetailPage')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    hostEl.querySelector('#acBtnRoleBackChannel')?.addEventListener('click', () => {
      if (returnRoomId && typeof ctx?.navigate === 'function') {
        const targetRoom = returnRoomId;
        focusedRoleId = '';
        returnRoomId = '';
        roleDetailDraft = null;
        ctx.navigate('agent-chat', { roomId: targetRoom });
        return;
      }
      focusedRoleId = '';
      roleDetailDraft = null;
      render({ preserveFocus: false });
    });

    hostEl.querySelector('#acBtnSaveRoleDetail')?.addEventListener('click', handleSaveRoleDetail);

    hostEl.querySelectorAll('[data-rd-avatar-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncRoleDetailDraftFromDom();
        roleDetailAvatarGroup = btn.getAttribute('data-rd-avatar-group') || '全部';
        render({ preserveFocus: false });
      });
    });

    hostEl.querySelectorAll('[data-rd-pick-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncRoleDetailDraftFromDom();
        const nextAv = btn.getAttribute('data-rd-pick-avatar') || '';
        if (roleDetailDraft && nextAv) {
          roleDetailDraft.avatar = nextAv;
          render({ preserveFocus: false });
        }
      });
    });

    hostEl.querySelectorAll('[data-rd-jump-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-rd-jump-room') || '';
        if (rid && typeof ctx?.navigate === 'function') {
          ctx.navigate('agent-chat', { roomId: rid });
        }
      });
    });

    hostEl.querySelector('#acBtnCtxPop')?.addEventListener('click', (e) => {
      e.stopPropagation();
      ctxPopoverOpen = !ctxPopoverOpen;
      hostEl.querySelector('#acCtxPopover')?.classList.toggle('open', ctxPopoverOpen);
    });

    hostEl.querySelectorAll('[data-toggle-trace]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toggle-trace');
        const willOpen = !openTraceIds.has(id);
        if (willOpen) openTraceIds.add(id);
        else openTraceIds.delete(id);
        btn.closest('.ac-steps-wrap, .ac-trace-card')?.classList.toggle('open', willOpen);
        const arrow = btn.querySelector('.ac-steps-arrow');
        if (arrow) arrow.textContent = willOpen ? '▾' : '▸';
      });
    });

    hostEl.querySelectorAll('[data-undo-divider]').forEach((btn) => {
      btn.addEventListener('click', () => handleUndoDivider(btn.getAttribute('data-undo-divider')));
    });

    hostEl.querySelectorAll('[data-reply-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        replyTarget = {
          id: btn.getAttribute('data-reply-msg'),
          sender: btn.getAttribute('data-reply-sender'),
          excerpt: btn.getAttribute('data-reply-excerpt'),
          time: btn.getAttribute('data-reply-time'),
          roleId: btn.getAttribute('data-reply-role'),
        };
        render({ preserveFocus: false });
        hostEl.querySelector('#acComposer')?.focus();
      });
    });

    hostEl.querySelector('#acClearQuote')?.addEventListener('click', () => {
      replyTarget = null;
      render({ preserveFocus: false });
    });

    hostEl.querySelectorAll('[data-jump-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-jump-msg');
        const el = hostEl.querySelector(`[data-msg-id="${CSS.escape(targetId)}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.remove('flash');
          void el.offsetWidth;
          el.classList.add('flash');
        }
      });
    });

    hostEl.querySelectorAll('[data-insert-at]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        insertAtText(btn.getAttribute('data-insert-at'));
      });
    });

    hostEl.querySelectorAll('[data-studio-at]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const handle = btn.getAttribute('data-studio-at') || '';
        if (pageMode !== 'chat' && typeof ctx?.navigate === 'function') {
          ctx.navigate('agent-chat', { draftAt: handle });
        } else {
          insertAtText(handle);
        }
      });
    });

    hostEl.querySelectorAll('[data-pick-mention]').forEach((btn) => {
      btn.addEventListener('click', () => applyMentionChoice(btn.getAttribute('data-pick-mention')));
    });

    hostEl.querySelectorAll('[data-pick-skill]').forEach((btn) => {
      btn.addEventListener('click', () => applySkillChoice(btn.getAttribute('data-pick-skill')));
    });

    bindComposerLabelRemoval(hostEl.querySelector('#acComposerLabels'));

    hostEl.querySelectorAll('[data-approve-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msgId = btn.getAttribute('data-approve-btn');
        const decision = btn.getAttribute('data-decision');
        const digest = btn.getAttribute('data-approve-digest') || '';
        const sel = hostEl.querySelector(`[data-approve-scope="${CSS.escape(msgId)}"]`);
        handleApprove(msgId, decision, sel?.value || 'once', digest);
      });
    });

    hostEl.querySelectorAll('[data-cancel-msg]').forEach((btn) => {
      btn.addEventListener('click', () => handleCancelSubagent(btn.getAttribute('data-cancel-msg')));
    });

    hostEl.querySelectorAll('[data-ac-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msg = btn.getAttribute('data-ac-copy-msg') || '已复制到剪贴板';
        copyTextSafe(btn.getAttribute('data-ac-copy') || '', msg);
      });
    });

    hostEl.querySelectorAll('[data-export-art]').forEach((btn) => {
      btn.addEventListener('click', () => handleExportNote(btn.getAttribute('data-export-art')));
    });

    hostEl.querySelectorAll('[data-go-notes]').forEach((btn) => {
      btn.addEventListener('click', () => ctx?.navigate?.('notes'));
    });

    hostEl.querySelectorAll('[data-go-ai-config]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetView = btn.getAttribute('data-go-ai-config') || 'agent-settings';
        ctx?.navigate?.(targetView, targetView === 'agent-settings' ? { section: 'dsh' } : null);
      });
    });

    hostEl.querySelectorAll('[data-panel-nav-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetView = btn.getAttribute('data-panel-nav-view') || 'home';
        ctx?.navigate?.(targetView);
      });
    });

    const composer = hostEl.querySelector('#acComposer');
    if (composer) {
      composer.addEventListener('input', (e) => {
        composerText = e.target.value;
        syncComposerLabelsDom();
        const m = composerText.match(/(?:^|\s)@([^\s@]*)$/);
        const skm = !m ? composerText.match(/(?:^|\s)\/([^\s/]*)$/) : null;
        if (m) {
          skillMenuOpen = false;
          hostEl.querySelector('#acSkillPop')?.classList.remove('open');
          const q = m[1].toLowerCase();
          mentionCandidates = roles.filter(
            (r) =>
              !q ||
              r.name.toLowerCase().includes(q) ||
              r.id.toLowerCase().includes(q) ||
              (r.roleDesc || r.desc || '').toLowerCase().includes(q)
          );
          mentionIdx = 0;
          mentionOpen = mentionCandidates.length > 0;
          const pop = hostEl.querySelector('#acMentionPop');
          if (pop) {
            pop.classList.toggle('open', mentionOpen);
            pop.innerHTML = mentionCandidates
              .map(
                (r, i) => `
              <button type="button" class="ac-mention-opt ${i === mentionIdx ? 'selected' : ''}" data-pick-mention="@${esc(r.name)}">
                ${renderRoleAvatar(r, '')}
                <div style="min-width:0;flex:1;">
                  <div style="font-size:12.5px;font-weight:650;">@${esc(r.name)} <span class="mono" style="font-size:10px;color:var(--text-muted);">(${esc(r.id)})</span></div>
                  <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.roleDesc || r.desc || '')}</div>
                </div>
              </button>
            `
              )
              .join('');
            pop.querySelectorAll('[data-pick-mention]').forEach((b) => {
              b.addEventListener('click', () => applyMentionChoice(b.getAttribute('data-pick-mention')));
            });
          }
        } else if (skm) {
          mentionOpen = false;
          hostEl.querySelector('#acMentionPop')?.classList.remove('open');
          const q = skm[1].toLowerCase();
          skillCandidates = COMPOSER_SKILLS.filter(
            (sk) =>
              !q ||
              sk.cmd.toLowerCase().includes(q) ||
              sk.label.toLowerCase().includes(q) ||
              sk.desc.toLowerCase().includes(q) ||
              sk.id.toLowerCase().includes(q)
          );
          skillMenuIdx = 0;
          skillMenuOpen = skillCandidates.length > 0;
          const skPop = hostEl.querySelector('#acSkillPop');
          if (skPop) {
            skPop.classList.toggle('open', skillMenuOpen);
            skPop.innerHTML = skillCandidates
              .map(
                (sk, i) => `
              <button type="button" class="ac-mention-opt ${i === skillMenuIdx ? 'selected' : ''}" data-pick-skill="${esc(sk.id)}">
                <span class="ac-skill-pop-badge">✦</span>
                <div style="min-width:0;flex:1;">
                  <div style="font-size:12.5px;font-weight:650;display:flex;align-items:center;gap:6px;">
                    <span class="mono" style="color:var(--indigo-text);">${esc(sk.cmd)}</span>
                    <span>${esc(sk.label)}</span>
                  </div>
                  <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(sk.desc)}</div>
                </div>
              </button>
            `
              )
              .join('');
            skPop.querySelectorAll('[data-pick-skill]').forEach((b) => {
              b.addEventListener('click', () => applySkillChoice(b.getAttribute('data-pick-skill')));
            });
          }
        } else {
          if (mentionOpen) {
            mentionOpen = false;
            hostEl.querySelector('#acMentionPop')?.classList.remove('open');
          }
          if (skillMenuOpen) {
            skillMenuOpen = false;
            hostEl.querySelector('#acSkillPop')?.classList.remove('open');
          }
        }
      });

      composer.addEventListener('keydown', (e) => {
        if (mentionOpen && mentionCandidates.length) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            mentionIdx = (mentionIdx + 1) % mentionCandidates.length;
            hostEl.querySelectorAll('#acMentionPop .ac-mention-opt').forEach((el, i) => {
              el.classList.toggle('selected', i === mentionIdx);
            });
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            mentionIdx = (mentionIdx - 1 + mentionCandidates.length) % mentionCandidates.length;
            hostEl.querySelectorAll('#acMentionPop .ac-mention-opt').forEach((el, i) => {
              el.classList.toggle('selected', i === mentionIdx);
            });
            return;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            applyMentionChoice(`@${mentionCandidates[mentionIdx].name}`);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            mentionOpen = false;
            hostEl.querySelector('#acMentionPop')?.classList.remove('open');
            return;
          }
        }
        if (skillMenuOpen && skillCandidates.length) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            skillMenuIdx = (skillMenuIdx + 1) % skillCandidates.length;
            hostEl.querySelectorAll('#acSkillPop .ac-mention-opt').forEach((el, i) => {
              el.classList.toggle('selected', i === skillMenuIdx);
            });
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            skillMenuIdx = (skillMenuIdx - 1 + skillCandidates.length) % skillCandidates.length;
            hostEl.querySelectorAll('#acSkillPop .ac-mention-opt').forEach((el, i) => {
              el.classList.toggle('selected', i === skillMenuIdx);
            });
            return;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            applySkillChoice(skillCandidates[skillMenuIdx].id);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            skillMenuOpen = false;
            hostEl.querySelector('#acSkillPop')?.classList.remove('open');
            return;
          }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          if (e.isComposing || e.keyCode === 229 || isImeComposing) return;
          e.preventDefault();
          handleSend();
        }
      });
    }

    hostEl.querySelector('#acBtnAt')?.addEventListener('click', () => {
      skillMenuOpen = false;
      mentionCandidates = [...roles];
      mentionIdx = 0;
      mentionOpen = !mentionOpen;
      render({ preserveFocus: false });
      const ta = hostEl.querySelector('#acComposer');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });

    hostEl.querySelector('#acBtnSkill')?.addEventListener('click', () => {
      mentionOpen = false;
      skillCandidates = [...COMPOSER_SKILLS];
      skillMenuIdx = 0;
      skillMenuOpen = !skillMenuOpen;
      render({ preserveFocus: false });
      const ta = hostEl.querySelector('#acComposer');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });

    hostEl.querySelector('#acBtnTeamEgm')?.addEventListener('click', () => {
      teamEgmMode = !teamEgmMode;
      toast(teamEgmMode ? '已开启团队拆解 + EGM 自动审核角色' : '已切换为常规单角色/群管家分配', 'info');
      render({ preserveFocus: true });
    });

    hostEl.querySelector('#acInFlightPolicy')?.addEventListener('change', (e) => {
      inFlightPolicy = e.target.value || 'auto';
    });

    hostEl.querySelector('#acBtnSend')?.addEventListener('click', handleSend);

    // Studio config save & test
    hostEl.querySelector('#acBtnTestConn')?.addEventListener('click', async () => {
      try {
        const res = await apiPost('/api/agent-chat/test-connection', {
          dshUrl: hostEl.querySelector('#acCfgUrl')?.value.trim(),
          apiToken: hostEl.querySelector('#acCfgToken')?.value.trim() || undefined,
          tlsInsecure: Boolean(hostEl.querySelector('#acCfgTls')?.checked),
        });
        if (res.connected) {
          toast(`12 号主机 DSH 连接成功（延迟 ${res.latencyMs}ms）`, 'ok');
        } else {
          toast(`连接失败：${res.error || '请检查地址或 Token'}`, 'danger');
        }
      } catch (err) {
        toast(err?.message || '连通性测试失败', 'danger');
      }
    });

    hostEl.querySelector('#acBtnSaveConfig')?.addEventListener('click', async () => {
      try {
        const payload = {
          dshUrl: hostEl.querySelector('#acCfgUrl')?.value.trim(),
          modelGatewayUrl: hostEl.querySelector('#acCfgGatewayUrl')?.value.trim() || '',
          executionMode: hostEl.querySelector('#acCfgExecMode')?.value || 'dsh_acp',
          defaultAcpModel: hostEl.querySelector('#acCfgAcpModel')?.value.trim() || '',
          tlsInsecure: Boolean(hostEl.querySelector('#acCfgTls')?.checked),
          continuousWindowSec: Number(hostEl.querySelector('#acCfgContSec')?.value || 180),
          idleSplitMinutes: Number(hostEl.querySelector('#acCfgIdleMin')?.value || 30),
          contextBudgetTokens: Number(hostEl.querySelector('#acCfgBudget')?.value || 4000),
          autoEgmReview: Boolean(hostEl.querySelector('#acCfgEgm')?.checked),
        };
        const rawToken = hostEl.querySelector('#acCfgToken')?.value.trim();
        const clearToken = Boolean(hostEl.querySelector('#acCfgClearToken')?.checked);
        if (clearToken) payload.clearToken = true;
        else if (rawToken) payload.apiToken = rawToken;
        const rawGwKey = hostEl.querySelector('#acCfgGatewayKey')?.value.trim();
        const clearGwKey = Boolean(hostEl.querySelector('#acCfgClearGatewayKey')?.checked);
        if (clearGwKey) payload.clearModelGatewayKey = true;
        else if (rawGwKey) payload.modelGatewayKey = rawGwKey;
        await apiPut('/api/agent-chat/config', payload);
        toast('DSH 连接与群管家配置已保存', 'ok');
        await fetchBootstrap({ silent: true });
      } catch (err) {
        toast(err?.message || '保存配置失败', 'danger');
      }
    });
  }

  function render({ preserveFocus = false, scrollBottom = false, stickIfNearBottom = false } = {}) {
    if (destroyed) return;
    const activeEl = document.activeElement;
    const prevFocusedId =
      preserveFocus &&
      activeEl &&
      hostEl.contains(activeEl) &&
      activeEl.id &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
        ? activeEl.id
        : null;
    const prevSelStart =
      prevFocusedId && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const prevSelEnd =
      prevFocusedId && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : prevSelStart;

    const prevStream = hostEl.querySelector('#acStream');
    const prevStreamScrollTop = prevStream ? prevStream.scrollTop : null;
    const streamWasNearBottom = prevStream
      ? prevStream.scrollHeight - prevStream.scrollTop - prevStream.clientHeight <= 80
      : true;
    const prevWinScrollY = pageMode !== 'chat' ? window.scrollY : null;
    const prevSchedulesScrollTop = hostEl.querySelector('.ac-schedules')?.scrollTop ?? null;
    const prevUsageScrollTop = hostEl.querySelector('.ac-usage')?.scrollTop ?? null;
    const prevMcpScrollTop = hostEl.querySelector('.ac-mcp')?.scrollTop ?? null;
    const prevMcpCatalogScrollTop = hostEl.querySelector('.ac-mcp-catalog-list')?.scrollTop ?? null;
    const prevStudioScrollTop = hostEl.querySelector('.ac-studio')?.scrollTop ?? null;
    const prevRoomListScrollTop = hostEl.querySelector('.ac-room-list')?.scrollTop ?? null;
    const prevRightBodyScrollTop = hostEl.querySelector('.ac-right-body')?.scrollTop ?? null;

    if (loading) {
      const loadingMsg =
        pageMode === 'schedules'
          ? '正在同步 12 号机 DSH 计划池与本地 5 段 Cron 引擎…'
          : pageMode === 'usage'
            ? '正在汇总模型家族实时额度与 LiteLLM 网关计量…'
            : pageMode === 'settings'
              ? '正在加载 12 号机 DSH 角色池与全站 42 项 MCP 工具目录…'
              : '正在加载多角色协作聊天室与 12 号主机 DSH 角色池…';
      hostEl.innerHTML = `<div class="ac-pane" style="padding:36px;text-align:center;color:var(--text-muted);">${esc(loadingMsg)}</div>`;
      return;
    }

    if (loadError) {
      hostEl.innerHTML = `
        <div class="ac-pane" style="padding:36px;text-align:center;gap:12px;align-items:center;">
          <div style="font-size:14px;font-weight:700;color:var(--danger-text);">${esc(loadError)}</div>
          <button type="button" class="ac-btn primary" id="acRetryBoot">重试加载</button>
        </div>
      `;
      hostEl.querySelector('#acRetryBoot')?.addEventListener('click', () => {
        if (pageMode === 'usage') fetchUsage({ days: usageDays });
        else if (pageMode === 'schedules') fetchSchedules();
        else if (pageMode === 'settings') {
          fetchBootstrap();
          fetchMcpOverview({ silent: true });
        } else {
          fetchBootstrap();
        }
      });
      return;
    }

    if (pageMode === 'chat') {
      hostEl.innerHTML = `
        <div class="ac-root">
          ${renderHeaderBar()}
          ${renderChatWorkspace()}
        </div>
      `;
    } else if (pageMode === 'schedules') {
      hostEl.innerHTML = `
        <div class="ac-root ac-root-page">
          ${renderSchedulesView()}
        </div>
      `;
    } else if (pageMode === 'usage') {
      hostEl.innerHTML = `
        <div class="ac-root ac-root-page">
          ${renderUsageView()}
        </div>
      `;
    } else {
      hostEl.innerHTML = `
        <div class="ac-root ac-root-page">
          ${renderAiSettingsView()}
        </div>
      `;
    }

    bindEvents();

    const nextStream = hostEl.querySelector('#acStream');
    if (nextStream) {
      if (scrollBottom || (stickIfNearBottom && streamWasNearBottom)) {
        nextStream.scrollTop = nextStream.scrollHeight;
      } else if (prevStreamScrollTop !== null) {
        nextStream.scrollTop = prevStreamScrollTop;
      }
    }
    const nextSchedules = hostEl.querySelector('.ac-schedules');
    if (nextSchedules && prevSchedulesScrollTop !== null) nextSchedules.scrollTop = prevSchedulesScrollTop;
    const nextUsage = hostEl.querySelector('.ac-usage');
    if (nextUsage && prevUsageScrollTop !== null) nextUsage.scrollTop = prevUsageScrollTop;
    const nextMcp = hostEl.querySelector('.ac-mcp');
    if (nextMcp && prevMcpScrollTop !== null) nextMcp.scrollTop = prevMcpScrollTop;
    const nextMcpCat = hostEl.querySelector('.ac-mcp-catalog-list');
    if (nextMcpCat && prevMcpCatalogScrollTop !== null) nextMcpCat.scrollTop = prevMcpCatalogScrollTop;
    const nextStudio = hostEl.querySelector('.ac-studio');
    if (nextStudio && prevStudioScrollTop !== null) nextStudio.scrollTop = prevStudioScrollTop;
    const nextRoomList = hostEl.querySelector('.ac-room-list');
    if (nextRoomList && prevRoomListScrollTop !== null) nextRoomList.scrollTop = prevRoomListScrollTop;
    const nextRightBody = hostEl.querySelector('.ac-right-body');
    if (nextRightBody && prevRightBodyScrollTop !== null) nextRightBody.scrollTop = prevRightBodyScrollTop;
    if (prevWinScrollY !== null && preserveFocus) {
      window.scrollTo(0, prevWinScrollY);
    }

    if (prevFocusedId) {
      const nextInput = hostEl.querySelector(`#${CSS.escape(prevFocusedId)}`);
      if (nextInput) {
        nextInput.focus();
        if (typeof prevSelStart === 'number' && typeof nextInput.setSelectionRange === 'function') {
          try {
            nextInput.setSelectionRange(prevSelStart, prevSelEnd ?? prevSelStart);
          } catch {
            // input types like number/date/time do not support setSelectionRange
          }
        }
      }
    }
  }

  const onCompStart = () => {
    isImeComposing = true;
  };
  const onCompEnd = () => {
    isImeComposing = false;
  };
  hostEl.addEventListener('compositionstart', onCompStart);
  hostEl.addEventListener('compositionend', onCompEnd);

  const onDocClick = (e) => {
    if (!ctxPopoverOpen) return;
    if (e.target?.closest?.('.ac-ctx-wrap')) return;
    ctxPopoverOpen = false;
    hostEl.querySelector('#acCtxPopover')?.classList.remove('open');
  };
  const onDocKeydown = (e) => {
    if (e.key === 'Escape' && ctxPopoverOpen) {
      ctxPopoverOpen = false;
      hostEl.querySelector('#acCtxPopover')?.classList.remove('open');
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);

  const unbindHostAvatarErr = bindAvatarImageFallback(hostEl);

  absorbRouteParams(ctx?.consumeRouteParams?.());

  const expectedViewName =
    pageMode === 'schedules'
      ? 'agent-schedules'
      : pageMode === 'usage'
        ? 'agent-usage'
        : pageMode === 'settings'
          ? 'agent-settings'
          : 'agent-chat';

  const unsubStore = ctx?.store?.subscribe?.((nextState) => {
    if (destroyed || nextState.currentView !== expectedViewName || !nextState.routeParams) return;
    const rp = ctx.consumeRouteParams?.();
    if (!absorbRouteParams(rp)) return;
    if (pageMode === 'chat' && !loading) {
      applyPendingChatNavigation();
    } else if (pageMode === 'settings' && !loading) {
      if (pendingOpenCreateRole) {
        pendingOpenCreateRole = false;
        openCreateRoleModal();
      }
      render({ preserveFocus: false });
    }
  });

  const onSelectChannelEvent = (e) => {
    if (destroyed || pageMode !== 'chat') return;
    const detail = e?.detail || {};
    if (detail.roomId) {
      selectChannelInPlace(String(detail.roomId), {
        jumpMsgId: detail.jumpMsgId || '',
        focusComposer: Boolean(detail.focusComposer),
      });
    }
  };

  const onOpenNewChannelEvent = () => {
    if (destroyed || pageMode !== 'chat') return;
    openCreateRoomModal();
  };

  const onExternalChannelsSync = (e) => {
    if (destroyed) return;
    const detail = e?.detail || {};
    if (detail.source === 'agent-chat') return;
    if (Array.isArray(detail.rooms) && detail.rooms.length) {
      rooms = normalizeRoomsList(detail.rooms);
    } else if (detail.room && detail.room.id) {
      const norm = normalizeRoomContract(detail.room);
      const idx = rooms.findIndex((r) => r.id === norm.id);
      if (idx >= 0) rooms[idx] = { ...rooms[idx], ...norm };
      else rooms = [...rooms, norm];
    }
    const updatedMap = new Map(rooms.map((r) => [r.id, r]));
    messages = messages.map((m) => {
      const scId = m?.spawnedChannel?.roomId;
      if (scId && updatedMap.has(scId)) {
        const rm = updatedMap.get(scId);
        return {
          ...m,
          spawnedChannel: {
            ...m.spawnedChannel,
            name: rm.name || m.spawnedChannel.name,
            archived: Boolean(rm.archived),
          },
        };
      }
      return m;
    });
    if (pageMode === 'chat' && !loading) {
      render({ preserveFocus: true });
    }
  };

  const onAssistantMessagesUpdated = (e) => {
    if (destroyed || pageMode !== 'chat' || loading) return;
    if (e?.detail?.source === 'agent-chat') return;
    if (activeRoomId === ASSISTANT_ROOM_ID || isAssistantRoom(activeRoom())) {
      fetchRoomMessages({ silent: true, scrollBottom: true });
      schedulePoll();
    }
  };

  window.addEventListener('homenet:select-channel', onSelectChannelEvent);
  window.addEventListener('homenet:open-new-channel', onOpenNewChannelEvent);
  window.addEventListener('homenet:channels-sync', onExternalChannelsSync);
  window.addEventListener('homenet:assistant-messages-updated', onAssistantMessagesUpdated);

  const onVisChange = () => {
    if (!destroyed && !document.hidden && pageMode === 'chat') {
      fetchRoomMessages({ silent: true, scrollBottom: false });
      schedulePoll();
    }
  };
  document.addEventListener('visibilitychange', onVisChange);

  if (pageMode === 'schedules') {
    await Promise.all([fetchBootstrap({ silent: true }), fetchSchedules({ silent: false })]);
  } else if (pageMode === 'usage') {
    await fetchUsage({ days: usageDays, silent: false });
  } else if (pageMode === 'settings') {
    await Promise.all([fetchBootstrap({ silent: false }), fetchMcpOverview({ silent: true })]);
  } else {
    await fetchBootstrap({ silent: false });
  }

  return () => {
    destroyed = true;
    stopPolling();
    unbindHostAvatarErr();
    if (typeof unsubStore === 'function') unsubStore();
    hostEl.removeEventListener('compositionstart', onCompStart);
    hostEl.removeEventListener('compositionend', onCompEnd);
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onDocKeydown);
    document.removeEventListener('visibilitychange', onVisChange);
    window.removeEventListener('homenet:select-channel', onSelectChannelEvent);
    window.removeEventListener('homenet:open-new-channel', onOpenNewChannelEvent);
    window.removeEventListener('homenet:channels-sync', onExternalChannelsSync);
    window.removeEventListener('homenet:assistant-messages-updated', onAssistantMessagesUpdated);
  };
}

export async function renderView(hostEl, ctx) {
  return renderAgentHubView(hostEl, ctx, { mode: 'chat' });
}
