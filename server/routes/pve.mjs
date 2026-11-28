import { readJsonBody, safeDecodeURIComponent, sendError, sendJson } from '../http-utils.mjs';

export async function handlePveRoutes(ctx) {
  const { req, res, pathname, url, db, pve, vncProxy, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // ==================== Multi-Host PVE Configuration ====================

  // GET /api/pve/hosts
  if (method === 'GET' && pathname === '/api/pve/hosts') {
    return sendJson(res, 200, {
      hosts: db.listPveHosts(),
    });
  }

  // POST /api/pve/hosts
  if (method === 'POST' && pathname === '/api/pve/hosts') {
    const body = await readJsonBody(req);
    const host = db.createPveHost(body);
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'create_host',
      target: `${host.name} (${host.id})`,
      detail: `Added PVE host ${host.url} (tlsInsecure=${host.tlsInsecure}, protectedVmids=[${host.protectedVmids.join(',')}])`,
      status: 'ok',
    });
    return sendJson(res, 201, { ok: true, host });
  }

  // POST /api/pve/hosts/test
  if (method === 'POST' && pathname === '/api/pve/hosts/test') {
    const body = await readJsonBody(req);
    const result = await pve.testHostConnection({
      id: body.id || '',
      url: body.url || '',
      apiToken: body.apiToken || '',
      tlsInsecure: body.tlsInsecure,
    });
    return sendJson(res, 200, result);
  }

  // PATCH / DELETE /api/pve/hosts/:id
  const hostIdMatch = pathname.match(/^\/api\/pve\/hosts\/([^/]+)$/);
  if (hostIdMatch) {
    const id = safeDecodeURIComponent(hostIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const updated = db.updatePveHost(id, body);
      if (!updated) {
        return sendError(res, 404, 'PVE host not found');
      }
      const changedKeys = Object.keys(body).filter((k) => k !== 'apiToken');
      if (body.apiToken) changedKeys.push('apiToken(updated)');
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'update_host',
        target: `${updated.name} (${updated.id})`,
        detail: `Updated PVE host fields: ${changedKeys.join(', ') || 'none'}`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true, host: updated });
    }
    if (method === 'DELETE') {
      const existing = db.getPveHost(id);
      const deleted = db.deletePveHost(id);
      if (!deleted) {
        return sendError(res, 404, 'PVE host not found');
      }
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'delete_host',
        target: `${existing?.name || id} (${id})`,
        detail: `Deleted PVE host ${existing?.url || id}`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true });
    }
  }

  // ==================== Cluster Overview & Guest Operations ====================

  // GET /api/pve/overview?hostId=
  if (method === 'GET' && pathname === '/api/pve/overview') {
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const overview = await pve.getOverview({ hostId });
    return sendJson(res, 200, overview);
  }

  // GET /api/pve/nodes/:node/:type/:vmid/detail
  const detailMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/detail$/);
  if (method === 'GET' && detailMatch) {
    const node = safeDecodeURIComponent(detailMatch[1]);
    const type = safeDecodeURIComponent(detailMatch[2]);
    const vmid = safeDecodeURIComponent(detailMatch[3]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const detail = await pve.getGuestDetail(node, type, vmid, { hostId });
    return sendJson(res, 200, detail);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/power
  const powerMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/power$/);
  if (method === 'POST' && powerMatch) {
    const node = safeDecodeURIComponent(powerMatch[1]);
    const type = safeDecodeURIComponent(powerMatch[2]);
    const vmid = safeDecodeURIComponent(powerMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.powerAction(node, type, vmid, body.action, {
      forceProtected: body.forceProtected === true,
      confirmVmName: typeof body.confirmVmName === 'string' ? body.confirmVmName : '',
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: `pve_power_${result.action}`,
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Executed ${result.action} on ${result.vmName} (upid=${result.upid || 'n/a'})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/snapshots
  const snapCreateMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots$/);
  if (method === 'POST' && snapCreateMatch) {
    const node = safeDecodeURIComponent(snapCreateMatch[1]);
    const type = safeDecodeURIComponent(snapCreateMatch[2]);
    const vmid = safeDecodeURIComponent(snapCreateMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.createSnapshot(node, type, vmid, {
      snapname: body.snapname,
      description: body.description || '',
      vmstate: Boolean(body.vmstate),
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_create',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Created snapshot "${result.snapname}" on ${result.vmName}`,
      status: 'ok',
    });
    return sendJson(res, 201, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/snapshots/:snapname/rollback
  const snapRollbackMatch = pathname.match(
    /^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots\/([^/]+)\/rollback$/
  );
  if (method === 'POST' && snapRollbackMatch) {
    const node = safeDecodeURIComponent(snapRollbackMatch[1]);
    const type = safeDecodeURIComponent(snapRollbackMatch[2]);
    const vmid = safeDecodeURIComponent(snapRollbackMatch[3]);
    const snapname = safeDecodeURIComponent(snapRollbackMatch[4]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.rollbackSnapshot(node, type, vmid, snapname, {
      forceProtected: body.forceProtected === true,
      confirmVmName: typeof body.confirmVmName === 'string' ? body.confirmVmName : '',
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_rollback',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Rolled back ${result.vmName} to snapshot "${result.snapname}"`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // DELETE /api/pve/nodes/:node/:type/:vmid/snapshots/:snapname
  const snapDeleteMatch = pathname.match(
    /^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots\/([^/]+)$/
  );
  if (method === 'DELETE' && snapDeleteMatch) {
    const node = safeDecodeURIComponent(snapDeleteMatch[1]);
    const type = safeDecodeURIComponent(snapDeleteMatch[2]);
    const vmid = safeDecodeURIComponent(snapDeleteMatch[3]);
    const snapname = safeDecodeURIComponent(snapDeleteMatch[4]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.deleteSnapshot(node, type, vmid, snapname, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_delete',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Deleted snapshot "${result.snapname}" from ${result.vmName}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/vnc-session
  const vncSessionMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/vnc-session$/);
  if (method === 'POST' && vncSessionMatch) {
    if (!user.sessionToken) {
      return sendError(
        res,
        403,
        'VNC console requires an active browser login session cookie'
      );
    }
    const node = safeDecodeURIComponent(vncSessionMatch[1]);
    const type = safeDecodeURIComponent(vncSessionMatch[2]);
    const vmid = safeDecodeURIComponent(vncSessionMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();

    const proxyInfo = await pve.createVncProxy(node, type, vmid, { hostId });
    const session = vncProxy.issueSession({
      adminSessionToken: user.sessionToken,
      username: user.username,
      hostId: proxyInfo.hostId,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      port: proxyInfo.port,
      vncTicket: proxyInfo.ticket,
      isDemo: proxyInfo.isDemo,
    });

    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_vnc_open',
      target: `${proxyInfo.hostId}/${proxyInfo.node}/${proxyInfo.type}/${proxyInfo.vmid}`,
      detail: `Issued single-use VNC WebSocket session for ${proxyInfo.vmName} (ttl=${session.expiresInSec}s)`,
      status: 'ok',
    });

    // Strictly return only ephemeral wsPath & display metadata (NEVER PVE_API_TOKEN, vncTicket, or internal PVE_URL)
    return sendJson(res, 200, {
      ok: true,
      wsPath: session.wsPath,
      expiresInSec: session.expiresInSec,
      hostId: proxyInfo.hostId,
      hostName: proxyInfo.hostName,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      vmName: proxyInfo.vmName,
      isDemo: proxyInfo.isDemo,
    });
  }

  return false;
}
