import { hashPassword, sanitizeNextPath, verifyPassword } from '../auth.mjs';
import { readJsonBody, sendError, sendJson } from '../http-utils.mjs';

// Constant-time scrypt placeholder so unknown-user logins take equivalent CPU time
const DUMMY_PASSWORD_HASH = hashPassword('homenet-dummy-timing-guard-v1');

export async function handleAuthRoutes(ctx) {
  const { req, res, pathname, url, config, db, auth, user } = ctx;
  const method = req.method;

  // GET /api/auth/status (public)
  if (method === 'GET' && pathname === '/api/auth/status') {
    const settings = db.getSettings();
    const setupRequired = auth.isSetupRequired();
    const isAuthenticated = Boolean(user);
    return sendJson(res, 200, {
      authenticated: isAuthenticated,
      setupRequired,
      user: user
        ? {
            id: user.id,
            username: user.username,
            role: user.role,
            authMethod: user.authMethod,
          }
        : null,
      oidc: {
        enabled: config.oidc.enabled,
        providerName: config.oidc.providerName,
        loginUrl: '/auth/oidc/login',
      },
      app: {
        name: config.appName,
        version: config.version,
        baseUrl: isAuthenticated ? (settings.baseUrl || config.baseUrl || '') : '',
        openluckyPublicUrl: isAuthenticated ? (settings.openluckyPublicUrl || config.openlucky.publicUrl || '') : '',
        headplanePublicUrl: isAuthenticated ? (settings.headplanePublicUrl || config.headscale.headplanePublicUrl || '') : '',
        demoMode: config.demoMode,
      },
    });
  }

  // POST /api/auth/setup (public only while setupRequired === true)
  if (method === 'POST' && pathname === '/api/auth/setup') {
    if (!auth.isSetupRequired()) {
      return sendError(res, 403, 'Initial setup has already been completed');
    }
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');

    if (!username || username.length < 2 || username.length > 64) {
      return sendError(res, 400, 'Username must be between 2 and 64 characters');
    }
    if (password.length < 8) {
      return sendError(res, 400, 'Password must be at least 8 characters');
    }

    const created = db.createUser({
      username,
      passwordHash: hashPassword(password),
      role: 'admin',
    });
    const session = db.createSession({
      userId: created.id,
      username: created.username,
      role: created.role,
      authMethod: 'password',
      ttlHours: config.sessionTtlHours,
    });
    auth.issueSessionCookie(req, res, session);

    db.addAudit({
      actor: created.username,
      module: 'auth',
      action: 'initial_setup',
      target: created.username,
      detail: 'Created initial administrator account',
      status: 'ok',
    });

    return sendJson(res, 201, {
      ok: true,
      user: {
        id: created.id,
        username: created.username,
        role: created.role,
        authMethod: 'password',
      },
    });
  }

  // POST /api/auth/login (public, rate-limited per IP)
  if (method === 'POST' && pathname === '/api/auth/login') {
    if (auth.isSetupRequired()) {
      return sendError(res, 403, 'Setup required before login', { setupRequired: true });
    }
    const rate = auth.checkLoginRateLimit(req);
    if (!rate.allowed) {
      db.recordSecurityEvent({
        category: 'attack',
        source: 'auth',
        severity: 'danger',
        host: String(req.headers.host || '').split(':')[0],
        method: 'POST',
        path: '/api/auth/login',
        statusCode: 429,
        clientIp: rate.ip || '',
        title: '登录暴破触发 IP 限速拦截 (429)',
        detail: `来源 IP ${rate.ip || 'unknown'} 在限速窗口内失败过多，已触发防爆破限速拦截 (Retry-After: ${rate.retryAfterSec}s)`,
        retentionTier: 'permanent',
      });
      return sendJson(
        res,
        429,
        {
          ok: false,
          error: 'Too many login attempts. Please try again later.',
          retryAfterSec: rate.retryAfterSec,
        },
        { 'Retry-After': String(rate.retryAfterSec) }
      );
    }

    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');

    const account = db.getUserByUsername(username);
    const passwordOk = account
      ? verifyPassword(password, account.password_hash)
      : (verifyPassword(password, DUMMY_PASSWORD_HASH), false);
    if (!account || !passwordOk) {
      auth.recordLoginFailure(rate.ip);
      db.recordSecurityEvent({
        category: 'auth_fail',
        source: 'auth',
        severity: 'warn',
        host: String(req.headers.host || '').split(':')[0],
        method: 'POST',
        path: '/api/auth/login',
        statusCode: 401,
        clientIp: rate.ip || '',
        title: `管理员登录认证失败 (${username || 'anonymous'})`,
        detail: '管理端登录用户名或密码校验失败',
        retentionTier: 'standard',
      });
      db.addAudit({
        actor: username || 'anonymous',
        module: 'auth',
        action: 'login_failed',
        target: rate.ip,
        detail: 'Invalid username or password',
        status: 'error',
      });
      return sendError(res, 401, 'Invalid username or password');
    }

    auth.resetLoginRateLimit(rate.ip);
    const session = db.createSession({
      userId: account.id,
      username: account.username,
      role: account.role,
      authMethod: 'password',
      ttlHours: config.sessionTtlHours,
    });
    auth.issueSessionCookie(req, res, session);

    db.addAudit({
      actor: account.username,
      module: 'auth',
      action: 'login',
      target: rate.ip,
      detail: 'Authenticated with username and password',
      status: 'ok',
    });

    const rawNext = body.next ?? url.searchParams.get('next');
    const safeNext =
      rawNext !== undefined && rawNext !== null && String(rawNext).trim() !== ''
        ? sanitizeNextPath(String(rawNext), { cookieDomain: config.auth?.cookieDomain })
        : undefined;

    return sendJson(res, 200, {
      ok: true,
      ...(safeNext !== undefined ? { next: safeNext } : {}),
      user: {
        id: account.id,
        username: account.username,
        role: account.role,
        authMethod: 'password',
      },
    });
  }

  // POST /api/auth/logout
  if (method === 'POST' && pathname === '/api/auth/logout') {
    if (user) {
      ctx.personalLock?.clearSession?.(user);
    }
    if (user?.sessionToken) {
      db.deleteSession(user.sessionToken);
      db.addAudit({
        actor: user.username,
        module: 'auth',
        action: 'logout',
        target: user.username,
        detail: 'Session revoked',
        status: 'ok',
      });
    }
    auth.clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // PUT /api/auth/password (requires authentication)
  if (method === 'PUT' && pathname === '/api/auth/password') {
    if (!user) {
      return sendError(res, 401, 'Authentication required');
    }
    const body = await readJsonBody(req);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');

    if (newPassword.length < 8) {
      return sendError(res, 400, 'New password must be at least 8 characters');
    }

    const account = db.getUserById(user.id) || db.getUserByUsername(user.username);
    if (!account) {
      return sendError(res, 400, 'Password change is only supported for local accounts');
    }
    if (!verifyPassword(currentPassword, account.password_hash)) {
      return sendError(res, 403, 'Current password is incorrect');
    }

    db.updateUserPassword(account.id, hashPassword(newPassword));
    db.deleteOtherUserSessions(account.id, user.sessionToken);

    db.addAudit({
      actor: account.username,
      module: 'auth',
      action: 'change_password',
      target: account.username,
      detail: 'Updated password and revoked other active sessions',
      status: 'ok',
    });

    return sendJson(res, 200, { ok: true });
  }

  // GET/HEAD /auth/oidc/login
  if ((method === 'GET' || method === 'HEAD') && pathname === '/auth/oidc/login') {
    return auth.handleOidcLogin(req, res, url);
  }

  // GET /auth/oidc/callback
  if (method === 'GET' && pathname === '/auth/oidc/callback') {
    return auth.handleOidcCallback(req, res, url);
  }

  return false;
}
