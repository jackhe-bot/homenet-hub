import { esc } from './components.js';
import {
  RULE_TYPES,
  RULE_POLICIES,
  normalizeManualRule,
  normalizeManualRules,
  formatManualRule,
  parseManualRuleLine,
  parseManualRuleText,
} from './manual-rule-model.js';

const RULE_TYPE_GROUPS = [
  {
    label: '域名与关键词',
    values: ['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'DOMAIN-WILDCARD', 'DOMAIN-REGEX', 'GEOSITE'],
  },
  {
    label: 'IP 与网段',
    values: ['IP-CIDR', 'IP-CIDR6', 'IP-SUFFIX', 'SRC-IP-CIDR', 'SRC-IP-SUFFIX', 'GEOIP', 'SRC-GEOIP', 'IP-ASN', 'SRC-IP-ASN'],
  },
  {
    label: '端口与协议',
    values: ['DST-PORT', 'SRC-PORT', 'IN-PORT', 'NETWORK', 'DSCP'],
  },
  {
    label: '进程与入站',
    values: [
      'PROCESS-NAME',
      'PROCESS-PATH',
      'PROCESS-NAME-WILDCARD',
      'PROCESS-PATH-WILDCARD',
      'PROCESS-NAME-REGEX',
      'PROCESS-PATH-REGEX',
      'IN-TYPE',
      'IN-USER',
      'IN-NAME',
      'REMATCH-NAME',
    ],
  },
  {
    label: '规则集与逻辑组合',
    values: ['RULE-SET', 'AND', 'OR', 'NOT'],
  },
  {
    label: '兜底匹配',
    values: ['MATCH'],
  },
];

const QUICK_RULE_TYPES = [
  'DOMAIN-SUFFIX',
  'DOMAIN',
  'DOMAIN-KEYWORD',
  'IP-CIDR',
  'PROCESS-NAME',
  'RULE-SET',
  'MATCH',
];

const QUICK_POLICIES = ['DIRECT', 'PROXY', 'AUTO', 'REJECT'];
const POPOVER_POLICIES = ['DIRECT', 'PROXY', 'AUTO', 'REJECT', 'PASS'];
const KNOWN_RULE_TYPES = new Set(RULE_TYPES.map((t) => t.value));
const TYPE_META_BY_VALUE = new Map(RULE_TYPES.map((t) => [t.value, t]));
const MAX_UNDO_STEPS = 30;

function buildRuleTypeOptionsHtml() {
  const used = new Set();
  const sections = [];

  for (const group of RULE_TYPE_GROUPS) {
    const opts = [];
    for (const val of group.values) {
      const item = TYPE_META_BY_VALUE.get(val);
      if (!item) continue;
      used.add(val);
      opts.push(`<option value="${esc(item.value)}">${esc(item.label)}（${esc(item.value)}）</option>`);
    }
    if (opts.length) {
      sections.push(`<optgroup label="${esc(group.label)}">${opts.join('')}</optgroup>`);
    }
  }

  const remaining = RULE_TYPES.filter((t) => !used.has(t.value));
  if (remaining.length) {
    sections.push(
      `<optgroup label="其他规则">${remaining
        .map((item) => `<option value="${esc(item.value)}">${esc(item.label)}（${esc(item.value)}）</option>`)
        .join('')}</optgroup>`
    );
  }

  return sections.join('');
}

function policyBadgeClass(policy) {
  if (policy === 'DIRECT' || policy === 'PASS') return 'badge-ok';
  if (policy === 'PROXY' || policy === 'AUTO') return 'badge-accent';
  if (policy === 'REJECT' || policy === 'REJECT-DROP') return 'badge-danger';
  return 'badge-neutral';
}

function policyTone(policy) {
  if (policy === 'DIRECT' || policy === 'PASS') return 'ok';
  if (policy === 'PROXY' || policy === 'AUTO') return 'accent';
  if (policy === 'REJECT' || policy === 'REJECT-DROP') return 'danger';
  return 'neutral';
}

function isFullRuleLine(rawLine) {
  const stripped = String(rawLine || '').trim().replace(/^-\s+/, '');
  const commaIdx = stripped.indexOf(',');
  if (commaIdx <= 0) return false;
  const head = stripped.slice(0, commaIdx).trim().toUpperCase();
  return KNOWN_RULE_TYPES.has(head);
}

function ruleFingerprint(rule) {
  return `${rule.position}:${formatManualRule(rule)}`;
}

export function manualRuleEditorHtml() {
  return `<section class="mr-shell" aria-label="手动规则编辑器">
    <div class="mr-toolbar">
      <div class="mr-toolbar-title">
        <strong>有序规则工作台</strong>
        <span class="badge badge-neutral mono" id="mr-count">0 条</span>
      </div>
      <div class="mr-toolbar-actions">
        <button type="button" class="btn btn-tonal btn-sm" id="mr-advanced-toggle">高级批量编辑</button>
      </div>
    </div>
    <p class="hint mr-priority">公司 / 家庭直连和私网规则优先；前置规则在公共分流之前，后置规则在最终兜底之前。支持拖拽排序与跨区移动、点击策略标签秒切、多行粘贴批量添加。</p>
    <div class="mr-workbench" id="mr-normal">
      <div class="mr-composer">
        <div class="field">
          <div class="mr-field-head">
            <label for="mr-type">规则类型</label>
            <span class="mr-field-sub">常用速选</span>
          </div>
          <div class="mr-quick-chips" id="mr-type-chips" role="group" aria-label="常用规则类型">
            ${QUICK_RULE_TYPES.map((val) => {
              const meta = TYPE_META_BY_VALUE.get(val);
              return `<button type="button" class="mr-chip mono" data-mr-quick-type="${esc(val)}" title="${esc(meta ? `${meta.label} (${val})` : val)}">${esc(val)}</button>`;
            }).join('')}
          </div>
          <select id="mr-type" data-searchable="true">${buildRuleTypeOptionsHtml()}</select>
        </div>

        <div class="field">
          <div class="mr-field-head">
            <label for="mr-content">规则内容</label>
            <span class="mr-field-sub">支持多行粘贴 · Ctrl+Enter 添加</span>
          </div>
          <textarea id="mr-content" rows="3" class="mono" maxlength="65536" spellcheck="false" placeholder="example.com（可一次粘贴多行，或完整规则行如 DOMAIN-SUFFIX,a.com,DIRECT）"></textarea>
          <div class="mr-provider-box" id="mr-provider-box" hidden>
            <div class="mr-provider-head">可选 GitHub 规则源（点击一键填入）</div>
            <div class="mr-provider-chips" id="mr-provider-chips"></div>
          </div>
          <span class="hint" id="mr-type-hint"></span>
        </div>

        <div class="field">
          <div class="mr-field-head">
            <label for="mr-policy">代理策略</label>
            <span class="mr-field-sub">常用策略</span>
          </div>
          <div class="mr-policy-pills" id="mr-policy-pills" role="group" aria-label="快捷代理策略">
            ${QUICK_POLICIES.map(
              (p) =>
                `<button type="button" class="mr-policy-pill tone-${policyTone(p)} mono" data-mr-quick-policy="${esc(p)}">${esc(p)}</button>`
            ).join('')}
          </div>
          <select id="mr-policy">${RULE_POLICIES.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>
        </div>

        <div class="mr-options">
          <label><input type="checkbox" id="mr-no-resolve" /> 不主动解析（no-resolve）</label>
          <label><input type="checkbox" id="mr-src" /> 匹配来源 IP（src）</label>
        </div>

        <div class="mr-add-actions">
          <button type="button" class="btn btn-primary" id="mr-prepend">↑ 添加前置规则</button>
          <button type="button" class="btn btn-accent-outline" id="mr-append">↓ 添加后置规则</button>
        </div>

        <div id="mr-edit-actions" class="mr-edit-actions" hidden>
          <span id="mr-edit-label"></span>
          <div class="mr-edit-btn-row">
            <button type="button" class="btn btn-primary" id="mr-update">更新当前规则</button>
            <button type="button" class="btn btn-tonal" id="mr-edit-cancel">取消 (Esc)</button>
          </div>
        </div>

        <p class="mr-feedback" id="mr-feedback" role="status" aria-live="polite" hidden></p>
        <p class="hint mr-footnote">GEOSITE / GEOIP / ASN 依赖客户端地理数据。进程规则依赖客户端权限与进程识别。UID 仅限 Linux / Android，当前 Windows 配置不生成。</p>
      </div>

      <div class="mr-list-pane">
        <div class="mr-list-topbar">
          <label class="mr-filter">
            <span class="sr-only">筛选规则</span>
            <input type="search" id="mr-filter" placeholder="搜索内容、类型、策略或选项…" autocomplete="off" />
          </label>
          <button type="button" class="btn btn-tonal btn-sm mr-undo-btn" id="mr-undo" disabled title="撤销上一步操作">↩ 撤销</button>
        </div>

        <div class="mr-filter-bar">
          <div class="mr-filter-group" id="mr-section-filters" role="group" aria-label="按位置筛选">
            <button type="button" class="mr-pill is-active" data-mr-sec-filter="all">全部 <span class="mono" data-sec-count="all">0</span></button>
            <button type="button" class="mr-pill" data-mr-sec-filter="prepend">前置 <span class="mono" data-sec-count="prepend">0</span></button>
            <button type="button" class="mr-pill" data-mr-sec-filter="append">后置 <span class="mono" data-sec-count="append">0</span></button>
          </div>
          <div class="mr-filter-group" id="mr-policy-filters" role="group" aria-label="按策略筛选">
            <button type="button" class="mr-pill is-active" data-mr-pol-filter="ALL">全部策略</button>
            ${QUICK_POLICIES.map(
              (p) => `<button type="button" class="mr-pill tone-${policyTone(p)} mono" data-mr-pol-filter="${esc(p)}">${esc(p)}</button>`
            ).join('')}
          </div>
        </div>

        <div class="mr-undo-bar" id="mr-undo-bar" hidden role="status" aria-live="polite">
          <span class="mr-undo-bar-msg" id="mr-undo-bar-msg"></span>
          <div class="mr-undo-bar-actions">
            <button type="button" class="btn btn-primary btn-sm" id="mr-undo-bar-btn">撤销</button>
            <button type="button" class="btn btn-ghost btn-icon btn-sm" id="mr-undo-bar-close" aria-label="关闭提示">×</button>
          </div>
        </div>

        <div class="mr-rule-list" id="mr-list" aria-label="有序规则列表"></div>
      </div>
    </div>

    <div class="mr-advanced" id="mr-advanced" hidden>
      <p class="hint">每行一条 TYPE,内容,策略；可粘贴带 “- ” 的列表。空行与 # 注释忽略。MATCH 只可放在后置末尾。应用后仍须保存分组才会生效。</p>
      <div class="mr-batch-grid">
        <div class="field">
          <label for="mr-prepend-text">前置规则</label>
          <textarea id="mr-prepend-text" class="mono" rows="12" spellcheck="false"></textarea>
        </div>
        <div class="field">
          <label for="mr-append-text">后置规则</label>
          <textarea id="mr-append-text" class="mono" rows="12" spellcheck="false"></textarea>
        </div>
      </div>
      <div class="mr-batch-actions">
        <button type="button" class="btn btn-primary btn-sm" id="mr-batch-apply">校验并应用到列表</button>
        <button type="button" class="btn btn-tonal btn-sm" id="mr-batch-cancel">放弃批量修改</button>
      </div>
    </div>
    <p class="mr-error text-danger" id="mr-error" role="status" aria-live="polite"></p>
  </section>`;
}

export function mountManualRuleEditor(root, initialRules = [], options = {}) {
  let rules = initialRules.length ? normalizeManualRules(structuredClone(initialRules)) : [];
  let editing = -1;
  let advanced = false;
  let sectionFilter = 'all';
  let policyFilter = 'ALL';
  let openPolicyIndex = -1;
  let openPolicyDropup = false;
  let dragIndex = -1;
  let feedbackTimer = null;
  let deletedNotice = null;
  const undoStack = [];
  const ruleProviders = Array.isArray(options?.ruleProviders) ? options.ruleProviders : [];

  const $ = (s) => root.querySelector(s);
  const type = $('#mr-type');
  const content = $('#mr-content');
  const policy = $('#mr-policy');
  const listEl = $('#mr-list');

  const error = (message) => {
    const el = $('#mr-error');
    if (el) el.textContent = message || '';
  };

  const showFeedback = (message) => {
    const el = $('#mr-feedback');
    if (!el) return;
    if (feedbackTimer) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = message;
    el.hidden = false;
    feedbackTimer = setTimeout(() => {
      if (el.isConnected) {
        el.hidden = true;
        el.textContent = '';
      }
      feedbackTimer = null;
    }, 3600);
  };

  const notify = () => root.dispatchEvent(new CustomEvent('manual-rules-change', { bubbles: true }));

  function pushUndo(label = '') {
    undoStack.push({ rules: structuredClone(rules), label });
    if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
    syncUndoButton();
  }

  function syncUndoButton() {
    const btn = $('#mr-undo');
    if (!btn) return;
    btn.disabled = undoStack.length === 0;
    btn.textContent = undoStack.length ? `↩ 撤销 (${undoStack.length})` : '↩ 撤销';
    btn.title = undoStack.length ? `撤销：${undoStack.at(-1).label || '上一步操作'}` : '暂无可撤销操作';
  }

  function setDeletedNotice(rule) {
    deletedNotice = rule ? formatManualRule(rule) : null;
    const bar = $('#mr-undo-bar');
    const msg = $('#mr-undo-bar-msg');
    if (!bar || !msg) return;
    if (!deletedNotice) {
      bar.hidden = true;
      msg.innerHTML = '';
      return;
    }
    msg.innerHTML = `已删除 <code class="mono">${esc(deletedNotice)}</code>`;
    bar.hidden = false;
  }

  function undo() {
    if (!undoStack.length) return;
    const snap = undoStack.pop();
    rules = snap.rules;
    editing = -1;
    openPolicyIndex = -1;
    $('#mr-edit-actions').hidden = true;
    $('.mr-add-actions').hidden = false;
    setDeletedNotice(null);
    error('');
    syncUndoButton();
    notify();
    renderList();
    showFeedback(snap.label ? `已撤销：${snap.label}` : '已撤销上一步操作');
  }

  function syncTypeChips() {
    root.querySelectorAll('[data-mr-quick-type]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mrQuickType === type.value);
    });
  }

  function syncPolicyPills() {
    root.querySelectorAll('[data-mr-quick-policy]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mrQuickPolicy === policy.value);
    });
  }

  function renderProviderChips() {
    const box = $('#mr-provider-box');
    const host = $('#mr-provider-chips');
    if (!box || !host) return;
    if (type.value !== 'RULE-SET') {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    if (!ruleProviders.length) {
      host.innerHTML = '<span class="hint">暂无可引用的 GitHub 规则源分组，可手动输入来源标识。</span>';
      return;
    }
    const curVal = content.value.trim();
    host.innerHTML = ruleProviders
      .map(
        (p) =>
          `<button type="button" class="mr-provider-chip ${curVal === p.id ? 'is-active' : ''}" data-mr-provider-id="${esc(p.id)}" data-mr-provider-action="${esc(p.action || '')}" title="${esc(p.id)}">
            <span class="mr-provider-label">${esc(p.label)}</span>
            <span class="mono mr-provider-id">${esc(p.id)}</span>
          </button>`
      )
      .join('');
  }

  function typeChanged() {
    const info = TYPE_META_BY_VALUE.get(type.value);
    content.placeholder =
      type.value === 'MATCH'
        ? 'MATCH 无需填写内容'
        : `${info?.example || ''}（可粘贴多行，或完整规则行）`;
    content.disabled = type.value === 'MATCH';
    if (type.value === 'MATCH') content.value = '';
    const allowed = ['IP-CIDR', 'IP-CIDR6', 'IP-SUFFIX', 'IP-ASN', 'GEOIP', 'RULE-SET'].includes(type.value);
    for (const id of ['#mr-no-resolve', '#mr-src']) {
      const check = $(id);
      check.disabled = !allowed;
      if (!allowed) check.checked = false;
    }
    $('#mr-prepend').disabled = type.value === 'MATCH';
    $('#mr-type-hint').textContent =
      type.value === 'MATCH'
        ? '最终兜底：后置列表仅能保留一条 MATCH。'
        : type.value === 'RULE-SET'
          ? '选择或填写 GitHub 来源标识；组合模板须同时勾选对应 GitHub 分组。'
          : ['AND', 'OR', 'NOT'].includes(type.value)
            ? `填写条件表达式，例如 ${info?.example || ''}`
            : type.value.endsWith('REGEX')
              ? '使用 RE2 常用语法；不支持回溯引用、前后断言或含逗号的表达式。'
              : '';
    syncTypeChips();
    renderProviderChips();
  }

  function selectedOptions() {
    return [
      ...($('#mr-no-resolve').checked ? ['no-resolve'] : []),
      ...($('#mr-src').checked ? ['src'] : []),
    ];
  }

  function readInput(position) {
    return normalizeManualRule({
      type: type.value,
      content: content.value,
      policy: policy.value,
      position,
      options: selectedOptions(),
    });
  }

  function ordered(next) {
    return next.length ? normalizeManualRules(next) : [];
  }

  function cancelEdit() {
    editing = -1;
    $('#mr-edit-actions').hidden = true;
    $('.mr-add-actions').hidden = false;
    content.value = '';
    error('');
    renderProviderChips();
    renderList();
  }

  function commit(next, { undoLabel = '', keepDeletedNotice = false } = {}) {
    const validated = ordered(next);
    if (undoLabel) pushUndo(undoLabel);
    rules = validated;
    openPolicyIndex = -1;
    if (!keepDeletedNotice) setDeletedNotice(null);
    error('');
    notify();
    renderList();
  }

  function loadIntoComposer(rule, { asEdit = false, index = -1 } = {}) {
    editing = asEdit ? index : -1;
    type.value = rule.type;
    policy.value = rule.policy;
    content.value = rule.content;
    type.dispatchEvent(new Event('change', { bubbles: true }));
    policy.dispatchEvent(new Event('change', { bubbles: true }));
    $('#mr-no-resolve').checked = rule.options.includes('no-resolve');
    $('#mr-src').checked = rule.options.includes('src');
    renderProviderChips();
    if (asEdit) {
      $('.mr-add-actions').hidden = true;
      $('#mr-edit-actions').hidden = false;
      $('#mr-edit-label').textContent = `正在编辑第 ${index + 1} 条（${rule.position === 'prepend' ? '前置' : '后置'}）`;
    } else {
      $('#mr-edit-actions').hidden = true;
      $('.mr-add-actions').hidden = false;
      showFeedback(`已复制第 ${index + 1} 条到左侧编辑器，修改后添加`);
    }
    error('');
    if (!content.disabled) {
      content.focus();
      content.select();
    }
    renderList();
  }

  function clearDropIndicators() {
    listEl.querySelectorAll('.is-drop-before, .is-drop-after, .is-drop-zone-over').forEach((el) => {
      el.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-zone-over');
    });
  }

  function reorderByDrag(fromIndex, targetSection, targetIndex = -1, placement = 'end') {
    const movingOrig = rules[fromIndex];
    if (!movingOrig || movingOrig.type === 'MATCH') return;
    const targetRuleOrig = targetIndex >= 0 ? rules[targetIndex] : null;
    if (targetRuleOrig && targetIndex === fromIndex && targetSection === movingOrig.position) return;

    const cloned = structuredClone(rules);
    const [moved] = cloned.splice(fromIndex, 1);
    const targetRef = targetIndex >= 0 ? cloned[targetIndex > fromIndex ? targetIndex - 1 : targetIndex] : null;
    moved.position = targetSection;

    const pre = cloned.filter((r) => r.position === 'prepend');
    const postAll = cloned.filter((r) => r.position === 'append');
    const matchIdx = postAll.findIndex((r) => r.type === 'MATCH');
    const matchRule = matchIdx >= 0 ? postAll.splice(matchIdx, 1)[0] : null;
    const dest = targetSection === 'prepend' ? pre : postAll;

    if (targetRef) {
      if (targetRef.type === 'MATCH') {
        dest.push(moved);
      } else {
        const pos = dest.indexOf(targetRef);
        if (pos < 0) dest.push(moved);
        else dest.splice(placement === 'after' ? pos + 1 : pos, 0, moved);
      }
    } else {
      dest.push(moved);
    }

    const finalNext = [...pre, ...postAll, ...(matchRule ? [matchRule] : [])];
    const changed =
      finalNext.length !== rules.length ||
      finalNext.some((r, idx) => ruleFingerprint(r) !== ruleFingerprint(rules[idx]));
    if (!changed) return;

    try {
      const label =
        targetSection !== movingOrig.position
          ? `移动到${targetSection === 'prepend' ? '前置' : '后置'}`
          : '调整规则顺序';
      editing = -1;
      $('#mr-edit-actions').hidden = true;
      $('.mr-add-actions').hidden = false;
      commit(finalNext, { undoLabel: label });
    } catch (e) {
      error(e.message);
    }
  }

  function renderPolicyPopoverHtml(rule, index) {
    const optionsList = POPOVER_POLICIES.includes(rule.policy)
      ? POPOVER_POLICIES
      : [...POPOVER_POLICIES, rule.policy];
    return `<div class="mr-policy-popover ${openPolicyDropup ? 'is-dropup' : ''}" role="menu" aria-label="快速切换策略">
      ${optionsList
        .map(
          (p) =>
            `<button type="button" class="mr-policy-opt tone-${policyTone(p)} ${rule.policy === p ? 'is-current' : ''}" role="menuitemradio" aria-checked="${rule.policy === p ? 'true' : 'false'}" data-mr-set-policy="${esc(p)}" data-mr-index="${index}">
              <span class="mr-policy-dot"></span>
              <span class="mono">${esc(p)}</span>
              ${rule.policy === p ? '<span class="mr-policy-check">✓</span>' : ''}
            </button>`
        )
        .join('')}
    </div>`;
  }

  function renderList() {
    const query = $('#mr-filter').value.trim().toLowerCase();
    const totalPre = rules.filter((r) => r.position === 'prepend').length;
    const totalPost = rules.filter((r) => r.position === 'append').length;

    const countAllEl = root.querySelector('[data-sec-count="all"]');
    const countPreEl = root.querySelector('[data-sec-count="prepend"]');
    const countPostEl = root.querySelector('[data-sec-count="append"]');
    if (countAllEl) countAllEl.textContent = String(rules.length);
    if (countPreEl) countPreEl.textContent = String(totalPre);
    if (countPostEl) countPostEl.textContent = String(totalPost);

    const visible = rules
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule }) => {
        if (sectionFilter !== 'all' && rule.position !== sectionFilter) return false;
        if (policyFilter !== 'ALL' && rule.policy !== policyFilter) return false;
        if (query) {
          const hay = `${formatManualRule(rule)} ${rule.position === 'prepend' ? '前置 prepend' : '后置 append'}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

    const isFiltered = Boolean(query) || sectionFilter !== 'all' || policyFilter !== 'ALL';
    $('#mr-count').textContent = isFiltered ? `${visible.length} / ${rules.length} 条` : `${rules.length} 条`;

    const sectionsToShow = sectionFilter === 'all' ? ['prepend', 'append'] : [sectionFilter];

    listEl.innerHTML = sectionsToShow
      .map((position) => {
        const list = visible.filter((x) => x.rule.position === position);
        const totalInSec = position === 'prepend' ? totalPre : totalPost;
        const secIndices = rules
          .map((r, i) => (r.position === position ? i : -1))
          .filter((i) => i >= 0);
        const firstIdxInSec = secIndices[0] ?? -1;

        const bodyHtml = list.length
          ? list
              .map(({ rule, index }) => {
                const prev = rules[index - 1];
                const next = rules[index + 1];
                const isMatch = rule.type === 'MATCH';
                const canUp = !isMatch && Boolean(prev) && prev.position === position;
                const canDown = !isMatch && Boolean(next) && next.position === position && next.type !== 'MATCH';
                const canTop = !isMatch && index !== firstIdxInSec;
                const popoverOpen = openPolicyIndex === index;

                return `<article class="mr-rule ${editing === index ? 'is-editing' : ''} ${isMatch ? 'is-match' : ''} ${popoverOpen ? 'has-popover' : ''}" draggable="${isMatch ? 'false' : 'true'}" data-mr-index="${index}" data-mr-position="${position}">
                  <div class="mr-rule-row">
                    <span class="mr-drag-handle ${isMatch ? 'is-locked' : ''}" aria-hidden="true" title="${isMatch ? 'MATCH 固定在后置末尾' : '拖拽排序或跨区移动'}">${isMatch ? '🔒' : '⋮⋮'}</span>
                    <span class="mr-index mono">${index + 1}</span>
                    <div class="mr-rule-body">
                      <div class="mr-rule-top">
                        <strong class="mono mr-rule-content">${esc(isMatch ? '最终兜底（MATCH）' : rule.content)}</strong>
                      </div>
                      <div class="mr-rule-meta">
                        <span class="badge badge-neutral mono">${esc(rule.type)}</span>
                        <span class="mr-policy-wrap">
                          <button type="button" class="mr-policy-trigger badge ${policyBadgeClass(rule.policy)} mono" data-mr-policy-trigger="${index}" aria-haspopup="menu" aria-expanded="${popoverOpen ? 'true' : 'false'}" title="点击快速切换策略">${esc(rule.policy)} <span class="mr-caret">▾</span></button>
                          ${popoverOpen ? renderPolicyPopoverHtml(rule, index) : ''}
                        </span>
                        <button type="button" class="mr-pos-pill ${position === 'prepend' ? 'is-pre' : 'is-post'}" data-mr-action="position" data-mr-index="${index}" ${isMatch ? 'disabled title="MATCH 必须位于后置末尾"' : `title="点击切换为${position === 'prepend' ? '后置' : '前置'}"`}>${position === 'prepend' ? '前置' : '后置'}</button>
                        ${rule.options.map((x) => `<span class="mr-opt-tag mono">${esc(x)}</span>`).join('')}
                      </div>
                    </div>
                    <div class="mr-row-actions">
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="top" data-mr-index="${index}" title="置顶到本区首位" aria-label="将第 ${index + 1} 条置顶" ${!canTop ? 'disabled' : ''}>⤒</button>
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="up" data-mr-index="${index}" title="上移一条" aria-label="上移第 ${index + 1} 条规则" ${!canUp ? 'disabled' : ''}>↑</button>
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="down" data-mr-index="${index}" title="下移一条" aria-label="下移第 ${index + 1} 条规则" ${!canDown ? 'disabled' : ''}>↓</button>
                      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="duplicate" data-mr-index="${index}" title="复制到左侧快速修改" aria-label="复制第 ${index + 1} 条规则">⧉</button>
                      <button type="button" class="btn btn-tonal btn-sm" data-mr-action="edit" data-mr-index="${index}" aria-label="编辑第 ${index + 1} 条规则">编辑</button>
                      <button type="button" class="btn btn-ghost btn-sm mr-del-btn" data-mr-action="delete" data-mr-index="${index}" aria-label="删除第 ${index + 1} 条规则">删除</button>
                    </div>
                  </div>
                </article>`;
              })
              .join('')
          : `<div class="mr-dropzone-empty">${
              totalInSec > 0 && isFiltered
                ? '当前筛选条件下无匹配规则'
                : position === 'prepend'
                  ? '拖拽规则到此处设为前置规则（公共分流前生效）'
                  : '拖拽规则到此处设为后置规则（最终兜底前生效）'
            }</div>`;

        return `<section class="mr-rule-section" data-mr-section="${position}">
          <header class="mr-section-head">
            <h4>
              <span class="mr-sec-dot ${position === 'prepend' ? 'is-pre' : 'is-post'}"></span>
              ${position === 'prepend' ? '前置规则（公共分流前）' : '后置规则（最终兜底前）'}
            </h4>
            <span class="badge badge-neutral mono">${isFiltered ? `${list.length}/${totalInSec}` : totalInSec}</span>
          </header>
          <div class="mr-section-body">${bodyHtml}</div>
        </section>`;
      })
      .join('');
  }

  function add(position) {
    try {
      const targetPos = type.value === 'MATCH' ? 'append' : position;
      if (type.value === 'MATCH') {
        const rule = readInput('append');
        const next = structuredClone(rules);
        next.push(rule);
        commit(next, { undoLabel: '添加 MATCH 兜底规则' });
        showFeedback('已添加 1 条规则');
        return;
      }

      const rawLines = String(content.value || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));

      if (!rawLines.length) {
        readInput(targetPos); // triggers standard validation error
        return;
      }

      const opts = selectedOptions();
      const parsed = [];
      for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i];
        try {
          if (isFullRuleLine(line)) {
            const head = line.replace(/^-\s+/, '').split(',')[0].trim().toUpperCase();
            parsed.push(parseManualRuleLine(line, head === 'MATCH' ? 'append' : targetPos));
          } else {
            parsed.push(
              normalizeManualRule({
                type: type.value,
                content: line,
                policy: policy.value,
                position: targetPos,
                options: opts,
              })
            );
          }
        } catch (e) {
          throw new Error(rawLines.length > 1 ? `第 ${i + 1} 行：${e.message}` : e.message);
        }
      }

      const next = structuredClone(rules);
      const preBatch = parsed.filter((r) => r.position === 'prepend');
      const postNonMatch = parsed.filter((r) => r.position === 'append' && r.type !== 'MATCH');
      const postMatch = parsed.filter((r) => r.type === 'MATCH');

      if (preBatch.length) {
        next.unshift(...preBatch);
      }
      if (postNonMatch.length) {
        const fallback = next.findIndex((r) => r.type === 'MATCH');
        next.splice(fallback < 0 ? next.length : fallback, 0, ...postNonMatch);
      }
      if (postMatch.length) {
        next.push(...postMatch);
      }

      commit(next, {
        undoLabel: parsed.length > 1 ? `批量添加 ${parsed.length} 条规则` : `添加 ${parsed[0].type}`,
      });
      content.value = '';
      renderProviderChips();
      showFeedback(`已添加 ${parsed.length} 条规则`);
      content.focus();
    } catch (e) {
      error(e.message);
      content.focus();
    }
  }

  // Composer quick type chips
  $('#mr-type-chips')?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-mr-quick-type]');
    if (!btn) return;
    const val = btn.dataset.mrQuickType;
    if (!val || type.value === val) return;
    type.value = val;
    type.dispatchEvent(new Event('change', { bubbles: true }));
    if (!content.disabled) content.focus();
  });

  // Composer quick policy pills
  $('#mr-policy-pills')?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-mr-quick-policy]');
    if (!btn) return;
    const val = btn.dataset.mrQuickPolicy;
    if (!val) return;
    policy.value = val;
    policy.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // RULE-SET provider quick-pick chips
  $('#mr-provider-chips')?.addEventListener('click', (event) => {
    const chip = event.target?.closest?.('[data-mr-provider-id]');
    if (!chip) return;
    const id = chip.dataset.mrProviderId;
    const action = chip.dataset.mrProviderAction;
    if (!id) return;
    content.value = id;
    if (action && RULE_POLICIES.includes(action)) {
      policy.value = action;
      policy.dispatchEvent(new Event('change', { bubbles: true }));
    }
    renderProviderChips();
    content.focus();
  });

  // Filter pills
  $('#mr-section-filters')?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-mr-sec-filter]');
    if (!btn) return;
    sectionFilter = btn.dataset.mrSecFilter || 'all';
    root.querySelectorAll('[data-mr-sec-filter]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mrSecFilter === sectionFilter);
    });
    openPolicyIndex = -1;
    renderList();
  });

  $('#mr-policy-filters')?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-mr-pol-filter]');
    if (!btn) return;
    policyFilter = btn.dataset.mrPolFilter || 'ALL';
    root.querySelectorAll('[data-mr-pol-filter]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mrPolFilter === policyFilter);
    });
    openPolicyIndex = -1;
    renderList();
  });

  // Undo buttons
  $('#mr-undo')?.addEventListener('click', undo);
  $('#mr-undo-bar-btn')?.addEventListener('click', undo);
  $('#mr-undo-bar-close')?.addEventListener('click', () => setDeletedNotice(null));

  // Add & update buttons
  $('#mr-prepend').addEventListener('click', () => add('prepend'));
  $('#mr-append').addEventListener('click', () => add('append'));
  $('#mr-update').addEventListener('click', () => {
    try {
      if (editing < 0) return;
      const next = structuredClone(rules);
      next[editing] = readInput(rules[editing].position);
      commit(next, { undoLabel: `更新第 ${editing + 1} 条规则` });
      cancelEdit();
      showFeedback('规则已更新');
    } catch (e) {
      error(e.message);
    }
  });
  $('#mr-edit-cancel').addEventListener('click', cancelEdit);

  type.addEventListener('change', typeChanged);
  policy.addEventListener('change', syncPolicyPills);
  content.addEventListener('input', () => {
    if (type.value === 'RULE-SET') renderProviderChips();
  });

  $('#mr-filter').addEventListener('input', () => {
    openPolicyIndex = -1;
    renderList();
  });
  $('#mr-filter').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.preventDefault();
  });

  // Keyboard shortcuts: Ctrl/Cmd + Enter to add/update
  content.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (editing >= 0) $('#mr-update').click();
      else add(type.value === 'MATCH' ? 'append' : 'prepend');
    }
  });

  // Escape cancels popover or edit mode without closing outer modal
  const onWindowKeydown = (event) => {
    if (!root.isConnected) {
      window.removeEventListener('keydown', onWindowKeydown, true);
      return;
    }
    if (event.key !== 'Escape') return;
    if (openPolicyIndex >= 0) {
      event.preventDefault();
      event.stopPropagation();
      openPolicyIndex = -1;
      renderList();
      return;
    }
    if (!advanced && editing >= 0) {
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
    }
  };
  window.addEventListener('keydown', onWindowKeydown, true);

  // Close inline policy popover on outside click
  const onDocumentClick = (event) => {
    if (!root.isConnected) {
      document.removeEventListener('click', onDocumentClick);
      return;
    }
    if (openPolicyIndex >= 0 && !event.target?.closest?.('.mr-policy-wrap')) {
      openPolicyIndex = -1;
      renderList();
    }
  };
  document.addEventListener('click', onDocumentClick);

  // Event delegation on rule list for clicks & double-click
  listEl.addEventListener('click', (event) => {
    // 1. Policy popover option click
    const optBtn = event.target?.closest?.('[data-mr-set-policy]');
    if (optBtn) {
      event.stopPropagation();
      const index = Number(optBtn.dataset.mrIndex);
      const nextPolicy = optBtn.dataset.mrSetPolicy;
      const rule = rules[index];
      openPolicyIndex = -1;
      if (!rule || !nextPolicy || rule.policy === nextPolicy) {
        renderList();
        return;
      }
      try {
        const next = structuredClone(rules);
        next[index].policy = nextPolicy;
        commit(next, { undoLabel: `策略切换为 ${nextPolicy}` });
      } catch (e) {
        error(e.message);
        renderList();
      }
      return;
    }

    // 2. Policy trigger badge click
    const triggerBtn = event.target?.closest?.('[data-mr-policy-trigger]');
    if (triggerBtn) {
      event.stopPropagation();
      const index = Number(triggerBtn.dataset.mrPolicyTrigger);
      if (openPolicyIndex === index) {
        openPolicyIndex = -1;
      } else {
        const rowRect = triggerBtn.getBoundingClientRect();
        const listRect = listEl.getBoundingClientRect();
        openPolicyDropup = listRect.bottom - rowRect.bottom < 170;
        openPolicyIndex = index;
      }
      renderList();
      return;
    }

    // 3. Row action buttons
    const button = event.target?.closest?.('[data-mr-action]');
    if (!button || button.disabled) return;
    const index = Number(button.dataset.mrIndex);
    const action = button.dataset.mrAction;
    const rule = rules[index];
    if (!rule) return;

    try {
      if (action === 'edit') {
        loadIntoComposer(rule, { asEdit: true, index });
        return;
      }
      if (action === 'duplicate') {
        loadIntoComposer(rule, { asEdit: false, index });
        return;
      }

      const next = structuredClone(rules);
      let undoLabel = '';

      if (action === 'delete') {
        const [removed] = next.splice(index, 1);
        editing = -1;
        $('#mr-edit-actions').hidden = true;
        $('.mr-add-actions').hidden = false;
        commit(next, { undoLabel: `删除 ${removed.type}`, keepDeletedNotice: true });
        setDeletedNotice(removed);
        return;
      } else if (action === 'top') {
        if (rule.type === 'MATCH') return;
        const [moved] = next.splice(index, 1);
        const firstInSec = next.findIndex((r) => r.position === rule.position);
        next.splice(firstInSec < 0 ? 0 : firstInSec, 0, moved);
        undoLabel = '置顶规则';
      } else if (action === 'up' || action === 'down') {
        const other = index + (action === 'up' ? -1 : 1);
        if (
          !next[other] ||
          next[other].position !== rule.position ||
          rule.type === 'MATCH' ||
          next[other].type === 'MATCH'
        ) {
          return;
        }
        [next[index], next[other]] = [next[other], next[index]];
        undoLabel = action === 'up' ? '上移规则' : '下移规则';
      } else if (action === 'position') {
        if (rule.type === 'MATCH') return;
        const moved = next.splice(index, 1)[0];
        moved.position = rule.position === 'prepend' ? 'append' : 'prepend';
        const fallback = next.findIndex((r) => r.type === 'MATCH');
        if (moved.position === 'prepend') next.unshift(moved);
        else next.splice(fallback < 0 ? next.length : fallback, 0, moved);
        undoLabel = `切换为${moved.position === 'prepend' ? '前置' : '后置'}`;
      }

      editing = -1;
      $('#mr-edit-actions').hidden = true;
      $('.mr-add-actions').hidden = false;
      commit(next, { undoLabel });
    } catch (e) {
      error(e.message);
    }
  });

  // Double-click rule row to edit
  listEl.addEventListener('dblclick', (event) => {
    if (event.target?.closest?.('button, .mr-policy-popover')) return;
    const rowEl = event.target?.closest?.('.mr-rule[data-mr-index]');
    if (!rowEl) return;
    const index = Number(rowEl.dataset.mrIndex);
    const rule = rules[index];
    if (!rule) return;
    loadIntoComposer(rule, { asEdit: true, index });
  });

  // Full HTML5 Drag-and-Drop (within section & across prepend <-> append)
  listEl.addEventListener('dragstart', (event) => {
    const rowEl = event.target?.closest?.('.mr-rule[draggable="true"]');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.mrIndex);
    if (!Number.isInteger(idx) || !rules[idx] || rules[idx].type === 'MATCH') {
      event.preventDefault();
      return;
    }
    dragIndex = idx;
    if (openPolicyIndex >= 0) {
      openPolicyIndex = -1;
      listEl.querySelectorAll('.mr-policy-popover').forEach((el) => el.remove());
    }
    rowEl.classList.add('is-dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(idx));
    }
  });

  listEl.addEventListener('dragover', (event) => {
    if (dragIndex < 0) return;
    const sectionEl = event.target?.closest?.('.mr-rule-section[data-mr-section]');
    if (!sectionEl) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

    clearDropIndicators();
    sectionEl.classList.add('is-drop-zone-over');

    const rowEl = event.target?.closest?.('.mr-rule[data-mr-index]');
    if (rowEl && sectionEl.contains(rowEl)) {
      const targetIdx = Number(rowEl.dataset.mrIndex);
      if (targetIdx === dragIndex) return;
      const isMatch = rowEl.classList.contains('is-match');
      const rect = rowEl.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const placement = isMatch ? 'before' : event.clientY < midY ? 'before' : 'after';
      rowEl.classList.add(placement === 'before' ? 'is-drop-before' : 'is-drop-after');
    }
  });

  listEl.addEventListener('dragleave', (event) => {
    const sectionEl = event.target?.closest?.('.mr-rule-section[data-mr-section]');
    if (sectionEl && !sectionEl.contains(event.relatedTarget)) {
      sectionEl.classList.remove('is-drop-zone-over');
    }
  });

  listEl.addEventListener('drop', (event) => {
    if (dragIndex < 0) return;
    event.preventDefault();
    const fromIdx = dragIndex;
    const sectionEl = event.target?.closest?.('.mr-rule-section[data-mr-section]');
    const rowEl = event.target?.closest?.('.mr-rule[data-mr-index]');
    let placement = 'end';
    let targetIdx = -1;

    if (rowEl && sectionEl?.contains(rowEl)) {
      targetIdx = Number(rowEl.dataset.mrIndex);
      const isMatch = rowEl.classList.contains('is-match');
      const rect = rowEl.getBoundingClientRect();
      placement = isMatch ? 'before' : event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    }

    const targetSection = sectionEl?.dataset.mrSection;
    clearDropIndicators();
    dragIndex = -1;

    if (targetSection === 'prepend' || targetSection === 'append') {
      reorderByDrag(fromIdx, targetSection, targetIdx, placement);
    }
  });

  listEl.addEventListener('dragend', () => {
    dragIndex = -1;
    clearDropIndicators();
    listEl.querySelectorAll('.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
  });

  // Advanced batch mode
  function setAdvanced(value) {
    advanced = value;
    $('#mr-normal').hidden = value;
    $('#mr-advanced').hidden = !value;
    $('#mr-advanced-toggle').textContent = value ? '返回可视编辑' : '高级批量编辑';
  }

  function readBatch() {
    let pre;
    let post;
    try {
      pre = parseManualRuleText($('#mr-prepend-text').value, 'prepend');
    } catch (e) {
      throw new Error(`前置规则：${e.message}`);
    }
    try {
      post = parseManualRuleText($('#mr-append-text').value, 'append');
    } catch (e) {
      throw new Error(`后置规则：${e.message}`);
    }
    return ordered([...pre, ...post]);
  }

  function applyBatch() {
    const next = readBatch();
    commit(next, { undoLabel: '高级批量编辑' });
    setAdvanced(false);
    cancelEdit();
    showFeedback(`已应用 ${next.length} 条规则`);
  }

  $('#mr-advanced-toggle').addEventListener('click', () => {
    try {
      if (advanced) {
        applyBatch();
        return;
      }
      cancelEdit();
      $('#mr-prepend-text').value = rules
        .filter((r) => r.position === 'prepend')
        .map(formatManualRule)
        .join('\n');
      $('#mr-append-text').value = rules
        .filter((r) => r.position === 'append')
        .map(formatManualRule)
        .join('\n');
      setAdvanced(true);
      error('');
    } catch (e) {
      error(e.message);
    }
  });

  $('#mr-batch-apply').addEventListener('click', () => {
    try {
      applyBatch();
    } catch (e) {
      error(e.message);
    }
  });

  $('#mr-batch-cancel').addEventListener('click', () => {
    setAdvanced(false);
    error('');
  });

  // Initial state sync
  typeChanged();
  syncPolicyPills();
  syncUndoButton();
  renderList();

  function setRules(list = []) {
    const normalized = list.length ? normalizeManualRules(structuredClone(list)) : [];
    editing = -1;
    $('#mr-edit-actions').hidden = true;
    $('.mr-add-actions').hidden = false;
    setAdvanced(false);
    commit(normalized, { undoLabel: '导入规则列表' });
    return rules.length;
  }

  function importRules(list = []) {
    const incoming = (list || []).map((item) => normalizeManualRule(item));
    if (!incoming.length) return { added: 0, skipped: 0 };

    const existingKeys = new Set(rules.map(ruleFingerprint));
    const toAdd = [];
    let skipped = 0;

    for (const r of incoming) {
      const key = ruleFingerprint(r);
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      existingKeys.add(key);
      toAdd.push(r);
    }

    if (!toAdd.length) {
      showFeedback('导入的规则均已存在，未重复添加');
      return { added: 0, skipped };
    }

    const next = structuredClone(rules);
    const preBatch = toAdd.filter((r) => r.position === 'prepend');
    const postNonMatch = toAdd.filter((r) => r.position === 'append' && r.type !== 'MATCH');
    const postMatch = toAdd.filter((r) => r.type === 'MATCH');

    if (preBatch.length) next.unshift(...preBatch);
    if (postNonMatch.length) {
      const fallback = next.findIndex((r) => r.type === 'MATCH');
      next.splice(fallback < 0 ? next.length : fallback, 0, ...postNonMatch);
    }
    if (postMatch.length && !next.some((r) => r.type === 'MATCH')) {
      next.push(postMatch[0]);
    }

    editing = -1;
    $('#mr-edit-actions').hidden = true;
    $('.mr-add-actions').hidden = false;
    setAdvanced(false);
    commit(next, { undoLabel: `导入 ${toAdd.length} 条规则` });
    showFeedback(`已导入 ${toAdd.length} 条规则${skipped ? `（跳过 ${skipped} 条重复）` : ''}`);
    return { added: toAdd.length, skipped };
  }

  return {
    read() {
      if (!advanced && editing >= 0) {
        error('请先更新当前规则，或取消编辑，再保存分组');
        throw new Error('请先更新当前规则，或取消编辑');
      }
      const value = advanced ? readBatch() : rules;
      return normalizeManualRules(value);
    },
    count() {
      return rules.length;
    },
    setRules,
    importRules,
  };
}
