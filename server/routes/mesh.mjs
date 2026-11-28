import { readJsonBody, safeDecodeURIComponent, sendJson } from '../http-utils.mjs';
import { buildRuleState, normalizeRules, previewTarget, isExit, compileDomainPolicies, matchingDomain } from '../mesh-routing.mjs';
import { Resolver } from 'node:dns/promises';

// Serialize route mutations in this process, including the legacy approval endpoint.
const routeLocks = new Set();
async function withRouteLock(id, fn) {
  if (routeLocks.has(id)) throw Object.assign(new Error('此设备的路由正在保存，请稍后重试'), { statusCode: 409 });
  routeLocks.add(id);
  try { return await fn(); } finally { routeLocks.delete(id); }
}

const EXIT_ROUTES = new Set(['0.0.0.0/0', '::/0']);

function buildVpsTailscaleIndex(db) {
  const map = new Map();
  if (!db || typeof db.listNodes !== 'function') return map;
  const vpsNodes = db.listNodes();
  for (const v of vpsNodes) {
    const tsIp = String(v?.tailscaleIp || '').trim().toLowerCase();
    if (!tsIp || map.has(tsIp)) continue;
    // Strictly whitelist non-sensitive fields only (NEVER expose VPS credentials)
    map.set(tsIp, {
      id: String(v.id || ''),
      name: String(v.name || ''),
      region: String(v.region || ''),
      domain: String(v.domain || ''),
      publicIp: String(v.publicIp || ''),
      latencyMs: Number(v.latencyMs || 0),
    });
  }
  return map;
}

function enrichMeshNode(node, vpsByTsIp) {
  const ipAddresses = Array.from(
    new Set(
      [
        ...(Array.isArray(node.ipAddresses) ? node.ipAddresses : []),
        node.ipv4,
        node.ipv6,
      ]
        .map((ip) => String(ip || '').trim())
        .filter(Boolean)
    )
  );

  let linkedVps = null;
  const candidates = [node.ipv4, ...ipAddresses]
    .map((ip) => String(ip || '').trim().toLowerCase())
    .filter(Boolean);
  for (const ip of candidates) {
    if (vpsByTsIp.has(ip)) {
      linkedVps = vpsByTsIp.get(ip);
      break;
    }
  }

  const allIps = [];
  let v4Count = 0;
  let v6Count = 0;
  for (const ip of ipAddresses) {
    if (ip.includes(':')) {
      v6Count += 1;
      allIps.push({
        type: 'tailscale_v6',
        label: v6Count === 1 ? 'Tailscale IPv6' : `额外虚拟 IPv6 #${v6Count}`,
        value: ip,
      });
    } else {
      v4Count += 1;
      allIps.push({
        type: 'tailscale_v4',
        label: v4Count === 1 ? 'Tailscale IPv4' : `额外虚拟 IPv4 #${v4Count}`,
        value: ip,
      });
    }
  }

  if (linkedVps && linkedVps.publicIp) {
    allIps.push({
      type: 'public_ip',
      label: '关联公网 IP',
      value: linkedVps.publicIp,
      ...(linkedVps.domain ? { meta: linkedVps.domain } : {}),
    });
  } else if (linkedVps && linkedVps.domain) {
    allIps.push({
      type: 'public_ip',
      label: '关联公网域名',
      value: linkedVps.domain,
    });
  }

  const approvedSet = new Set(Array.isArray(node.approvedRoutes) ? node.approvedRoutes : []);
  const subnetCidrs = Array.from(
    new Set([
      ...(Array.isArray(node.approvedRoutes) ? node.approvedRoutes : []),
      ...(Array.isArray(node.availableRoutes) ? node.availableRoutes : []),
      ...(Array.isArray(node.pendingRoutes) ? node.pendingRoutes : []),
    ])
  ).filter((cidr) => cidr && !EXIT_ROUTES.has(cidr));

  for (const cidr of subnetCidrs) {
    allIps.push({
      type: 'subnet',
      label: '子网网段',
      value: cidr,
      approved: approvedSet.has(cidr),
    });
  }

  return {
    ...node,
    ipAddresses,
    linkedVps,
    allIps,
  };
}

