import { readJsonBody, sendJson } from '../http-utils.mjs';

export async function handleOpenLuckyRoutes(ctx) {
  const { req, res, pathname, db, openlucky, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // GET /api/openlucky/overview
  if (method === 'GET' && pathname === '/api/openlucky/overview') {
    const overview = await openlucky.getOverview();
    return sendJson(res, 200, overview);
  }

  // GET /api/openlucky/backups
  if (method === 'GET' && pathname === '/api/openlucky/backups') {
    return sendJson(res, 200, { backups: openlucky.listBackups() });
  }

  // POST /api/openlucky/backup
  if (method === 'POST' && pathname === '/api/openlucky/backup') {
    const body = await readJsonBody(req);
    const backup = await openlucky.exportBackup(body.reason || 'manual');
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'export_backup',
      target: backup.filename,
      detail: `Snapshot saved (${backup.sizeBytes} bytes)`,
      status: 'ok',
    });
    return sendJson(res, 201, {
      ok: true,
      backupFile: backup.filename,
      sizeBytes: backup.sizeBytes,
    });
  }

  // POST /api/openlucky/web
  if (method === 'POST' && pathname === '/api/openlucky/web') {
    const body = await readJsonBody(req);
    const result = await openlucky.createWebRule(body);
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'create_web_rule',
      target: String(body.domain || ''),
      detail: `Created ${result.created.length} rule(s); pre-write backup: ${result.backupFile}`,
      status: 'ok',
    });
    return sendJson(res, 201, result);
  }

  // PUT /api/openlucky/web/:id
  const webIdMatch = pathname.match(/^\/api\/openlucky\/web\/([^/]+)$/);
  if (webIdMatch) {
    const id = decodeURIComponent(webIdMatch[1]);
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const result = await openlucky.updateWebRule(id, body);
      db.addAudit({
        actor: user.username,
        module: 'openlucky',
        action: 'update_web_rule',
        target: id,
        detail: `Updated rule; pre-write backup: ${result.backupFile}`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const result = await openlucky.deleteWebRule(id);
      db.addAudit({
        actor: user.username,
        module: 'openlucky',
        action: 'delete_web_rule',
        target: id,
        detail: `Deleted rule; pre-write backup: ${result.backupFile}`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
  }

  // POST /api/openlucky/certificates/:id/renew
  const renewMatch = pathname.match(/^\/api\/openlucky\/certificates\/([^/]+)\/renew$/);
  if (method === 'POST' && renewMatch) {
    const id = decodeURIComponent(renewMatch[1]);
    const result = await openlucky.renewCertificate(id);
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'renew_certificate',
      target: id,
      detail: `Triggered certificate renew; pre-write backup: ${result.backupFile}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  return false;
}
