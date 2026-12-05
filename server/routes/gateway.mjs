import {
  readJsonBody,
  safeDecodeURIComponent,
  sendError,
  sendJson,
} from '../http-utils.mjs';

export async function handleGatewayRoutes(ctx) {
  const { req, res, pathname, config, db, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // GET /api/gateway/routes
  if (method === 'GET' && pathname === '/api/gateway/routes') {
    const lanAutologinUrl = config.gateway?.lanAutologinUrl || '';
    return sendJson(res, 200, {
      routes: db.listGatewayRoutes(),
      gatewayUpstreamUrl: config.gateway?.upstreamUrl || '',
      cookieDomain: config.auth?.cookieDomain || '',
      lanAutologinUrl,
      lanAutologinConfigured: Boolean(lanAutologinUrl),
    });
  }

  const routeMatch = pathname.match(/^\/api\/gateway\/routes\/([^/]+)$/);
  if (!routeMatch) return false;

  const domain = safeDecodeURIComponent(routeMatch[1]).trim().toLowerCase();
  if (!domain) {
    return sendError(res, 400, 'Gateway route domain is required');
  }

  // PUT /api/gateway/routes/:domain
  if (method === 'PUT') {
    const body = await readJsonBody(req);
    const saved = db.upsertGatewayRoute({
      domain,
      serviceName: body.serviceName,
      upstreamUrl: body.upstreamUrl,
      authMode: body.authMode,
      tlsInsecure: Boolean(body.tlsInsecure),
      useLanAutologin: Boolean(body.useLanAutologin),
      icon: body.icon,
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    });

    db.addAudit({
      actor: user.username,
      module: 'gateway',
      action: 'upsert_route',
      target: saved.domain,
      detail: `authMode=${saved.authMode}, enabled=${saved.enabled ? 1 : 0}, upstream=${saved.upstreamUrl || '(none)'}`,
      status: 'ok',
    });

    return sendJson(res, 200, {
      ok: true,
      route: saved,
    });
  }

  // DELETE /api/gateway/routes/:domain
  if (method === 'DELETE') {
    const deleted = db.deleteGatewayRoute(domain);
    if (!deleted) {
      return sendError(res, 404, `Gateway route not found: ${domain}`);
    }

    db.addAudit({
      actor: user.username,
      module: 'gateway',
      action: 'delete_route',
      target: domain,
      detail: 'Deleted gateway route',
      status: 'ok',
    });

    return sendJson(res, 200, {
      ok: true,
      deleted: true,
      domain,
    });
  }

  return sendError(res, 405, 'Method not allowed');
}