export async function handleMeshRoutes(ctx) {
  const { req, res, pathname, db, headscale, headscaleDns, user } = ctx;
  const method = req.method;
  if (!user) return false;

  if (method === 'POST' && pathname === '/api/mesh/validate-routing-rule') {
    const body = await readJsonBody(req);
    const [rule] = normalizeRules([{ cidr: body.cidr, label: '', domains: [], enabled: false }]);
    return sendJson(res, 200, { cidr: rule.cidr });
  }

  async function liveOverview() {
    const overview = await headscale.getOverview();
    if (overview.status === 'error') throw Object.assign(new Error('无法获取控制端路由状态，请稍后刷新'), { statusCode: 503 });
    return overview;
  }

  async function dnsStatus() {
    try { return await headscaleDns.status(); }
    catch (err) { return { configured: false, effective: {}, managed: {}, revision: null, error: err.message }; }
  }
  function ruleState(node, dns) {
    const state = buildRuleState(node, db.getMeshRoutingRules(node.id));
    return { ...state, dns, rules: state.rules.map((row) => ({ ...row,
      domainStatus: !row.domains.length ? 'none' : !row.enabled ? 'disabled' : !dns.configured ? 'unavailable' : row.domains.every((d) => JSON.stringify(dns.effective[d]) === JSON.stringify(row.nameservers)) ? 'applied' : 'pending',
    })) };
  }

  const rulesMatch = pathname.match(/^\/api\/mesh\/nodes\/([^/]+)\/routing-rules$/);
  if (rulesMatch && (method === 'GET' || method === 'POST')) {
    const id = safeDecodeURIComponent(rulesMatch[1]);
    const getNode = (overview) => {
      const node = overview.nodes.find((n) => n.id === id);
      if (!node) throw Object.assign(new Error('设备不存在'), { statusCode: 404 });
      return node;
    };
    if (method === 'GET') {
      const [overview, dns] = await Promise.all([liveOverview(), dnsStatus()]);
      return sendJson(res, 200, ruleState(getNode(overview), dns));
    }
    const body = await readJsonBody(req);
    const rules = normalizeRules(body.rules);
    return withRouteLock('domain-policy', () => withRouteLock(id, async () => {
      const overview = await liveOverview();
      const node = getNode(overview);
      const before = buildRuleState(node, db.getMeshRoutingRules(id));
      if (body.revision !== before.revision) throw Object.assign(new Error('路由状态已变更，请刷新规则后重新编辑'), { statusCode: 409 });
      const routes = [...(node.approvedRoutes || []).filter(isExit), ...rules.filter((r) => r.enabled).map((r) => r.cidr)];
      const desiredNodes = overview.nodes.map((n) => n.id === id ? { ...n, approvedRoutes: routes } : n);
      const policies = compileDomainPolicies(desiredNodes, db.listMeshRoutingRules(), { nodeId: id, rules });
      let dns = await dnsStatus();
      const previousDns = dns;
      const hasDomains = Object.keys(policies).length || Object.keys(dns.managed || {}).length;
      if (hasDomains && !dns.configured) throw Object.assign(new Error(dns.error || 'DNS 配置服务不可用，规则尚未应用'), { statusCode: 503 });
      const dnsChanged = hasDomains && (JSON.stringify(policies) !== JSON.stringify(dns.managed) || dns.overrideLocalDns || dns.globalNameservers?.length);
      if (dnsChanged && body.dnsRevision !== dns.revision) throw Object.assign(new Error('DNS 状态已变更，请刷新规则后重新编辑'), { statusCode: 409 });
      let result, appliedDns = false;
      try {
        result = await headscale.approveRoutes(id, routes);
        if (dnsChanged) { dns = await headscaleDns.apply(policies, dns.revision); appliedDns = true; }
        db.saveMeshRoutingRules(id, rules);
      } catch (err) {
        const rollbackErrors = [];
        if (appliedDns) {
          try { await headscaleDns.apply(previousDns.managed, dns.revision); } catch { rollbackErrors.push('DNS'); }
        }
        if (result) {
          try { await headscale.approveRoutes(id, node.approvedRoutes || []); } catch { rollbackErrors.push('路由审批'); }
        }
        db.addAudit({ actor: user.username, module: 'mesh', action: 'save_routing_rules', target: id, detail: `规则应用失败；${rollbackErrors.length ? '恢复未确认：' + rollbackErrors.join('、') : '原路由审批已保留/恢复'}`, status: 'error' });
        if (rollbackErrors.length) throw Object.assign(new Error(`规则应用未完成，${rollbackErrors.join('、')}恢复未确认，请刷新检查实际状态`), { statusCode: 502 });
        throw err;
      }
      db.addAudit({ actor: user.username, module: 'mesh', action: 'save_routing_rules', target: id,
        detail: `已应用子网审批：[${routes.join(', ')}]；域名 DNS：[${Object.keys(policies).join(', ')}]；公网地址沿用客户端网络`, status: 'ok' });
      return sendJson(res, 200, ruleState(result.node, dns));
    }));
  }

  if (method === 'POST' && pathname === '/api/mesh/routing-preview') {
    const body = await readJsonBody(req);
    const [overview, dns] = await Promise.all([liveOverview(), dnsStatus()]);
    const domain = matchingDomain(body.target, dns.effective);
    const servers = domain ? dns.effective[domain] : null;
    let resolver;
    if (servers?.length) { resolver = new Resolver({ timeout: 1800, tries: 1 }); resolver.setServers(servers); }
    const result = await previewTarget(body.target, overview.nodes, resolver);
    return sendJson(res, 200, { ...result, ...(domain ? { source: 'policy-dns', matchedDomain: domain, nameservers: servers } : {}) });
  }

  // GET /api/mesh/overview
  if (method === 'GET' && pathname === '/api/mesh/overview') {
    const overview = await headscale.getOverview();
    const vpsByTsIp = buildVpsTailscaleIndex(db);
    const enrichedNodes = Array.isArray(overview.nodes)
      ? overview.nodes.map((n) => enrichMeshNode(n, vpsByTsIp))
      : [];
    return sendJson(res, 200, {
      ...overview,
      nodes: enrichedNodes,
    });
  }

  // POST /api/mesh/preauthkeys
  if (method === 'POST' && pathname === '/api/mesh/preauthkeys') {
    const body = await readJsonBody(req);
    const result = await headscale.createPreAuthKey(body);
    // Never log plaintext key to audit logs
    db.addAudit({
      actor: user.username,
      module: 'mesh',
      action: 'create_preauthkey',
      target: `${result.preAuthKey.user}#${result.preAuthKey.id}`,
      detail: `Created pre-auth key (reusable=${result.preAuthKey.reusable}, ephemeral=${result.preAuthKey.ephemeral})`,
      status: 'ok',
    });
    return sendJson(res, 201, result);
  }

  // POST /api/mesh/preauthkeys/expire
  if (method === 'POST' && pathname === '/api/mesh/preauthkeys/expire') {
    const body = await readJsonBody(req);
    const result = await headscale.expirePreAuthKey(body);
    db.addAudit({
      actor: user.username,
      module: 'mesh',
      action: 'expire_preauthkey',
      target: String(body.keyId || body.user || ''),
      detail: 'Expired Headscale pre-auth key',
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/mesh/nodes/:id/approve-routes
  const approveMatch = pathname.match(/^\/api\/mesh\/nodes\/([^/]+)\/approve-routes$/);
  if (method === 'POST' && approveMatch) {
    const id = safeDecodeURIComponent(approveMatch[1]);
    const body = await readJsonBody(req);
    const routes = Array.isArray(body.routes) ? body.routes : [];
    const result = await withRouteLock('domain-policy', () => withRouteLock(id, async () => {
      const overview = await liveOverview();
      const before = overview.nodes.find((n) => n.id === id);
      if (!before) throw Object.assign(new Error('设备不存在'), { statusCode: 404 });
      const result = await headscale.approveRoutes(id, routes);
      try {
        const nodes = overview.nodes.map((n) => n.id === id ? result.node : n);
        const policies = compileDomainPolicies(nodes, db.listMeshRoutingRules());
        const dns = await dnsStatus();
        const hasDomains = Object.keys(policies).length || Object.keys(dns.managed || {}).length;
        if (hasDomains && !dns.configured) throw Object.assign(new Error('DNS 服务不可用，无法同步域名规则'), { statusCode: 503 });
        if (hasDomains && (JSON.stringify(policies) !== JSON.stringify(dns.managed) || dns.overrideLocalDns || dns.globalNameservers?.length)) await headscaleDns.apply(policies, dns.revision);
      } catch (err) {
        try { await headscale.approveRoutes(id, before.approvedRoutes || []); }
        catch { throw Object.assign(new Error('审批与域名规则同步未完成，恢复未确认，请刷新检查'), { statusCode: 502 }); }
        throw err;
      }
      return result;
    }));
    const vpsByTsIp = buildVpsTailscaleIndex(db);
    if (result?.node) {
      result.node = enrichMeshNode(result.node, vpsByTsIp);
    }
    db.addAudit({
      actor: user.username,
      module: 'mesh',
      action: 'approve_routes',
      target: id,
      detail: `Approved routes: [${routes.join(', ')}]`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/mesh/nodes/:id/rename
  const renameMatch = pathname.match(/^\/api\/mesh\/nodes\/([^/]+)\/rename$/);
  if (method === 'POST' && renameMatch) {
    const id = safeDecodeURIComponent(renameMatch[1]);
    const body = await readJsonBody(req);
    const result = await headscale.renameNode(id, body.name);
    const vpsByTsIp = buildVpsTailscaleIndex(db);
    if (result?.node) {
      result.node = enrichMeshNode(result.node, vpsByTsIp);
    }
    db.addAudit({
      actor: user.username,
      module: 'mesh',
      action: 'rename_node',
      target: id,
      detail: `Renamed mesh node to "${body.name}"`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // DELETE /api/mesh/nodes/:id
  const deleteMatch = pathname.match(/^\/api\/mesh\/nodes\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const id = safeDecodeURIComponent(deleteMatch[1]);
    const result = await headscale.deleteNode(id);
    db.addAudit({
      actor: user.username,
      module: 'mesh',
      action: 'delete_node',
      target: id,
      detail: `Removed mesh node ${id}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  return false;
}
