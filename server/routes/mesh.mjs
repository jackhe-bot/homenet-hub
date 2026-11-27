import { readJsonBody, sendJson } from '../http-utils.mjs';

export async function handleMeshRoutes(ctx) {
  const { req, res, pathname, db, headscale, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // GET /api/mesh/overview
  if (method === 'GET' && pathname === '/api/mesh/overview') {
    const overview = await headscale.getOverview();
    return sendJson(res, 200, overview);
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
    const id = decodeURIComponent(approveMatch[1]);
    const body = await readJsonBody(req);
    const routes = Array.isArray(body.routes) ? body.routes : [];
    const result = await headscale.approveRoutes(id, routes);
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
    const id = decodeURIComponent(renameMatch[1]);
    const body = await readJsonBody(req);
    const result = await headscale.renameNode(id, body.name);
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
    const id = decodeURIComponent(deleteMatch[1]);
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
