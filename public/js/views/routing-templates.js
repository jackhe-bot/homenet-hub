import { apiPost, apiPatch, apiDelete } from '../api.js';
import {
  esc,
  badgeHtml,
  openModal,
  closeModal,
  confirmAction,
  toast,
  emptyStateHtml,
  bindSegmentedIndicators,
} from '../components.js';
import { manualRuleEditorHtml, mountManualRuleEditor } from '../manual-rule-editor.js';
import { normalizeManualRule } from '../manual-rule-model.js';

const split = (value) =>
  String(value || '')
    .split(/[\r\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);

const splitTokens = (value) =>
  String(value || '')
    .split(/[\r\n,;\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);

function policyBadgeTone(policy) {
  if (policy === 'DIRECT' || policy === 'PASS') return 'ok';
  if (policy === 'PROXY' || policy === 'AUTO') return 'accent';
  if (policy === 'REJECT' || policy === 'REJECT-DROP') return 'danger';
  return 'neutral';
}

const chips = (values) => values.map((value) => `<span class="rt-token mono">${esc(value)}</span>`).join('');

function groupKindMeta(kind) {
  if (kind === 'remote') return { label: 'GitHub 规则源', tone: 'accent' };
  if (kind === 'manual') return { label: '手动有序规则', tone: 'indigo' };
  return { label: '域名与网段', tone: 'teal' };
}

function groupCountSummary(group) {
  if (group.kind === 'remote') {
    const srcCount = (group.remoteSources || []).length;
    const ruleCount = (group.remoteSources || []).reduce((sum, s) => sum + Number(s.ruleCount || 0), 0);
    return `${srcCount} 个来源 · ${ruleCount} 条规则`;
  }
  if (group.kind === 'manual') {
    const list = group.manualRules || [];
    const pre = list.filter((r) => r.position === 'prepend').length;
    const post = list.filter((r) => r.position === 'append').length;
    return `${list.length} 条规则（前 ${pre} / 后 ${post}）`;
  }
  return `${(group.directDomains || []).length} 个域名 · ${(group.directCidrs || []).length} 个网段`;
}

export function routingSummary(item, { group = false } = {}) {
  if (!item) return '<span class="text-warn">模板不存在，请重新选择。</span>';
  return `${
    group ? '' : `<div class="rt-preview-lead">${esc(item.description || '选择规则分组，保存一套可复用的分流方案。')}</div>`
  }
    ${
      (item.groups || []).length
        ? `<div class="rt-preview-row"><span>组合分组</span><div>${chips(item.groups.map((g) => g.name))}</div></div>`
        : ''
    }
    <div class="rt-preview-row"><span>优先直连域名</span><div>${
      item.directDomains?.length ? chips(item.directDomains) : '<span class="muted">未额外指定</span>'
    }</div></div>
    <div class="rt-preview-row"><span>额外直连网段</span><div>${
      item.directCidrs?.length ? chips(item.directCidrs) : '<span class="muted">使用内网基础规则</span>'
    }</div></div>
    ${
      item.manualRules?.length
        ? `<div class="rt-preview-row"><span>手动规则</span><div>${chips([
            `${item.manualRules.filter((r) => r.position === 'prepend').length} 条前置`,
            `${item.manualRules.filter((r) => r.position === 'append').length} 条后置`,
          ])}</div></div>`
        : ''
    }
    <div class="rt-preview-foot">${
      group
        ? '可组合到多个模板；直连例外优先于公共规则。'
        : `内网、Tailscale 与 IPv6 内网始终直连 · ${item.baseTemplate === 'minimal' ? '极简分流' : '标准分流'}${
            item.remoteSources?.length
              ? ` · ${item.remoteSources.length} 个 GitHub 规则源`
              : item.builtin && item.baseTemplate === 'standard'
                ? ' · 内置公共规则'
                : ''
          }`
    }</div>`;
}

export function createRoutingTemplateManager({ state, refresh }) {
  const groupList = () => state.ruleGroups || [];
  const templateList = () => state.ruleTemplates || [];

  const compose = (item) => {
    const groups = (item.groupIds || [])
      .map((id) => groupList().find((group) => group.id === id))
      .filter(Boolean);
    return {
      ...item,
      groups,
      directDomains: [...new Set(groups.flatMap((group) => group.directDomains || []))],
      directCidrs: [...new Set(groups.flatMap((group) => group.directCidrs || []))],
      remoteSources: groups.flatMap((group) => group.remoteSources || []),
      manualRules: groups.flatMap((group) => group.manualRules || []),
    };
  };

  function currentList(mode) {
    return mode === 'groups' ? groupList() : templateList();
  }

  function filteredList(mode) {
    const list = currentList(mode);
    const q = String(state.routingQuery || '').trim().toLowerCase();
    if (!q) return list;
    return list.filter((item) => {
      const hay = [item.name, item.description, item.id, item.kind, item.baseTemplate]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function resolveSelected(mode, list) {
    const key = mode === 'groups' ? 'selectedGroupId' : 'selectedTemplateId';
    const currentId = state[key];
    const found = list.find((item) => item.id === currentId);
    if (found) return found;
    const fallback =
      mode === 'templates'
        ? list.find((item) => item.id === state.defaultTemplateId) || list[0] || null
        : list[0] || null;
    state[key] = fallback?.id || '';
    return fallback;
  }

  function render(root) {
    const mode = state.routingMode || 'templates';
    const templates = templateList();
    const groups = groupList();

    root.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <section class="bento-card" style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;">
          <div style="display:flex;flex-direction:column;gap:4px;min-width:220px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h3 style="margin:0;font-size:16px;font-weight:700;letter-spacing:-0.015em;">分流规则与模板工作台</h3>
              ${badgeHtml('Master-Detail', 'accent')}
            </div>
            <p class="muted" style="margin:0;font-size:12.5px;">先维护可复用规则分组，再勾选组合为订阅分流模板；左侧切换条目，右侧即时预览规则结构。</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <div class="seg-control" id="rt-mode-seg">
              <button type="button" data-rt-mode="templates" class="${mode === 'templates' ? 'active' : ''}">
                组合模板 <span class="mono muted" style="margin-left:4px;">${templates.length}</span>
              </button>
              <button type="button" data-rt-mode="groups" class="${mode === 'groups' ? 'active' : ''}">
                规则分组 <span class="mono muted" style="margin-left:4px;">${groups.length}</span>
              </button>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="rt-add">
              ${mode === 'groups' ? '+ 新建规则分组' : '+ 新建组合模板'}
            </button>
          </div>
        </section>

        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start;">
          <aside class="bento-card" style="flex:0 1 330px;min-width:260px;padding:14px;display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:13px;">${mode === 'groups' ? '全部规则分组' : '全部组合模板'}</strong>
              <span class="badge badge-neutral mono" id="rt-master-count">0</span>
            </div>
            <div class="search-box" style="width:100%;min-width:0;">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>
              <input id="rt-search" type="search" autocomplete="off" placeholder="${mode === 'groups' ? '筛选分组名称或类型…' : '筛选模板名称或说明…'}" value="${esc(state.routingQuery || '')}" />
            </div>
            <div id="rt-master-list" style="display:flex;flex-direction:column;gap:6px;max-height:540px;overflow-y:auto;padding-right:2px;"></div>
          </aside>

          <section class="bento-card" id="rt-detail-pane" style="flex:1 1 440px;min-width:0;padding:20px;display:flex;flex-direction:column;gap:16px;"></section>
        </div>
      </div>
    `;

    bindSegmentedIndicators(root);

    root.querySelectorAll('[data-rt-mode]').forEach((button) =>
      button.addEventListener('click', () => {
        const nextMode = button.dataset.rtMode;
        if (!nextMode || nextMode === state.routingMode) return;
        state.routingMode = nextMode;
        state.routingQuery = '';
        render(root);
      })
    );

    root.querySelector('#rt-add')?.addEventListener('click', () => (mode === 'groups' ? editGroup() : editTemplate()));

    const searchInput = root.querySelector('#rt-search');
    searchInput?.addEventListener('input', (e) => {
      state.routingQuery = e.target.value;
      renderMasterDetail(root, mode);
    });

    renderMasterDetail(root, mode);
  }

  function renderMasterDetail(root, mode) {
    const listEl = root.querySelector('#rt-master-list');
    const detailEl = root.querySelector('#rt-detail-pane');
    const countEl = root.querySelector('#rt-master-count');
    if (!listEl || !detailEl) return;

    const list = filteredList(mode);
    const total = currentList(mode).length;
    if (countEl) countEl.textContent = list.length === total ? `${total}` : `${list.length}/${total}`;

    const selected = resolveSelected(mode, list);

    if (!list.length) {
      listEl.innerHTML = `<div class="muted" style="padding:20px 10px;text-align:center;font-size:12px;">${
        state.routingQuery ? '没有匹配的条目，请调整关键词。' : mode === 'groups' ? '尚未创建规则分组' : '暂无可用模板'
      }</div>`;
    } else {
      listEl.innerHTML = list
        .map((item) => {
          const active = selected && selected.id === item.id;
          const isDefault = mode === 'templates' && item.id === state.defaultTemplateId;
          const meta = mode === 'groups' ? groupKindMeta(item.kind) : null;
          const subText =
            mode === 'groups'
              ? groupCountSummary(item)
              : `${item.baseTemplate === 'minimal' ? '极简分流' : '标准分流'} · ${(item.groups || []).length} 个分组`;
          const usageLabel = mode === 'groups' ? `${item.templateCount || 0} 模板` : `${item.inUseCount || 0} 订阅`;
          return `
            <button
              type="button"
              data-rt-select="${esc(item.id)}"
              style="width:100%;text-align:left;padding:11px 12px;border-radius:14px;border:1px solid ${
                active ? 'var(--accent-border)' : 'var(--ios-divider, var(--border-subtle))'
              };background:${
                active ? 'var(--accent-dim)' : 'var(--ios-surface-low, var(--bg-tonal))'
              };display:flex;flex-direction:column;gap:5px;transition:background-color 140ms ease,border-color 140ms ease;"
            >
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;">
                <strong class="truncate" style="font-size:13px;color:${active ? 'var(--accent-text)' : 'var(--text-primary)'};">${esc(item.name)}</strong>
                ${
                  mode === 'groups'
                    ? badgeHtml(meta.label, meta.tone)
                    : isDefault
                      ? badgeHtml('默认', 'accent')
                      : item.builtin
                        ? badgeHtml('内置', 'neutral')
                        : badgeHtml('自定义', 'teal')
                }
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;" class="muted">
                <span class="truncate">${esc(subText)}</span>
                <span class="mono" style="flex-shrink:0;">${esc(usageLabel)}</span>
              </div>
            </button>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-rt-select]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-rt-select');
          if (!id) return;
          state[mode === 'groups' ? 'selectedGroupId' : 'selectedTemplateId'] = id;
          renderMasterDetail(root, mode);
        });
      });
    }

    if (!selected) {
      detailEl.innerHTML = emptyStateHtml({
        title: mode === 'groups' ? '还没有规则分组' : '暂无选中的分流模板',
        desc:
          mode === 'groups'
            ? '先添加公司、家庭、GitHub 规则源或手动有序规则分组，再组合为订阅分流模板。'
            : '点击右上角「+ 新建组合模板」创建可复用的订阅分流方案。',
        actionHtml: `<button type="button" class="btn btn-primary btn-sm" id="rt-empty-create">${
          mode === 'groups' ? '+ 新建规则分组' : '+ 新建组合模板'
        }</button>`,
      });
      detailEl.querySelector('#rt-empty-create')?.addEventListener('click', () =>
        mode === 'groups' ? editGroup() : editTemplate()
      );
      return;
    }

    detailEl.innerHTML = mode === 'groups' ? renderGroupDetail(selected) : renderTemplateDetail(selected);

    detailEl.querySelectorAll('[data-rt-action]').forEach((button) =>
      button.addEventListener('click', () => act(button, mode))
    );
    detailEl.querySelectorAll('[data-rt-jump-group]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const gid = btn.getAttribute('data-rt-jump-group');
        if (!gid) return;
        state.routingMode = 'groups';
        state.selectedGroupId = gid;
        state.routingQuery = '';
        render(root);
      })
    );
  }

  function renderTemplateDetail(item) {
    const isDefault = item.id === state.defaultTemplateId;
    const boundGroups = item.groups || [];
    const directDomainCount = (item.directDomains || []).length;
    const directCidrCount = (item.directCidrs || []).length;
    const manualCount = (item.manualRules || []).length;
    const remoteCount = (item.remoteSources || []).length;

    return `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--ios-divider, var(--border-subtle));">
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h3 style="margin:0;font-size:18px;font-weight:700;letter-spacing:-0.02em;">${esc(item.name)}</h3>
            ${badgeHtml(isDefault ? '新订阅默认' : item.builtin ? '兼容内置模板' : '自定义组合模板', isDefault ? 'accent' : 'neutral')}
            ${badgeHtml(item.baseTemplate === 'minimal' ? '极简分流' : '标准分流', 'teal')}
          </div>
          <p class="muted" style="margin:6px 0 0;font-size:12.5px;">${esc(item.description || '选择规则分组，保存一套可复用的分流方案。')}</p>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${isDefault ? '' : action('default', item, '设为默认')}
          ${action('copy', item, '复制副本')}
          ${item.builtin ? '' : action('edit', item, '编辑模板')}
          ${item.builtin ? '' : action('delete', item, '删除', item.inUseCount > 0 || isDefault)}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;">
        <div class="tonal-panel" style="padding:12px 14px;border-radius:16px;">
          <div class="muted" style="font-size:11px;">关联订阅数</div>
          <div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;">${Number(item.inUseCount || 0)}</div>
        </div>
        <div class="tonal-panel" style="padding:12px 14px;border-radius:16px;">
          <div class="muted" style="font-size:11px;">组合分组数</div>
          <div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;">${boundGroups.length}</div>
        </div>
        <div class="tonal-panel" style="padding:12px 14px;border-radius:16px;">
          <div class="muted" style="font-size:11px;">直连例外（域/段）</div>
          <div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;">${directDomainCount} <span class="muted" style="font-size:12px;font-weight:500;">/ ${directCidrCount}</span></div>
        </div>
        <div class="tonal-panel" style="padding:12px 14px;border-radius:16px;">
          <div class="muted" style="font-size:11px;">手动 / 远程源</div>
          <div class="mono" style="font-size:20px;font-weight:700;margin-top:3px;">${manualCount} <span class="muted" style="font-size:12px;font-weight:500;">/ ${remoteCount}</span></div>
        </div>
      </div>

      ${
        boundGroups.length
          ? `<div style="display:flex;flex-direction:column;gap:8px;">
              <div style="font-size:12.5px;font-weight:650;">已组合的规则分组（点击跳转查看）</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;">
                ${boundGroups
                  .map((g) => {
                    const gm = groupKindMeta(g.kind);
                    return `
                      <button
                        type="button"
                        data-rt-jump-group="${esc(g.id)}"
                        class="tonal-panel"
                        style="text-align:left;padding:11px 13px;border-radius:14px;display:flex;flex-direction:column;gap:5px;border:1px solid var(--ios-divider, var(--border-subtle));"
                      >
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                          <strong class="truncate" style="font-size:12.5px;">${esc(g.name)}</strong>
                          ${badgeHtml(gm.label, gm.tone)}
                        </div>
                        <span class="muted" style="font-size:11.5px;">${esc(groupCountSummary(g))}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="rt-preview" style="border-radius:16px;padding:14px 16px;background:var(--ios-surface-low, var(--bg-tonal));border:1px solid var(--ios-divider, var(--border-subtle));">
        ${routingSummary(item)}
      </div>
    `;
  }

  function renderGroupDetail(item) {
    const meta = groupKindMeta(item.kind);
    const remote = item.kind === 'remote';
    const manual = item.kind === 'manual';
    const manualRules = item.manualRules || [];
    const preRules = manualRules.filter((r) => r.position === 'prepend');
    const postRules = manualRules.filter((r) => r.position === 'append');

    let bodyHtml = '';
    if (remote) {
      bodyHtml = `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:12.5px;font-weight:650;">已验证 GitHub 规则源 (${(item.remoteSources || []).length})</div>
          ${(item.remoteSources || [])
            .map(
              (source, index) => `
                <div class="tonal-panel" style="padding:13px 15px;border-radius:15px;display:flex;flex-direction:column;gap:6px;border:1px solid var(--ios-divider, var(--border-subtle));">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <strong style="font-size:13.5px;">${esc(source.name)}</strong>
                      ${badgeHtml(source.action || 'DIRECT', source.action === 'REJECT' ? 'danger' : source.action === 'PROXY' ? 'accent' : 'ok')}
                      ${badgeHtml(source.behavior || 'classical', 'neutral')}
                      ${badgeHtml(source.format === 'yaml' ? 'YAML' : 'TEXT', 'neutral')}
                    </div>
                    <span class="muted mono" style="font-size:11.5px;">已验证 ${Number(source.ruleCount || 0)} 条</span>
                  </div>
                  <div class="mono muted" style="font-size:11.5px;word-break:break-all;">${esc(source.url)}</div>
                  <div class="hint">RULE-SET 来源标识：<code class="mono">${esc(item.id)}_${index}</code></div>
                </div>
              `
            )
            .join('')}
        </div>
      `;
    } else if (manual) {
      const previewLimit = 12;
      const previewSlice = (list) =>
        list
          .slice(0, previewLimit)
          .map(
            (r, i) => `
              <div class="rg-manual-preview-row">
                <span class="mono rg-manual-preview-text"><span class="muted rg-manual-preview-idx">${i + 1}.</span>${esc(
                  r.type === 'MATCH' ? '最终兜底（MATCH）' : r.content
                )}</span>
                <div class="rg-manual-preview-badges">
                  <span class="badge badge-neutral mono">${esc(r.type)}</span>
                  ${badgeHtml(r.policy, policyBadgeTone(r.policy))}
                  ${(r.options || []).map((opt) => `<span class="rg-manual-preview-opt mono">${esc(opt)}</span>`).join('')}
                </div>
              </div>
            `
          )
          .join('');
      bodyHtml = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
          <div class="tonal-panel" style="padding:13px 14px;border-radius:16px;display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <strong style="font-size:12.5px;">前置规则（公共分流前）</strong>
              <span class="badge badge-accent mono">${preRules.length} 条</span>
            </div>
            ${
              preRules.length
                ? `${previewSlice(preRules)}${
                    preRules.length > previewLimit
                      ? `<div class="muted" style="font-size:11.5px;">还有 ${preRules.length - previewLimit} 条，点击「编辑分组」管理全部规则</div>`
                      : ''
                  }`
                : '<span class="muted" style="font-size:12px;">无前置规则</span>'
            }
          </div>
          <div class="tonal-panel" style="padding:13px 14px;border-radius:16px;display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <strong style="font-size:12.5px;">后置规则（兜底前）</strong>
              <span class="badge badge-neutral mono">${postRules.length} 条</span>
            </div>
            ${
              postRules.length
                ? `${previewSlice(postRules)}${
                    postRules.length > previewLimit
                      ? `<div class="muted" style="font-size:11.5px;">还有 ${postRules.length - previewLimit} 条，点击「编辑分组」管理全部规则</div>`
                      : ''
                  }`
                : '<span class="muted" style="font-size:12px;">无后置规则</span>'
            }
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="rt-preview" style="border-radius:16px;padding:14px 16px;background:var(--ios-surface-low, var(--bg-tonal));border:1px solid var(--ios-divider, var(--border-subtle));">
          ${routingSummary(item, { group: true })}
        </div>
      `;
    }

    return `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--ios-divider, var(--border-subtle));">
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h3 style="margin:0;font-size:18px;font-weight:700;letter-spacing:-0.02em;">${esc(item.name)}</h3>
            ${badgeHtml(meta.label, meta.tone)}
            <span class="badge badge-neutral mono">${Number(item.templateCount || 0)} 个模板使用</span>
          </div>
          <p class="muted" style="margin:6px 0 0;font-size:12.5px;">${esc(item.description || '可在多个组合模板中复用此规则分组。')}</p>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${action('copy', item, '复制副本')}
          ${action('edit', item, '编辑分组')}
          ${action('delete', item, '删除', item.templateCount > 0)}
        </div>
      </div>

      ${bodyHtml}
    `;
  }

  function action(type, item, label, disabled = false) {
    const cls = type === 'edit' ? 'primary' : type === 'delete' || type === 'default' ? 'ghost' : 'tonal';
    return `<button type="button" class="btn btn-${cls} btn-sm" data-rt-action="${type}" data-rt-id="${esc(item.id)}" ${
      disabled ? 'disabled title="请先移除关联或更换默认模板"' : ''
    }>${esc(label)}</button>`;
  }

  async function act(button, mode) {
    const item = currentList(mode).find((value) => value.id === button.dataset.rtId);
    if (!item) return;
    const type = button.dataset.rtAction;
    if (type === 'edit' || type === 'copy') {
      return mode === 'groups' ? editGroup(item, type === 'copy') : editTemplate(item, type === 'copy');
    }
    if (
      type === 'delete' &&
      !(await confirmAction({
        title: `删除「${item.name}」？`,
        message: '仅可删除未使用的项目，删除后不能恢复。',
        confirmLabel: '删除',
        danger: true,
      }))
    ) {
      return;
    }
    button.disabled = true;
    try {
      if (type === 'default') await apiPatch('/api/settings', { defaultRuleTemplate: item.id });
      if (type === 'delete') {
        await apiDelete(`/api/${mode === 'groups' ? 'rule-groups' : 'rule-templates'}/${encodeURIComponent(item.id)}`);
      }
      toast(type === 'default' ? `新订阅默认使用「${item.name}」` : '已删除', 'ok');
      await refresh();
    } catch (error) {
      toast(error.message || '操作失败', 'danger');
      button.disabled = false;
    }
  }

  function editTemplate(source = null, copy = false) {
    const editing = source && !source.builtin && !copy;
    const item = source || { name: '', description: '', baseTemplate: 'standard', groupIds: [] };
    const selected = new Set(
      source?.builtin
        ? groupList()
            .filter((group) => group.kind !== 'manual' && (source.baseTemplate === 'standard' || group.kind !== 'remote'))
            .map((group) => group.id)
        : item.groupIds || []
    );

    openModal({
      title: editing ? `编辑组合模板 · ${item.name}` : copy ? '复制组合模板' : '新建组合模板',
      width: 720,
      subtitle:
        editing && item.inUseCount
          ? `${item.inUseCount} 个关联订阅将在下次更新时使用修改后的模板。`
          : '直连例外优先，内网基础规则始终保留。',
      contentHtml: `<form id="rt-template-form" class="rt-editor">
        <div class="form-grid">
          <div class="field">
            <label for="rt-name">模板名称 *</label>
            <input id="rt-name" name="name" required maxlength="80" value="${esc(copy ? `${item.name} 副本` : item.name)}" placeholder="例如：公司 + 家庭 + 公共规则" />
          </div>
          <div class="field">
            <label for="rt-base">基础分流</label>
            <select id="rt-base" name="baseTemplate">
              <option value="standard" ${item.baseTemplate !== 'minimal' ? 'selected' : ''}>标准分流 · 国外服务走代理</option>
              <option value="minimal" ${item.baseTemplate === 'minimal' ? 'selected' : ''}>极简分流 · 国内直连，其余代理</option>
            </select>
          </div>
          <div class="field field-full">
            <label for="rt-description">模板说明</label>
            <input id="rt-description" name="description" maxlength="500" value="${esc(item.description || '')}" placeholder="适用设备或使用场景" />
          </div>
        </div>
        <fieldset class="rt-group-picker">
          <legend>选择要组合的规则分组</legend>
          ${
            groupList()
              .map(
                (group) =>
                  `<label class="rt-group-choice"><input type="checkbox" name="groupIds" value="${esc(group.id)}" ${
                    selected.has(group.id) ? 'checked' : ''
                  } /><span><strong>${esc(group.name)}</strong><small>${esc(groupCountSummary(group))}</small></span></label>`
              )
              .join('') || '<p class="muted">请先在「规则分组」页添加分组。</p>'
          }
        </fieldset>
        <div class="rt-preview" id="rt-preview" aria-live="polite"></div>
        <div class="modal-foot">
          <button type="button" class="btn btn-tonal" id="rt-cancel">取消</button>
          <button type="submit" class="btn btn-primary" id="rt-save">保存模板</button>
        </div>
      </form>`,
      onMount(modal) {
        const form = modal.querySelector('form');
        const read = () => {
          const fd = new FormData(form);
          return {
            name: fd.get('name'),
            description: fd.get('description'),
            baseTemplate: fd.get('baseTemplate'),
            groupIds: fd.getAll('groupIds'),
          };
        };
        const preview = () => {
          modal.querySelector('#rt-preview').innerHTML = routingSummary(compose(read()));
        };
        form.addEventListener('input', preview);
        form.addEventListener('change', preview);
        preview();
        bindSave(
          modal,
          form,
          editing ? `/api/rule-templates/${encodeURIComponent(item.id)}` : '/api/rule-templates',
          read,
          editing,
          '规则模板已保存'
        );
      },
    });
  }

  function sourceRow(source = {}) {
    return `<div class="rt-source-row">
      <div class="field"><label>来源名称<input data-source-name value="${esc(source.name || '')}" placeholder="例如：国内域名" maxlength="80" /></label></div>
      <div class="field rt-source-link"><label>GitHub 文件链接<input data-source-url type="url" value="${esc(source.url || '')}" placeholder="https://raw.githubusercontent.com/owner/repo/main/rules.list" /></label></div>
      <div class="field"><label>处理策略<select data-source-action>${['DIRECT', 'PROXY', 'REJECT']
        .map((value) => `<option value="${value}" ${source.action === value ? 'selected' : ''}>${value}</option>`)
        .join('')}</select></label></div>
      <div class="field"><label>内容类型<select data-source-behavior>${[
        ['classical', '混合规则'],
        ['domain', '仅域名'],
        ['ipcidr', '仅网段'],
      ]
        .map(([value, name]) => `<option value="${value}" ${source.behavior === value ? 'selected' : ''}>${name}</option>`)
        .join('')}</select></label></div>
      <div class="field"><label>文件格式<select data-source-format><option value="text" ${
        source.format !== 'yaml' ? 'selected' : ''
      }>文本 .list</option><option value="yaml" ${source.format === 'yaml' ? 'selected' : ''}>YAML payload</option></select></label></div>
      <button type="button" class="btn btn-ghost btn-sm rt-remove-source">移除来源</button>
    </div>`;
  }

  function directTagPanelHtml({ id, name, title, placeholder, hint, emptyText, values = [] }) {
    const cleanValues = [...new Set((values || []).map((v) => String(v || '').trim()).filter(Boolean))];
    return `<div class="rg-tag-card" data-rg-tag-panel="${esc(name)}" data-rg-empty="${esc(emptyText)}">
      <div class="rg-tag-head">
        <div class="rg-tag-title">
          <label for="${esc(id)}">${esc(title)}</label>
          <span class="badge badge-neutral mono" data-rg-count>${cleanValues.length} 项</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-rg-text-toggle>批量文本模式</button>
      </div>
      <div class="rg-tag-visual">
        <div class="rg-tag-input-row">
          <input type="text" class="mono" data-rg-add-input placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />
          <button type="button" class="btn btn-tonal btn-sm" data-rg-add-btn>+ 添加</button>
        </div>
        <div class="rg-tag-search-row">
          <input type="search" data-rg-filter-input placeholder="筛选已添加条目…" autocomplete="off" />
        </div>
        <div class="rg-chip-wall" data-rg-chip-wall></div>
        <div class="rg-tag-status" data-rg-status hidden></div>
      </div>
      <div class="rg-tag-text-wrap" hidden>
        <textarea id="${esc(id)}" name="${esc(name)}" rows="6" class="mono" placeholder="${esc(placeholder)}" spellcheck="false">${esc(cleanValues.join('\n'))}</textarea>
      </div>
      <span class="hint">${esc(hint)}</span>
    </div>`;
  }

  function mountDirectTagPanel(panelEl) {
    if (!panelEl) return { getItems: () => [] };
    const textarea = panelEl.querySelector('textarea');
    const visualEl = panelEl.querySelector('.rg-tag-visual');
    const textWrapEl = panelEl.querySelector('.rg-tag-text-wrap');
    const toggleBtn = panelEl.querySelector('[data-rg-text-toggle]');
    const addInput = panelEl.querySelector('[data-rg-add-input]');
    const addBtn = panelEl.querySelector('[data-rg-add-btn]');
    const filterInput = panelEl.querySelector('[data-rg-filter-input]');
    const chipWall = panelEl.querySelector('[data-rg-chip-wall]');
    const countBadge = panelEl.querySelector('[data-rg-count]');
    const statusEl = panelEl.querySelector('[data-rg-status]');
    const emptyText = panelEl.dataset.rgEmpty || '暂无条目';

    let items = [...new Set(splitTokens(textarea.value))];
    let textMode = false;
    let statusTimer = null;

    const showStatus = (msg) => {
      if (!statusEl) return;
      if (statusTimer) clearTimeout(statusTimer);
      if (!msg) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        return;
      }
      statusEl.textContent = msg;
      statusEl.hidden = false;
      statusTimer = setTimeout(() => {
        if (statusEl.isConnected) {
          statusEl.hidden = true;
          statusEl.textContent = '';
        }
      }, 2800);
    };

    const syncTextarea = () => {
      textarea.value = items.join('\n');
    };

    const renderChips = () => {
      const q = (filterInput?.value || '').trim().toLowerCase();
      const visible = q ? items.filter((val) => val.toLowerCase().includes(q)) : items;
      if (countBadge) {
        countBadge.textContent = q ? `${visible.length}/${items.length} 项` : `${items.length} 项`;
      }
      if (!chipWall) return;
      if (!visible.length) {
        chipWall.innerHTML = `<span class="rg-chip-empty">${esc(q ? '没有匹配的条目' : emptyText)}</span>`;
        return;
      }
      chipWall.innerHTML = visible
        .map(
          (val) =>
            `<span class="rg-chip mono"><span class="rg-chip-text">${esc(val)}</span><button type="button" class="rg-chip-del" data-rg-chip-del="${esc(val)}" aria-label="移除 ${esc(val)}" title="移除">×</button></span>`
        )
        .join('');
    };

    const addFromText = (rawText) => {
      const tokens = splitTokens(rawText);
      if (!tokens.length) return;
      const seen = new Set(items.map((x) => x.toLowerCase()));
      let added = 0;
      let skipped = 0;
      for (const token of tokens) {
        const key = token.toLowerCase();
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        items.push(token);
        added += 1;
      }
      syncTextarea();
      renderChips();
      if (added > 0) {
        showStatus(`已添加 ${added} 项${skipped ? `（忽略 ${skipped} 项重复）` : ''}`);
      } else if (skipped > 0) {
        showStatus('条目已存在，未重复添加');
      }
    };

    const commitInput = () => {
      if (!addInput) return;
      const val = addInput.value;
      if (!val.trim()) return;
      addFromText(val);
      addInput.value = '';
      addInput.focus();
    };

    addBtn?.addEventListener('click', commitInput);
    addInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitInput();
      }
    });
    addInput?.addEventListener('paste', (event) => {
      const pasted = event.clipboardData?.getData('text') || '';
      if (/[\r\n,;]/.test(pasted)) {
        event.preventDefault();
        addFromText(pasted);
        addInput.value = '';
      }
    });

    filterInput?.addEventListener('input', renderChips);
    filterInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.preventDefault();
    });

    chipWall?.addEventListener('click', (event) => {
      const btn = event.target?.closest?.('[data-rg-chip-del]');
      if (!btn) return;
      const target = btn.dataset.rgChipDel;
      items = items.filter((val) => val !== target);
      syncTextarea();
      renderChips();
    });

    textarea?.addEventListener('input', () => {
      items = [...new Set(splitTokens(textarea.value))];
      if (countBadge) countBadge.textContent = `${items.length} 项`;
    });

    toggleBtn?.addEventListener('click', () => {
      textMode = !textMode;
      if (textMode) {
        syncTextarea();
        visualEl.hidden = true;
        textWrapEl.hidden = false;
        toggleBtn.textContent = '返回标签视图';
        textarea.focus();
      } else {
        items = [...new Set(splitTokens(textarea.value))];
        syncTextarea();
        textWrapEl.hidden = true;
        visualEl.hidden = false;
        toggleBtn.textContent = '批量文本模式';
        renderChips();
      }
    });

    syncTextarea();
    renderChips();

    return {
      getItems: () => (textMode ? [...new Set(splitTokens(textarea.value))] : [...items]),
    };
  }

  function editGroup(source = null, copy = false) {
    const editing = source && !copy;
    const item = source || {
      name: '',
      description: '',
      kind: 'direct',
      directDomains: [],
      directCidrs: [],
      remoteSources: [],
      manualRules: [],
    };
    const ruleProviders = groupList()
      .filter((g) => g.kind === 'remote')
      .flatMap((g) =>
        (g.remoteSources || []).map((s, idx) => ({
          id: `${g.id}_${idx}`,
          label: `${g.name} · ${s.name || `来源 ${idx + 1}`}`,
          action: s.action || 'DIRECT',
        }))
      );

    openModal({
      title: editing ? `编辑规则分组 · ${item.name}` : copy ? '复制规则分组' : '新建规则分组',
      width: item.kind === 'manual' ? 1160 : 820,
      subtitle:
        editing && item.templateCount
          ? `此分组被 ${item.templateCount} 个模板使用，保存后将在关联订阅下次更新时生效。`
          : '域名和网段可重复用于多个模板；GitHub 来源保存前会校验；手动规则支持拖拽排序、快捷策略切换与批量编辑。',
      contentHtml: `<form id="rt-group-form" class="rt-editor">
        <div class="rg-compact-meta">
          <div class="field">
            <label for="rg-name">分组名称 *</label>
            <input id="rg-name" name="name" required maxlength="80" value="${esc(copy ? `${item.name} 副本` : item.name)}" placeholder="例如：公司规则" />
          </div>
          <div class="field">
            <label for="rg-kind">分组类型</label>
            <select id="rg-kind" name="kind">
              <option value="direct" ${item.kind === 'direct' ? 'selected' : ''}>直连域名与网段</option>
              <option value="remote" ${item.kind === 'remote' ? 'selected' : ''}>GitHub 公共规则源</option>
              <option value="manual" ${item.kind === 'manual' ? 'selected' : ''}>手动有序规则</option>
            </select>
          </div>
          <div class="field">
            <label for="rg-description">分组说明</label>
            <input id="rg-description" name="description" maxlength="500" value="${esc(item.description || '')}" placeholder="用途或适用场景（选填）" />
          </div>
        </div>
        <div id="rg-direct" class="rg-direct-wrap">
          <div class="rg-direct-grid">
            ${directTagPanelHtml({
              id: 'rg-domains',
              name: 'directDomains',
              title: '直连域名',
              placeholder: '输入域名后回车，或直接粘贴多行（如 sailyond.com）',
              hint: '自动匹配子域名（DOMAIN-SUFFIX），DNS 跟随系统 / VPN。',
              emptyText: '尚未添加直连域名，上方输入回车或粘贴多行即可添加。',
              values: item.directDomains || [],
            })}
            ${directTagPanelHtml({
              id: 'rg-cidrs',
              name: 'directCidrs',
              title: '额外直连网段',
              placeholder: '输入 CIDR 后回车，或粘贴多行（如 192.168.31.0/24）',
              hint: '支持 IPv4 / IPv6 CIDR；常见私网和 Tailscale 已默认直连。',
              emptyText: '尚未添加额外直连网段，上方输入回车或粘贴多行即可添加。',
              values: item.directCidrs || [],
            })}
          </div>
          <div class="rg-convert-bar">
            <span class="hint">需要设置 PROXY / REJECT、精细排序，或混合进程 / 规则集规则？</span>
            <button type="button" class="btn btn-tonal btn-sm" id="rg-convert-manual">转为手动有序规则 →</button>
          </div>
        </div>
        <div id="rg-remote">
          <div id="rg-sources">${((item.remoteSources || []).length ? item.remoteSources : [{}]).map(sourceRow).join('')}</div>
          <button type="button" class="btn btn-tonal btn-sm" id="rg-add-source">+ 添加 GitHub 来源</button>
          <p class="hint">保存前检查下载和规则格式；失效、空白或返回网页的来源不能保存。</p>
        </div>
        <div id="rg-manual">${manualRuleEditorHtml()}</div>
        <div class="modal-foot">
          <button type="button" class="btn btn-tonal" id="rt-cancel">取消</button>
          <button type="submit" class="btn btn-primary" id="rt-save">保存分组</button>
        </div>
      </form>`,
      onMount(modal) {
        const form = modal.querySelector('form');
        const kind = form.querySelector('[name="kind"]');
        const sourcesHost = form.querySelector('#rg-sources');
        const domainEditor = mountDirectTagPanel(form.querySelector('[data-rg-tag-panel="directDomains"]'));
        const cidrEditor = mountDirectTagPanel(form.querySelector('[data-rg-tag-panel="directCidrs"]'));
        const manualEditor = mountManualRuleEditor(form.querySelector('#rg-manual'), item.manualRules || [], {
          ruleProviders,
        });

        const toggle = () => {
          const remote = kind.value === 'remote';
          form.querySelector('#rg-direct').hidden = kind.value !== 'direct';
          form.querySelector('#rg-remote').hidden = !remote;
          form.querySelector('#rg-manual').hidden = kind.value !== 'manual';
          modal.closest('.modal').style.maxWidth = `${kind.value === 'manual' ? 1160 : 820}px`;
          form.querySelectorAll('[data-source-url]').forEach((field) => {
            field.required = remote;
            field.disabled = !remote;
          });
        };

        form.querySelector('#rg-convert-manual')?.addEventListener('click', () => {
          const domains = domainEditor.getItems();
          const cidrs = cidrEditor.getItems();
          const converted = [];
          try {
            for (const rawDomain of domains) {
              const cleaned = rawDomain.replace(/^\.+/, '');
              const isWildcard = /[*?]/.test(cleaned);
              converted.push(
                normalizeManualRule({
                  type: isWildcard ? 'DOMAIN-WILDCARD' : 'DOMAIN-SUFFIX',
                  content: cleaned,
                  policy: 'DIRECT',
                  position: 'prepend',
                  options: [],
                })
              );
            }
            for (const rawCidr of cidrs) {
              converted.push(
                normalizeManualRule({
                  type: rawCidr.includes(':') ? 'IP-CIDR6' : 'IP-CIDR',
                  content: rawCidr,
                  policy: 'DIRECT',
                  position: 'prepend',
                  options: ['no-resolve'],
                })
              );
            }
          } catch (e) {
            toast(`转换失败：${e.message}`, 'danger');
            return;
          }

          if (converted.length) {
            manualEditor.importRules(converted);
          }
          kind.value = 'manual';
          kind.dispatchEvent(new Event('change', { bubbles: true }));
          toast(
            converted.length
              ? `已将 ${converted.length} 条直连规则转为手动有序规则`
              : '已切换到手动有序规则编辑器',
            'ok'
          );
        });

        sourcesHost?.addEventListener('click', (event) => {
          const removeBtn = event.target?.closest?.('.rt-remove-source');
          if (!removeBtn) return;
          removeBtn.closest('.rt-source-row')?.remove();
        });

        kind.addEventListener('change', toggle);
        toggle();

        form.querySelector('#rg-add-source')?.addEventListener('click', () => {
          sourcesHost?.insertAdjacentHTML('beforeend', sourceRow());
          toggle();
        });

        const read = () => {
          const fd = new FormData(form);
          return {
            name: fd.get('name'),
            description: fd.get('description'),
            kind: fd.get('kind'),
            manualRules: kind.value === 'manual' ? manualEditor.read() : [],
            directDomains: split(fd.get('directDomains')),
            directCidrs: split(fd.get('directCidrs')),
            remoteSources: Array.from(form.querySelectorAll('.rt-source-row')).map((row) => ({
              name: row.querySelector('[data-source-name]').value,
              url: row.querySelector('[data-source-url]').value,
              action: row.querySelector('[data-source-action]').value,
              behavior: row.querySelector('[data-source-behavior]').value,
              format: row.querySelector('[data-source-format]').value,
            })),
          };
        };
        bindSave(
          modal,
          form,
          editing ? `/api/rule-groups/${encodeURIComponent(item.id)}` : '/api/rule-groups',
          read,
          editing,
          '规则分组已保存',
          () => (kind.value === 'remote' ? '校验并保存中…' : '保存中…')
        );
      },
    });
  }

  function bindSave(modal, form, url, read, editing, message, busyText = () => '保存中…') {
    modal.querySelector('#rt-cancel').addEventListener('click', () => closeModal(false));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = modal.querySelector('#rt-save');
      const text = button.textContent;
      button.disabled = true;
      button.textContent = busyText();
      try {
        if (editing) await apiPatch(url, read());
        else await apiPost(url, read());
        toast(message, 'ok');
        closeModal(false);
        await refresh();
      } catch (error) {
        toast(error.message || '保存失败', 'danger');
        button.disabled = false;
        button.textContent = text;
      }
    });
  }

  return { render };
}
