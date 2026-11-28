import { apiGet, apiPost } from './api.js';
import { esc, copyText, toast } from './components.js';

const statusText = { unadvertised: '待设备发布', unapproved: '未批准', offline: '设备离线', distributed: '已发布 · 已批准' };
const domainStatusText = { applied: '域名 DNS 已应用', pending: '域名 DNS 待应用', disabled: '域名规则未启用', unavailable: 'DNS 服务未连接', none: '未配置域名' };

export function routingPanelHtml() {
  return `<section class="mesh-routing" aria-label="分流规则管理">
    <header class="mr-heading"><div><span class="mr-eyebrow">SUBNET ROUTING</span><h3>分流规则</h3></div><span class="badge badge-accent">按目标 IP 选路</span></header>
    <div class="mr-flow" aria-label="选路方式"><div><span class="mr-flow-dot"></span><span>命中已发布、已批准的网段</span><strong>经组网网关访问</strong></div><div><span class="mr-flow-dot is-default"></span><span>其他目标地址</span><strong>沿用客户端原有网络</strong></div></div>
    <p class="mr-help">域名先解析为 IP，再匹配网段；更具体的网段优先。未命中网段的地址沿用原有网络，默认出口节点需另行选择。</p>
    <div class="mr-tabs" role="tablist" aria-label="分流工具"><button type="button" role="tab" id="mr-rules-tab" aria-controls="mr-rules" aria-selected="true">规则管理</button><button type="button" role="tab" id="mr-preview-tab" aria-controls="mr-preview" aria-selected="false" tabindex="-1">选路预览</button></div>
    <div id="mr-rules" role="tabpanel" aria-labelledby="mr-rules-tab"><p class="muted" id="mr-loading">正在读取控制端规则…</p><div id="mr-editor" hidden></div></div>
    <div id="mr-preview" role="tabpanel" aria-labelledby="mr-preview-tab" hidden>
      <form id="mr-preview-form" class="mr-preview-form"><label for="mr-target">输入 IP 或完整域名</label><div class="mr-input-action"><input id="mr-target" placeholder="gitlab.sailyond.com 或 10.0.3.222" required maxlength="253"><button class="btn btn-primary" type="submit">预览选路</button></div></form>
      <div class="mr-examples"><span>试一下</span>${['10.0.3.222', 'gitlab.sailyond.com', '1.1.1.1'].map((v) => `<button type="button" class="btn btn-ghost btn-sm" data-mr-example="${v}">${v}</button>`).join('')}</div>
      <p class="mr-help">命中已应用的域名规则时，预览使用该规则指定的 DNS；其余域名使用管理服务器 DNS。客户端需接收 DNS 和子网路由，且网关能够访问目标；预览不等于客户端连通性测试。</p>
      <div id="mr-preview-result" aria-live="polite"></div>
    </div>
    <p id="mr-message" class="mr-message" aria-live="polite"></p>
  </section>`;
}

