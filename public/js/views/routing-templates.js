import { apiPost, apiPatch, apiDelete } from '../api.js';
import { esc, badgeHtml, openModal, closeModal, confirmAction, toast } from '../components.js';

import { manualRuleEditorHtml, mountManualRuleEditor } from '../manual-rule-editor.js';
import { formatManualRule } from '../manual-rule-model.js';

const split = (value) => String(value || '').split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
const chips = (values) => values.map((value) => `<span class="rt-token mono">${esc(value)}</span>`).join('');

export function routingSummary(item, { group = false } = {}) {
  if (!item) return '<span class="text-warn">模板不存在，请重新选择。</span>';
  return `${group ? '' : `<div class="rt-preview-lead">${esc(item.description || '选择规则分组，保存一套可复用的分流方案。')}</div>`}
    ${(item.groups || []).length ? `<div class="rt-preview-row"><span>组合分组</span><div>${chips(item.groups.map((group) => group.name))}</div></div>` : ''}
    <div class="rt-preview-row"><span>优先直连域名</span><div>${item.directDomains?.length ? chips(item.directDomains) : '<span class="muted">未额外指定</span>'}</div></div>
    <div class="rt-preview-row"><span>额外直连网段</span><div>${item.directCidrs?.length ? chips(item.directCidrs) : '<span class="muted">使用内网基础规则</span>'}</div></div>
    ${item.manualRules?.length ? `<div class="rt-preview-row"><span>手动规则</span><div>${chips([`${item.manualRules.filter(r=>r.position==='prepend').length} 条前置`,`${item.manualRules.filter(r=>r.position==='append').length} 条后置`])}</div></div>` : ''}
    <div class="rt-preview-foot">${group ? '可组合到多个模板；直连例外优先于公共规则。' : `内网、Tailscale 与 IPv6 内网始终直连 · ${item.baseTemplate === 'minimal' ? '极简分流' : '标准分流'}${item.remoteSources?.length ? ` · ${item.remoteSources.length} 个 GitHub 规则源` : item.builtin && item.baseTemplate === 'standard' ? ' · 内置公共规则' : ''}`}</div>`;
}

