// Patch only telemetry surfaces. Keep cards, controls, dialogs and canvases alive.
function syncChildren(current, next) {
  const oldNodes = [...current.childNodes], newNodes = [...next.childNodes];
  for (let i = 0; i < Math.max(oldNodes.length, newNodes.length); i++) {
    const old = oldNodes[i], fresh = newNodes[i];
    if (!fresh) { old.remove(); continue; }
    if (!old) { current.appendChild(fresh.cloneNode(true)); continue; }
    if (old.nodeType !== fresh.nodeType || old.nodeName !== fresh.nodeName) {
      current.replaceChild(fresh.cloneNode(true), old); continue;
    }
    if (old.nodeType === 3 || old.nodeType === 8) {
      if (old.nodeValue !== fresh.nodeValue) old.nodeValue = fresh.nodeValue;
      continue;
    }
    if (old.nodeType !== 1) continue;
    const revealed = old.classList?.contains('revealed') && fresh.classList?.contains('reveal-item');
    for (const attr of [...old.attributes]) if (!fresh.hasAttribute(attr.name)) old.removeAttribute(attr.name);
    for (const attr of [...fresh.attributes]) if (old.getAttribute(attr.name) !== attr.value) old.setAttribute(attr.name, attr.value);
    if (revealed) old.classList.add('revealed');
    syncChildren(old, fresh);
  }
}

export function patchLiveHtml(element, html) {
  if (!element) return;
  const template = element.ownerDocument.createElement('template');
  template.innerHTML = html;
  syncChildren(element, template.content);
}

export function updateGuestUsage(root, vms, {renderMemory, renderDisk, fmtPct, fmtUptime}) {
  if (!root) return;
  const byKey = new Map(vms.map((vm) => [`${vm.node}:${vm.type}:${vm.vmid}`, vm]));
  const updateCpu = (cell, vm, table = false) => {
    if (!cell) return;
    const pct = Math.min(100, Math.max(0, Number(vm.cpuPct) || 0));
    const label = cell.querySelector(table ? '.mono' : '.pve-metric-head .mono');
    if (label) {
      if (table) label.innerHTML = `${fmtPct(pct)} <span class="muted">/ ${Number(vm.cpus) || 1}C</span>`;
      else label.textContent = `${fmtPct(pct)} · ${Number(vm.cpus) || 1} vCPU`;
    }
    const fill = cell.querySelector('.progress-fill');
    if (fill) {
      fill.classList.remove('danger', 'warn', 'ok');
      if (pct >= 90) fill.classList.add('danger'); else if (pct >= 75) fill.classList.add('warn');
      fill.style.width = `${Math.round(pct)}%`;
    }
  };
  const uptime = (vm, table) => vm.status === 'running' ? fmtUptime(vm.uptimeSec ?? vm.uptime ?? 0)
    : table ? '—' : ['paused','suspended'].includes(vm.status) ? '已挂起' : '已关机';
  for (const card of root.querySelectorAll('[data-card-key]')) {
    const vm = byKey.get(card.getAttribute('data-card-key'));
    if (!vm) continue;
    const rows = card.querySelectorAll('.pve-vm-meters > .pve-metric-row');
    updateCpu(rows[0], vm);
    patchLiveHtml(rows[1], renderMemory(vm));
    patchLiveHtml(rows[2], renderDisk(vm));
    const age = card.querySelector('.pve-vm-uptime');
    if (age) age.textContent = uptime(vm, false);
  }
  for (const row of root.querySelectorAll('tbody > tr')) {
    const key = row.querySelector('[data-pve-open-detail]')?.getAttribute('data-pve-open-detail');
    const vm = byKey.get(key);
    if (!vm) continue;
    const cells = [...row.children].filter((child) => child.tagName === 'TD');
    updateCpu(cells[2], vm, true);
    patchLiveHtml(cells[3], renderMemory(vm, {table:true}));
    patchLiveHtml(cells[4], renderDisk(vm, {table:true}));
    const age = row.querySelector('.pve-table-identity-meta');
    if (age) age.textContent = `${vm.node} · ${uptime(vm, true)}`;
  }
}
