import crypto from 'node:crypto';
import {
  appendSetCookie,
  getClientIp,
  isSecureRequest,
  isTrustedProxyIp,
  isValidHttpUrl,
  normalizeIp,
  parseCookies,
  resolveBaseUrl,
  sendError,
  sendRedirect,
  serializeCookie,
} from './http-utils.mjs';

export const SESSION_COOKIE_NAME = 'homenet_session';
const OIDC_TX_COOKIE_NAME = 'homenet_oidc_tx';
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;

function isHostnameInCookieDomain(hostname, rawCookieDomain) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  const baseDomain = String(rawCookieDomain || '').trim().toLowerCase().replace(/^\./, '').replace(/\.$/, '');
  if (!host || !baseDomain || !baseDomain.includes('.')) return false;
  if (/^\d+(?:\.\d+)+$/.test(baseDomain) || baseDomain.includes(':')) return false;
  return host === baseDomain || host.endsWith(`.${baseDomain}`);
}

/**
 * Strictly sanitize redirect target (`next` param) to prevent Open Redirect.
 * Allows same-origin relative paths, and when `cookieDomain` is provided,
 * also allows `https://` URLs whose hostname strictly belongs to that domain or its subdomains.
 * Rejects protocol-relative URLs (`//evil.com`), backslash tricks (`/\evil.com`, `/%5cevil.com`),
 * credentialed URLs, non-https external schemes (`javascript:`, `http:`), and control characters.
 */