export function createRoutingTemplateManager({ state, refresh }) {
  const groupList = () => state.ruleGroups || [];
  const compose = (item) => {
    const groups = (item.groupIds || []).map((id) => groupList().find((group) => group.id === id)).filter(Boolean);
    return { ...item, groups, directDomains: [...new Set(groups.flatMap((group) => group.directDomains || []))],
      directCidrs: [...new Set(groups.flatMap((group) => group.directCidrs || []))], remoteSources: groups.flatMap((group) => group.remoteSources || []), manualRules: groups.flatMap((group) => group.manualRules || []) };
  };

  function render(root) {
    const mode = state.routingMode || 'templates';
    root.innerHTML = `<section class="bento-card rt-intro"><div><h3>规则分组与模板</h3>
      <p class="muted">先维护规则分组，再勾选组合为模板。新建订阅时选择模板，更新后仍保留这套分流方案。</p></div>
      <button type="button" class="btn btn-primary btn-sm" id="rt-add">${mode === 'groups' ? '+ 新建规则分组' : '+ 新建组合模板'}</button>
      <div class="rt-mode seg-control"><button type="button" data-rt-mode="templates" class="${mode === 'templates' ? 'active' : ''}">组合模板 ${state.ruleTemplates.length}</button><button type="button" data-rt-mode="groups" class="${mode === 'groups' ? 'active' : ''}">规则分组 ${groupList().length}</button></div>
    </section><div class="bento-grid-3 rt-grid">${mode === 'groups' ? groupList().map(groupCard).join('') : state.ruleTemplates.map(templateCard).join('')}</div>
    ${mode === 'groups' && !groupList().length ? '<section class="bento-card muted">还没有规则分组。先添加公司、家庭或 GitHub 分组，再组合模板。</section>' : ''}`;
    root.querySelectorAll('[data-rt-mode]').forEach((button) => button.addEventListener('click', () => { state.routingMode = button.dataset.rtMode; render(root); }));
    root.querySelector('#rt-add').addEventListener('click', () => mode === 'groups' ? editGroup() : editTemplate());
    root.querySelectorAll('[data-rt-action]').forEach((button) => button.addEventListener('click', () => act(button, mode)));
  }

  function templateCard(item) {
    const isDefault = item.id === state.defaultTemplateId;
    return `<article class="bento-card rt-card ${isDefault ? 'rt-card-default' : ''}"><div class="rt-card-heading"><h3>${esc(item.name)}</h3>${badgeHtml(isDefault ? '新订阅默认' : item.builtin ? '兼容模板' : '组合模板', isDefault ? 'accent' : 'neutral')}</div>
      <div class="rt-preview">${routingSummary(item)}</div><div class="rt-card-footer"><span class="muted">${item.inUseCount} 个订阅使用</span><div class="rt-card-actions">
      ${isDefault ? '' : action('default', item, '设为默认')}${action('copy', item, '复制')}${item.builtin ? '' : action('edit', item, '编辑') + action('delete', item, '删除', item.inUseCount > 0 || isDefault)}</div></div></article>`;
  }

  function groupCard(item) {
    const remote = item.kind === 'remote', manual = item.kind === 'manual';
    return `<article class="bento-card rt-card"><div class="rt-card-heading"><h3>${esc(item.name)}</h3>${badgeHtml(remote ? 'GitHub 规则源' : manual ? '手动有序规则' : '域名与网段', remote ? 'accent' : 'neutral')}</div>
      <p class="rt-preview-lead">${esc(item.description || '')}</p><div class="rt-preview">${remote ? item.remoteSources.map((source,index) => `<div class="rt-source-summary"><strong>${esc(source.name)}</strong>${badgeHtml(source.action, 'neutral')}<span class="muted">已验证 ${Number(source.ruleCount || 0)} 条规则</span><span class="mono rt-source-url">${esc(source.url)}</span><span class="hint">来源标识 <code>${esc(item.id)}_${index}</code></span></div>`).join('') : manual ? `<p class="muted">${item.manualRules.length} 条规则 · 前置 ${item.manualRules.filter(r=>r.position==='prepend').length} / 后置 ${item.manualRules.filter(r=>r.position==='append').length}</p>${item.manualRules.slice(0,3).map(r=>`<div class="rt-source-summary mono">${esc(formatManualRule(r))}</div>`).join('')}${item.manualRules.length>3?'<span class="muted">编辑以查看全部规则</span>':''}` : routingSummary(item, { group: true })}</div>
      <div class="rt-card-footer"><span class="muted">${item.templateCount} 个模板使用</span><div class="rt-card-actions">${action('copy', item, '复制')}${action('edit', item, '编辑')}${action('delete', item, '删除', item.templateCount > 0)}</div></div></article>`;
  }

  function action(type, item, label, disabled = false) {
    return `<button type="button" class="btn btn-${type === 'delete' || type === 'default' ? 'ghost' : 'tonal'} btn-sm" data-rt-action="${type}" data-rt-id="${esc(item.id)}" ${disabled ? 'disabled title="请先移除关联或更换默认模板"' : ''}>${label}</button>`;
  }

  async function act(button, mode) {
    const item = (mode === 'groups' ? groupList() : state.ruleTemplates).find((value) => value.id === button.dataset.rtId);
    if (!item) return;
    const type = button.dataset.rtAction;
    if (type === 'edit' || type === 'copy') return mode === 'groups' ? editGroup(item, type === 'copy') : editTemplate(item, type === 'copy');
    if (type === 'delete' && !await confirmAction({ title: `删除「${item.name}」？`, message: '仅可删除未使用的项目，删除后不能恢复。', confirmLabel: '删除', danger: true })) return;
    button.disabled = true;
    try {
      if (type === 'default') await apiPatch('/api/settings', { defaultRuleTemplate: item.id });
      if (type === 'delete') await apiDelete(`/api/${mode === 'groups' ? 'rule-groups' : 'rule-templates'}/${encodeURIComponent(item.id)}`);
      toast(type === 'default' ? `新订阅默认使用「${item.name}」` : '已删除', 'ok'); await refresh();
    } catch (error) { toast(error.message || '操作失败', 'danger'); button.disabled = false; }
  }

  function editTemplate(source = null, copy = false) {
    const editing = source && !source.builtin && !copy;
    const item = source || { name: '', description: '', baseTemplate: 'standard', groupIds: [] };
    const selected = new Set(source?.builtin ? groupList().filter((group) => group.kind !== 'manual' && (source.baseTemplate === 'standard' || group.kind !== 'remote')).map((group) => group.id) : item.groupIds || []);
    openModal({ title: editing ? `编辑组合模板 · ${item.name}` : copy ? '复制组合模板' : '新建组合模板', width: 680,
      subtitle: editing && item.inUseCount ? `${item.inUseCount} 个关联订阅将在下次更新时使用修改后的模板。` : '直连例外优先，内网基础规则始终保留。',
      contentHtml: `<form id="rt-template-form" class="rt-editor"><div class="form-grid">
        <div class="field"><label for="rt-name">模板名称 *</label><input id="rt-name" name="name" required maxlength="80" value="${esc(copy ? `${item.name} 副本` : item.name)}" placeholder="例如：公司 + 家庭 + 公共规则" /></div>
        <div class="field"><label for="rt-base">基础分流</label><select id="rt-base" name="baseTemplate"><option value="standard" ${item.baseTemplate !== 'minimal' ? 'selected' : ''}>标准分流 · 国外服务走代理</option><option value="minimal" ${item.baseTemplate === 'minimal' ? 'selected' : ''}>极简分流 · 国内直连，其余代理</option></select></div>
        <div class="field field-full"><label for="rt-description">模板说明</label><input id="rt-description" name="description" maxlength="500" value="${esc(item.description || '')}" placeholder="适用设备或使用场景" /></div></div>
        <fieldset class="rt-group-picker"><legend>选择要组合的规则分组</legend>${groupList().map((group) => `<label class="rt-group-choice"><input type="checkbox" name="groupIds" value="${esc(group.id)}" ${selected.has(group.id) ? 'checked' : ''} /><span><strong>${esc(group.name)}</strong><small>${group.kind === 'remote' ? `${group.remoteSources.length} 个已验证 GitHub 规则源` : group.kind === 'manual' ? `${group.manualRules.length} 条手动规则` : `${group.directDomains.length} 个域名 · ${group.directCidrs.length} 个网段`}</small></span></label>`).join('') || '<p class="muted">请先在「规则分组」页添加分组。</p>'}</fieldset>
        <div class="rt-preview" id="rt-preview" aria-live="polite"></div><div class="modal-foot"><button type="button" class="btn btn-tonal" id="rt-cancel">取消</button><button type="submit" class="btn btn-primary" id="rt-save">保存模板</button></div></form>`,
      onMount(modal) {
        const form = modal.querySelector('form');
        const read = () => { const fd = new FormData(form); return { name: fd.get('name'), description: fd.get('description'), baseTemplate: fd.get('baseTemplate'), groupIds: fd.getAll('groupIds') }; };
        const preview = () => { modal.querySelector('#rt-preview').innerHTML = routingSummary(compose(read())); };
        form.addEventListener('input', preview); form.addEventListener('change', preview); preview();
        bindSave(modal, form, editing ? `/api/rule-templates/${encodeURIComponent(item.id)}` : '/api/rule-templates', read, editing, '规则模板已保存');
      },
    });
  }

  function sourceRow(source = {}) {
    return `<div class="rt-source-row"><div class="field"><label>来源名称<input data-source-name value="${esc(source.name || '')}" placeholder="例如：国内域名" maxlength="80" /></label></div>
      <div class="field rt-source-link"><label>GitHub 文件链接<input data-source-url type="url" value="${esc(source.url || '')}" placeholder="https://raw.githubusercontent.com/owner/repo/main/rules.list" /></label></div>
      <div class="field"><label>处理策略<select data-source-action>${['DIRECT','PROXY','REJECT'].map((value) => `<option ${source.action === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label></div>
      <div class="field"><label>内容类型<select data-source-behavior>${[['classical','混合规则'],['domain','仅域名'],['ipcidr','仅网段']].map(([value,name]) => `<option value="${value}" ${source.behavior === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label></div>
      <div class="field"><label>文件格式<select data-source-format><option value="text" ${source.format !== 'yaml' ? 'selected' : ''}>文本 .list</option><option value="yaml" ${source.format === 'yaml' ? 'selected' : ''}>YAML payload</option></select></label></div>
      <button type="button" class="btn btn-ghost btn-sm rt-remove-source">移除来源</button></div>`;
  }

  function editGroup(source = null, copy = false) {
    const editing = source && !copy;
    const item = source || { name: '', description: '', kind: 'direct', directDomains: [], directCidrs: [], remoteSources: [], manualRules: [] };
    openModal({ title: editing ? `编辑规则分组 · ${item.name}` : copy ? '复制规则分组' : '新建规则分组', width: item.kind === 'manual' ? 1080 : 760,
      subtitle: editing && item.templateCount ? `此分组被 ${item.templateCount} 个模板使用，保存后将在关联订阅下次更新时生效。` : '域名和网段可重复用于多个模板；GitHub 来源保存前会校验；手动规则可前置、后置及批量编辑。',
      contentHtml: `<form id="rt-group-form" class="rt-editor"><div class="form-grid">
        <div class="field"><label for="rg-name">分组名称 *</label><input id="rg-name" name="name" required maxlength="80" value="${esc(copy ? `${item.name} 副本` : item.name)}" placeholder="例如：公司规则" /></div>
        <div class="field"><label for="rg-kind">分组类型</label><select id="rg-kind" name="kind"><option value="direct" ${item.kind === 'direct' ? 'selected' : ''}>直连域名与网段</option><option value="remote" ${item.kind === 'remote' ? 'selected' : ''}>GitHub 公共规则源</option><option value="manual" ${item.kind === 'manual' ? 'selected' : ''}>手动有序规则</option></select></div>
        <div class="field field-full"><label for="rg-description">分组说明</label><input id="rg-description" name="description" maxlength="500" value="${esc(item.description || '')}" /></div></div>
        <div id="rg-direct" class="form-grid"><div class="field"><label for="rg-domains">直连域名</label><textarea id="rg-domains" name="directDomains" rows="4" class="mono" placeholder="sailyond.com">${esc(item.directDomains.join('\n'))}</textarea><span class="hint">每行一个，包含子域名，DNS 跟随系统 / VPN。</span></div><div class="field"><label for="rg-cidrs">额外直连网段</label><textarea id="rg-cidrs" name="directCidrs" rows="4" class="mono" placeholder="192.168.31.0/24">${esc(item.directCidrs.join('\n'))}</textarea><span class="hint">IPv4 / IPv6 CIDR；常见私网和 Tailscale 已默认直连。</span></div></div>
        <div id="rg-remote"><div id="rg-sources">${(item.remoteSources.length ? item.remoteSources : [{}]).map(sourceRow).join('')}</div><button type="button" class="btn btn-tonal btn-sm" id="rg-add-source">+ 添加 GitHub 来源</button><p class="hint">保存前检查下载和规则格式；失效、空白或返回网页的来源不能保存。</p></div>
        <div id="rg-manual">${manualRuleEditorHtml()}</div>
        <div class="modal-foot"><button type="button" class="btn btn-tonal" id="rt-cancel">取消</button><button type="submit" class="btn btn-primary" id="rt-save">保存分组</button></div></form>`,
      onMount(modal) {
        const form = modal.querySelector('form'), kind = form.querySelector('[name="kind"]');
        const manualEditor = mountManualRuleEditor(form.querySelector('#rg-manual'), item.manualRules || []);
        const toggle = () => { const remote = kind.value === 'remote'; form.querySelector('#rg-direct').hidden = kind.value !== 'direct'; form.querySelector('#rg-remote').hidden = !remote; form.querySelector('#rg-manual').hidden = kind.value !== 'manual'; modal.closest('.modal').style.maxWidth = (kind.value === 'manual' ? 1080 : 760) + 'px'; form.querySelectorAll('[data-source-url]').forEach((field) => { field.required = remote; field.disabled = !remote; }); };
        const bindRemove = () => { form.querySelectorAll('.rt-remove-source').forEach((button) => { button.onclick = () => button.closest('.rt-source-row').remove(); }); };
        kind.addEventListener('change', toggle); toggle(); bindRemove();
        form.querySelector('#rg-add-source').addEventListener('click', () => { form.querySelector('#rg-sources').insertAdjacentHTML('beforeend', sourceRow()); bindRemove(); toggle(); });
        const read = () => { const fd = new FormData(form); return { name: fd.get('name'), description: fd.get('description'), kind: fd.get('kind'), manualRules: kind.value === 'manual' ? manualEditor.read() : [], directDomains: split(fd.get('directDomains')), directCidrs: split(fd.get('directCidrs')), remoteSources: Array.from(form.querySelectorAll('.rt-source-row')).map((row) => ({ name: row.querySelector('[data-source-name]').value, url: row.querySelector('[data-source-url]').value, action: row.querySelector('[data-source-action]').value, behavior: row.querySelector('[data-source-behavior]').value, format: row.querySelector('[data-source-format]').value })) }; };
        bindSave(modal, form, editing ? `/api/rule-groups/${encodeURIComponent(item.id)}` : '/api/rule-groups', read, editing, '规则分组已保存', () => kind.value === 'remote' ? '校验并保存中…' : '保存中…');
      },
    });
  }

  function bindSave(modal, form, url, read, editing, message, busyText = () => '保存中…') {
    modal.querySelector('#rt-cancel').addEventListener('click', () => closeModal(false));
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); const button = modal.querySelector('#rt-save'), text = button.textContent; button.disabled = true; button.textContent = busyText();
      try { if (editing) await apiPatch(url, read()); else await apiPost(url, read()); toast(message, 'ok'); closeModal(false); await refresh(); }
      catch (error) { toast(error.message || '保存失败', 'danger'); button.disabled = false; button.textContent = text; }
    });
  }
  return { render };
}
