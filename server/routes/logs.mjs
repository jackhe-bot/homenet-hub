import { readJsonBody, safeDecodeURIComponent, sendError, sendJson } from '../http-utils.mjs';

export async function handleLogsRoutes(ctx) {
  const { req, res, pathname, url, db, scheduler, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // GET /api/logs/unified
  if (method === 'GET' && pathname === '/api/logs/unified') {
    const rawHours = url.searchParams.get('hours');
    const hours =
      rawHours === null || rawHours === ''
        ? 24
        : rawHours === 'all' || rawHours === '0'
          ? 0
          : Math.max(0, Number(rawHours) || 24);
    const category = url.searchParams.get('category') || 'all';
    const source = url.searchParams.get('source') || 'all';
    const severity = url.searchParams.get('severity') || 'all';
    const retentionTier =
      url.searchParams.get('retention') || url.searchParams.get('retentionTier') || 'all';
    const search = url.searchParams.get('search') || '';
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 200)));
    const includeAudits = ['1', 'true', 'yes'].includes(
      String(url.searchParams.get('includeAudits') || '').toLowerCase()
    );
    const forceRefresh = ['1', 'true'].includes(
      String(url.searchParams.get('refresh') || '').toLowerCase()
    );

    if (scheduler && typeof scheduler.ingestExternalAnomalies === 'function') {
      await scheduler
        .ingestExternalAnomalies({
          hours: hours > 0 ? Math.min(720, hours) : 720,
          force: forceRefresh,
        })
        .catch(() => {});
    }

    const result = db.listSecurityEvents({
      hours,
      category,
      source,
      severity,
      retentionTier,
      search,
      limit,
    });

    const audits = includeAudits ? db.listAudits({ limit: Math.min(120, limit) }) : [];

    return sendJson(res, 200, {
      hours: result.hours,
      retentionDays: result.retentionDays,
      summary: result.summary,
      items: result.items,
      audits,
    });
  }

  // POST /api/logs/prune
  if (method === 'POST' && pathname === '/api/logs/prune') {
    const stats = db.pruneExpiredLogs();
    db.addAudit({
      actor: user.username,
      module: 'logs',
      action: 'prune_expired_logs',
      target: `retention=${stats.retentionDays}d`,
      detail: `Pruned ${stats.prunedEvents} expired standard event(s) and ${stats.prunedAudits} old audit(s); kept ${stats.permanentKept} permanent/pinned event(s)`,
      status: 'ok',
    });
    return sendJson(res, 200, {
      ok: true,
      ...stats,
    });
  }

  // POST /api/logs/:id/pin
  const pinMatch = pathname.match(/^\/api\/logs\/([^/]+)\/pin$/);
  if (method === 'POST' && pinMatch) {
    const id = safeDecodeURIComponent(pinMatch[1]);
    const body = await readJsonBody(req);
    if (typeof body.pinned !== 'boolean') {
      return sendError(res, 400, 'pinned boolean is required');
    }
    const event = db.setSecurityEventPinned(id, body.pinned);
    if (!event) {
      return sendError(res, 404, 'Security event not found');
    }
    db.addAudit({
      actor: user.username,
      module: 'logs',
      action: body.pinned ? 'pin_security_event' : 'unpin_security_event',
      target: id,
      detail: `${body.pinned ? 'Pinned' : 'Unpinned'} event "${event.title}"`,
      status: 'ok',
    });
    return sendJson(res, 200, { ok: true, event });
  }

  return false;
}