export function sanitizeNextPath(rawNext, options = {}) {
  if (typeof rawNext !== 'string') return '/';
  const trimmed = rawNext.trim();
  if (!trimmed) return '/';
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return '/';

  const cookieDomain =
    typeof options === 'string'
      ? options.trim()
      : String(options?.cookieDomain || '').trim();

  if (!trimmed.startsWith('/')) {
    if (!cookieDomain) return '/';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return '/';
      if (parsed.username || parsed.password) return '/';
      if (!isHostnameInCookieDomain(parsed.hostname, cookieDomain)) return '/';
      return parsed.href;
    } catch {
      return '/';
    }
  }

  if (trimmed.startsWith('//')) return '/';
  if (/^\/[\\/]|^\/%2f|^\/%5c/i.test(trimmed)) return '/';
  try {
    const decoded = decodeURIComponent(trimmed);
    if (/[\x00-\x1f\x7f\\]/.test(decoded) || decoded.startsWith('//')) {
      return '/';
    }
  } catch {
    return '/';
  }
  try {
    const parsed = new URL(trimmed, 'http://homenet.local');
    if (parsed.origin !== 'http://homenet.local' || !parsed.pathname.startsWith('/')) {
      return '/';
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function safeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

class LoginRateLimiter {
  constructor(maxAttempts = RATE_LIMIT_MAX_ATTEMPTS, windowMs = RATE_LIMIT_WINDOW_MS) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  _prune(ip, now) {
    const list = this.buckets.get(ip) || [];
    const fresh = list.filter((ts) => now - ts < this.windowMs);
    if (fresh.length === 0) this.buckets.delete(ip);
    else this.buckets.set(ip, fresh);
    return fresh;
  }

  check(ip) {
    const now = Date.now();
    const list = this._prune(ip, now);
    if (list.length >= this.maxAttempts) {
      const oldest = list[0];
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - oldest)) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    return { allowed: true, remaining: this.maxAttempts - list.length, retryAfterSec: 0 };
  }

  recordFailure(ip) {
    const now = Date.now();
    const list = this._prune(ip, now);
    list.push(now);
    this.buckets.set(ip, list);
  }

  reset(ip) {
    this.buckets.delete(ip);
  }
}

export class AuthManager {
  constructor(config, db) {
    this.config = config;
    this.db = db;
    this.rateLimiter = new LoginRateLimiter();
    this._oidcDiscoveryCache = null;
    this._oidcDiscoveryFetchedAt = 0;
    this._txSigningKey = crypto.randomBytes(32);

    this._bootstrapAdminIfConfigured();
  }

  _bootstrapAdminIfConfigured() {
    if (this.db.countUsers() > 0) return;
    if (this.config.adminUsername && this.config.adminPassword) {
      if (this.config.adminPassword.length < 8) return;
      const passwordHash = hashPassword(this.config.adminPassword);
      const user = this.db.createUser({
        username: this.config.adminUsername,
        passwordHash,
        role: 'admin',
      });
      this.db.addAudit({
        actor: 'system',
        module: 'auth',
        action: 'bootstrap_admin',
        target: user.username,
        detail: 'Initialized admin user from environment variables',
        status: 'ok',
      });
    }
  }

  isSetupRequired() {
    return this.db.countUsers() === 0;
  }

  checkLoginRateLimit(req) {
    const ip = getClientIp(req, this.config.trustedProxy.ips);
    return { ip, ...this.rateLimiter.check(ip) };
  }

  recordLoginFailure(ip) {
    this.rateLimiter.recordFailure(ip);
  }

  resetLoginRateLimit(ip) {
    this.rateLimiter.reset(ip);
  }

  issueSessionCookie(req, res, session) {
    const secure = isSecureRequest(req, this.config.baseUrl);
    const domain = this.config.auth?.cookieDomain || '';
    const cookie = serializeCookie(SESSION_COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      ...(domain ? { domain } : {}),
      maxAge: this.config.sessionTtlHours * 3600,
      secure,
    });
    appendSetCookie(res, cookie);
  }

  clearSessionCookie(req, res) {
    const secure = isSecureRequest(req, this.config.baseUrl);
    const domain = this.config.auth?.cookieDomain || '';
    const cookies = [
      serializeCookie(SESSION_COOKIE_NAME, '', {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: 0,
        secure,
      }),
    ];
    if (domain) {
      cookies.push(
        serializeCookie(SESSION_COOKIE_NAME, '', {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
          domain,
          maxAge: 0,
          secure,
        })
      );
    }
    appendSetCookie(res, cookies);
  }

  authenticateRequest(req) {
    // 1. Session cookie
    const cookies = parseCookies(req.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const session = this.db.getSession(sessionToken);
      if (session) {
        return {
          id: session.userId || `sess_${session.username}`,
          username: session.username,
          role: session.role,
          authMethod: session.authMethod,
          sessionToken: session.token,
        };
      }
    }

    // 2. Static Admin Token (when explicitly configured)
    if (this.config.adminToken) {
      const headerToken = req.headers['x-admin-token'];
      const authHeader = String(req.headers.authorization || '');
      const bearerToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const candidate = typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : bearerToken;
      if (candidate && safeEqualString(candidate, this.config.adminToken)) {
        return {
          id: 'token_admin',
          username: 'api-token',
          role: 'admin',
          authMethod: 'token',
          sessionToken: null,
        };
      }
    }

    // 3. Trusted Proxy ForwardAuth (strictly gated on direct remoteAddress + explicit config)
    const { header, ips } = this.config.trustedProxy;
    if (header && ips.length > 0) {
      const directIp = normalizeIp(req.socket?.remoteAddress || '');
      if (isTrustedProxyIp(directIp, ips)) {
        const forwardedUser = String(req.headers[header] || '').trim();
        if (forwardedUser) {
          return {
            id: `proxy_${forwardedUser}`,
            username: forwardedUser,
            role: 'admin',
            authMethod: 'forward_auth',
            sessionToken: null,
          };
        }
      }
    }

    return null;
  }

  // ==================== OIDC / OAuth2 PKCE (S256) ====================

  _signTxPayload(obj) {
    const data = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this._txSigningKey)
      .update(data)
      .digest('base64url');
    return `${data}.${sig}`;
  }

  _verifyTxPayload(token) {
    if (!token || !token.includes('.')) return null;
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expected = crypto
      .createHmac('sha256', this._txSigningKey)
      .update(data)
      .digest('base64url');
    if (!safeEqualString(sig, expected)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
      if (!parsed || parsed.exp < Date.now()) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async getOidcDiscovery() {
    if (!this.config.oidc.enabled) {
      throw new Error('OIDC is not enabled');
    }
    const now = Date.now();
    if (this._oidcDiscoveryCache && now - this._oidcDiscoveryFetchedAt < 10 * 60 * 1000) {
      return this._oidcDiscoveryCache;
    }
    const url = `${this.config.oidc.issuer}/.well-known/openid-configuration`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`OIDC discovery failed with HTTP ${res.status}`);
    }
    const doc = await res.json();
    if (
      !doc.authorization_endpoint ||
      !doc.token_endpoint ||
      !isValidHttpUrl(doc.authorization_endpoint, { allowEmpty: false }) ||
      !isValidHttpUrl(doc.token_endpoint, { allowEmpty: false }) ||
      (doc.userinfo_endpoint && !isValidHttpUrl(doc.userinfo_endpoint, { allowEmpty: false }))
    ) {
      throw new Error('OIDC discovery document missing or invalid endpoints');
    }
    this._oidcDiscoveryCache = doc;
    this._oidcDiscoveryFetchedAt = now;
    return doc;
  }

  _resolveOidcRedirectUri(req) {
    if (this.config.oidc.redirectUri) return this.config.oidc.redirectUri;
    const base = resolveBaseUrl(req, this.config, this.db.getSettings());
    return `${base}/auth/oidc/callback`;
  }

  async handleOidcLogin(req, res, reqUrl) {
    if (!this.config.oidc.enabled) {
      return sendError(res, 404, 'OIDC login is not configured');
    }
    if (!this.config.oidc.issuer || !this.config.oidc.clientId) {
      return sendRedirect(
        res,
        `/?auth_error=${encodeURIComponent('OIDC 演示入口已显示，但尚未配置 OIDC_ISSUER 与 OIDC_CLIENT_ID')}`,
        302
      );
    }
    try {
      const discovery = await this.getOidcDiscovery();
      const state = crypto.randomBytes(24).toString('base64url');
      const nonce = crypto.randomBytes(24).toString('base64url');
      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');

      const nextPath = sanitizeNextPath(reqUrl.searchParams.get('next') || '/', {
        cookieDomain: this.config.auth?.cookieDomain,
      });

      const txCookieVal = this._signTxPayload({
        state,
        nonce,
        codeVerifier,
        next: nextPath,
        exp: Date.now() + 10 * 60 * 1000,
      });

      const secure = isSecureRequest(req, this.config.baseUrl);
      appendSetCookie(
        res,
        serializeCookie(OIDC_TX_COOKIE_NAME, txCookieVal, {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/auth/oidc',
          maxAge: 600,
          secure,
        })
      );

      const authUrl = new URL(discovery.authorization_endpoint);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', this.config.oidc.clientId);
      authUrl.searchParams.set('redirect_uri', this._resolveOidcRedirectUri(req));
      authUrl.searchParams.set('scope', this.config.oidc.scopes);
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('nonce', nonce);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      return sendRedirect(res, authUrl.toString(), 302);
    } catch (err) {
      this.db.addAudit({
        actor: 'anonymous',
        module: 'auth',
        action: 'oidc_login_error',
        target: this.config.oidc.providerName,
        detail: err.message,
        status: 'error',
      });
      return sendError(res, 502, `OIDC login initialization failed: ${err.message}`);
    }
  }

  async handleOidcCallback(req, res, reqUrl) {
    if (!this.config.oidc.enabled) {
      return sendError(res, 404, 'OIDC login is not configured');
    }

    const secure = isSecureRequest(req, this.config.baseUrl);
    const clearTxCookie = () => {
      appendSetCookie(
        res,
        serializeCookie(OIDC_TX_COOKIE_NAME, '', {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/auth/oidc',
          maxAge: 0,
          secure,
        })
      );
    };

    const errorParam = reqUrl.searchParams.get('error');
    if (errorParam) {
      clearTxCookie();
      return sendRedirect(res, `/?auth_error=${encodeURIComponent(errorParam)}`, 302);
    }

    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');
    const cookies = parseCookies(req.headers.cookie);
    const tx = this._verifyTxPayload(cookies[OIDC_TX_COOKIE_NAME]);
    clearTxCookie();

    if (!code || !state || !tx || !safeEqualString(state, tx.state)) {
      return sendError(res, 400, 'Invalid or expired OIDC state');
    }

    try {
      const discovery = await this.getOidcDiscovery();
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this._resolveOidcRedirectUri(req),
        client_id: this.config.oidc.clientId,
        code_verifier: tx.codeVerifier,
      });
      if (this.config.oidc.clientSecret) {
        form.set('client_secret', this.config.oidc.clientSecret);
      }

      const tokenRes = await fetch(discovery.token_endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenRes.ok) {
        throw new Error(`Token exchange failed with HTTP ${tokenRes.status}`);
      }
      const tokenData = await tokenRes.json();

      let claims = {};
      if (discovery.userinfo_endpoint && tokenData.access_token) {
        const uiRes = await fetch(discovery.userinfo_endpoint, {
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (uiRes.ok) {
          claims = await uiRes.json();
        }
      }

      if (tokenData.id_token !== undefined) {
        if (typeof tokenData.id_token !== 'string') {
          const err = new Error('Malformed OIDC id_token');
          err.statusCode = 401;
          throw err;
        }
        const segments = tokenData.id_token.split('.');
        if (segments.length !== 3 || !segments[1]) {
          const err = new Error('Malformed OIDC id_token structure');
          err.statusCode = 401;
          throw err;
        }
        let idClaims;
        try {
          idClaims = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
        } catch {
          const err = new Error('Malformed OIDC id_token payload');
          err.statusCode = 401;
          throw err;
        }
        if (!idClaims || typeof idClaims !== 'object') {
          const err = new Error('Invalid OIDC id_token claims');
          err.statusCode = 401;
          throw err;
        }

        // Strict nonce validation
        if (typeof idClaims.nonce !== 'string' || !safeEqualString(idClaims.nonce, tx.nonce)) {
          const err = new Error('OIDC nonce mismatch');
          err.statusCode = 401;
          throw err;
        }

        // Strict issuer validation
        const expectedIss = String(discovery.issuer || this.config.oidc.issuer || '')
          .trim()
          .replace(/\/+$/, '');
        const tokenIss = String(idClaims.iss || '')
          .trim()
          .replace(/\/+$/, '');
        if (!expectedIss || !tokenIss || tokenIss !== expectedIss) {
          const err = new Error('OIDC id_token issuer mismatch');
          err.statusCode = 401;
          throw err;
        }

        // Strict audience validation
        const expectedAud = this.config.oidc.clientId;
        const audValid = Array.isArray(idClaims.aud)
          ? idClaims.aud.map(String).includes(expectedAud)
          : String(idClaims.aud || '') === expectedAud;
        if (!audValid) {
          const err = new Error('OIDC id_token audience mismatch');
          err.statusCode = 401;
          throw err;
        }

        // Strict expiration (exp) and not-before (nbf) validation (60s clock skew)
        const nowSec = Math.floor(Date.now() / 1000);
        const expNum = Number(idClaims.exp);
        if (!Number.isFinite(expNum) || expNum <= nowSec - 60) {
          const err = new Error('OIDC id_token expired');
          err.statusCode = 401;
          throw err;
        }
        if (idClaims.nbf !== undefined) {
          const nbfNum = Number(idClaims.nbf);
          if (!Number.isFinite(nbfNum) || nbfNum > nowSec + 60) {
            const err = new Error('OIDC id_token not yet valid');
            err.statusCode = 401;
            throw err;
          }
        }

        claims = { ...idClaims, ...claims };
      }

      const username = String(
        claims.preferred_username || claims.email || claims.name || claims.sub || ''
      ).trim();
      const email = String(claims.email || '').trim().toLowerCase();
      const sub = String(claims.sub || '').trim().toLowerCase();

      if (!username) {
        throw new Error('Unable to extract user identity from OIDC provider');
      }

      const allowlist = this.config.oidc.allowedUsers;
      if (allowlist.length > 0) {
        const candidates = [username.toLowerCase(), email, sub].filter(Boolean);
        const permitted = candidates.some((c) => allowlist.includes(c));
        if (!permitted) {
          this.db.addAudit({
            actor: username,
            module: 'auth',
            action: 'oidc_denied',
            target: username,
            detail: 'User not in OIDC_ALLOWED_USERS allowlist',
            status: 'error',
          });
          return sendError(res, 403, 'User is not authorized to access HomeNet Hub');
        }
      }

      const session = this.db.createSession({
        userId: `oidc:${claims.sub || username}`,
        username,
        role: 'admin',
        authMethod: 'oidc',
        ttlHours: this.config.sessionTtlHours,
      });
      this.issueSessionCookie(req, res, session);

      this.db.addAudit({
        actor: username,
        module: 'auth',
        action: 'oidc_login',
        target: this.config.oidc.providerName,
        detail: 'Authenticated via OIDC PKCE',
        status: 'ok',
      });

      return sendRedirect(
        res,
        sanitizeNextPath(tx.next, { cookieDomain: this.config.auth?.cookieDomain }),
        302
      );
    } catch (err) {
      this.db.addAudit({
        actor: 'anonymous',
        module: 'auth',
        action: 'oidc_callback_error',
        target: this.config.oidc.providerName,
        detail: err.message,
        status: 'error',
      });
      const status = err?.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      return sendError(res, status, `OIDC callback failed: ${err.message}`);
    }
  }
}