export async function mountRoutingPanel(root, node, onSaved) {
  const editor = root.querySelector('#mr-editor');
  const message = root.querySelector('#mr-message');
  let state, rows = [], dirty = false, busy = false;
  const endpoint = `/api/mesh/nodes/${encodeURIComponent(node.id)}/routing-rules`;
  const say = (text, error = false) => { message.textContent = text; message.classList.toggle('is-error', error); };
  const markDirty = () => { dirty = true; say('有未应用的修改。点击“保存并应用规则”后生效。'); };

  const tabs = [...root.querySelectorAll('.mr-tabs [role="tab"]')];
  function selectTab(tab) {
    tabs.forEach((t) => { const active = t === tab; t.setAttribute('aria-selected', String(active)); t.tabIndex = active ? 0 : -1; root.querySelector(`#${t.getAttribute('aria-controls')}`).hidden = !active; });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const t = tabs[e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + 1) % tabs.length]; selectTab(t); t.focus(); } });
  });

  function command() {
    const routes = [...new Set([...state.advertisedRoutes, ...rows.filter((r) => r.enabled).map((r) => r.cidr)])];
    const suffix = `set --advertise-routes=${routes.length ? routes.join(',') : '""'}`;
    return `# 在此网关的管理员 PowerShell 中执行\n& "$env:ProgramFiles\\Tailscale\\tailscale.exe" ${suffix}\n\n# Linux / macOS\nsudo tailscale ${suffix}`;
  }
  function renderCommand() { root.querySelector('#mr-command').textContent = command(); }
  function render() {
    editor.hidden = false;
    editor.innerHTML = `<div class="mr-list-head"><span>${esc(state.nodeName)} · ${rows.length} 条子网规则</span><button type="button" class="btn btn-ghost btn-sm" id="mr-reload">刷新规则</button></div>
      <div class="mr-dns-state ${state.dns?.configured ? '' : 'is-error'}">${state.dns?.configured ? '已连接 Headscale DNS 配置服务 · 规则下发至整个组网' : esc(state.dns?.error || 'DNS 配置服务未连接，不能应用域名规则')}</div>
      <div class="mr-rule-list">${rows.length ? rows.map((r, i) => `<article class="mr-rule" data-mr-row="${i}">
        <div class="mr-rule-head"><code>${esc(r.cidr)}</code><span class="badge ${r.status === 'distributed' ? 'badge-ok' : 'badge-neutral'}">${esc(statusText[r.status] || '待保存')}</span><label class="mr-enable"><input type="checkbox" data-mr-field="enabled" ${r.enabled ? 'checked' : ''} aria-label="批准 ${esc(r.cidr)}">批准</label>${!r.advertised ? '<button type="button" class="btn btn-ghost btn-sm" data-mr-remove>移除</button>' : ''}</div>
        <div class="mr-rule-fields"><label>规则名称<input data-mr-field="label" value="${esc(r.label)}" maxlength="60" placeholder="例如：公司内网"></label><label>生效域名（含子域名）<input data-mr-field="domains" value="${esc(r.domains.join(', '))}" placeholder="例如：sailyond.com" maxlength="3100"></label></div>
        <div class="mr-domain-policy"><label>此域名使用的 DNS 服务器<input data-mr-field="nameservers" value="${esc((r.nameservers || ['1.1.1.1', '1.0.0.1']).join(', '))}" placeholder="1.1.1.1, 1.0.0.1" maxlength="200"></label><span class="badge ${r.domainStatus === 'applied' ? 'badge-ok' : 'badge-neutral'}">${esc(domainStatusText[r.domainStatus] || '待保存应用')}</span></div>
        ${r.status === 'unadvertised' ? '<p class="mr-help">需在此网关发布该网段；仅批准不会使路由生效。</p>' : ''}
      </article>`).join('') : '<p class="mr-help">还没有子网规则。添加网段后，在此设备上发布即可将它作为网关。</p>'}</div>
      <p class="mr-help">保存后将域名及其子域名的 DNS 真正下发至组网客户端。解析到所配私有网段时走网关，公网地址沿用原有网络。取消“批准”会同时撤销此规则的域名 DNS；其他规则仍可能覆盖同一域名或地址。</p>
      <form id="mr-add-form" class="mr-add-form"><strong>添加子网规则</strong><div class="mr-input-action"><label class="sr-only" for="mr-new-cidr">子网 CIDR</label><input id="mr-new-cidr" placeholder="网段 CIDR，例如 10.8.0.0/16" required maxlength="64"><button class="btn btn-tonal" type="submit">＋ 添加网段</button></div><p class="mr-help">支持 IPv4 / IPv6。新增网段默认批准，保存前可取消；默认出口在高级审批中配置。</p></form>
      <p class="mr-help">域名 DNS 变更会短暂重启 Headscale 控制端及其内置中继，客户端随后自动重连；只修改名称或未涉及 DNS 的审批不会触发。</p>
      <div class="mr-save-row"><span class="mr-help">应用 DNS 与子网审批</span><button type="button" class="btn btn-primary" id="mr-save">保存并应用规则</button></div>
      <details class="mr-command-details"><summary>设备发布命令与接入说明</summary><p class="mr-help">页面不能直接修改远端设备。命令保留设备目前发布的网段，并添加已勾选的网段；发布列表会整体替换，请核对后执行。Linux 网关还需开启 IP 转发。</p><pre id="mr-command"></pre><button type="button" class="btn btn-tonal btn-sm" id="mr-copy-command">复制命令</button><p class="mr-help">Windows / Linux 客户端需启用接收 DNS 与子网路由：<code>tailscale set --accept-dns=true --accept-routes=true</code>。iPad / iPhone 需开启 Use Tailscale DNS 和子网路由。管理端无法确认每台客户端的本地设置。</p></details>`;
    renderCommand();
    editor.querySelectorAll('[data-mr-row]').forEach((el) => {
      const index = Number(el.dataset.mrRow);
      el.querySelectorAll('[data-mr-field]').forEach((input) => input.addEventListener('input', () => {
        const key = input.dataset.mrField;
        rows[index][key] = key === 'enabled' ? input.checked : ['domains', 'nameservers'].includes(key) ? input.value.split(/[,，\s]+/).filter(Boolean) : input.value;
        if (['domains', 'nameservers', 'enabled'].includes(key)) { const badge = el.querySelector('.mr-domain-policy .badge'); badge.textContent = '修改未应用'; badge.className = 'badge badge-neutral'; }
        markDirty(); renderCommand();
      }));
      el.querySelector('[data-mr-remove]')?.addEventListener('click', () => { rows.splice(index, 1); markDirty(); render(); });
    });
    editor.querySelector('#mr-reload').addEventListener('click', async () => {
      if (dirty && !window.confirm('刷新会丢弃尚未保存的修改，继续吗？')) return;
      await load();
    });
    editor.querySelector('#mr-copy-command').addEventListener('click', () => copyText(command(), '已复制设备发布命令'));
    editor.querySelector('#mr-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = editor.querySelector('#mr-new-cidr');
      try {
        // Server validation and normalization, without persisting or changing approvals.
        const result = await apiPost('/api/mesh/validate-routing-rule', { cidr: input.value });
        if (rows.some((r) => r.cidr === result.cidr)) throw new Error('该网段已在规则列表中');
        if (rows.length >= 64) throw new Error('最多配置 64 条子网规则');
        rows.push({ cidr: result.cidr, label: '', domains: [], nameservers: ['1.1.1.1', '1.0.0.1'], enabled: true, advertised: false, status: 'draft' });
        markDirty(); render();
        editor.querySelector('.mr-rule:last-child input[data-mr-field="label"]')?.focus();
      } catch (err) { say(err.message, true); }
    });
    editor.querySelector('#mr-save').addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      const button = editor.querySelector('#mr-save'); button.disabled = true; button.textContent = '正在保存…';
      // Freeze inputs while the exact displayed revision is being submitted.
      editor.querySelectorAll('input,button').forEach((el) => { el.disabled = true; });
      try {
        state = await apiPost(endpoint, { revision: state.revision, dnsRevision: state.dns?.revision, rules: rows.map(({ cidr, label, domains, nameservers, enabled }) => ({ cidr, label, domains, nameservers, enabled })) });
        rows = structuredClone(state.rules); dirty = false; render();
        say('规则已应用至控制端。客户端需接收 DNS 和子网路由；新网段仍需设备发布。');
        toast('已应用域名 DNS 与子网审批', 'ok');
        await onSaved?.();
      } catch (err) { say(err.message, true); editor.querySelectorAll('input,button').forEach((el) => { el.disabled = false; }); button.textContent = '保存并应用规则'; }
      finally { busy = false; }
    });
  }
  async function load() {
    try { state = await apiGet(endpoint); if (!root.isConnected) return; rows = structuredClone(state.rules); dirty = false; root.querySelector('#mr-loading').hidden = true; render(); say(''); }
    catch (err) { say(err.message, true); root.querySelector('#mr-loading').innerHTML = '<button type="button" class="btn btn-tonal btn-sm">重试加载规则</button>'; root.querySelector('#mr-loading button').onclick = load; }
  }

  const previewForm = root.querySelector('#mr-preview-form');
  previewForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = previewForm.querySelector('button'); button.disabled = true;
    const output = root.querySelector('#mr-preview-result'); output.textContent = '正在解析并匹配已保存的控制端路由…';
    try {
      const result = await apiPost('/api/mesh/routing-preview', { target: root.querySelector('#mr-target').value });
      output.innerHTML = `<p class="mr-help">${result.source === 'ip' ? '直接匹配 IP' : result.source === 'policy-dns' ? `已应用域名规则 ${esc(result.matchedDomain)} · DNS ${esc(result.nameservers.join(', '))}` : '管理服务器 DNS 解析'} · 使用已保存规则</p>${result.answers.map((a) => `<div class="mr-result ${a.kind !== 'default' ? 'is-mesh' : ''}"><strong class="mono">${esc(a.ip)}</strong><span>${a.kind === 'mesh' ? '→ 组网子网路由' : a.kind === 'peer' ? '→ 组网设备地址' : '→ 客户端原有网络'}</span>${a.matches.map((m) => `<small>${esc(m.cidr)} · ${esc(m.nodeName)} · ${m.online ? '设备在线' : '设备离线，当前不可用'}</small>`).join('')}${a.pending.length ? '<small>存在未发布的审批，尚不能据此转发</small>' : ''}</div>`).join('')}`;
    } catch (err) { output.textContent = err.message; }
    finally { button.disabled = false; }
  });
  root.querySelectorAll('[data-mr-example]').forEach((button) => button.addEventListener('click', () => { root.querySelector('#mr-target').value = button.dataset.mrExample; previewForm.requestSubmit(); }));
  await load();
}


