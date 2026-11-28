import { readJsonBody, safeDecodeURIComponent, sendJson } from '../http-utils.mjs';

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
  const { req, res, pathname, db, headscale, user } = ctx;
  const method = req.method;
  if (!user) return false;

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
    const result = await headscale.approveRoutes(id, routes);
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
