import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig } from './config.mjs';
import { HubDatabase } from './db.mjs';
import { AuthManager } from './auth.mjs';
import { HeadscaleAdapter } from './adapters/headscale.mjs';
import { OpenLuckyAdapter } from './adapters/openlucky.mjs';
import { HubScheduler } from './scheduler.mjs';
import { sendError, sendText, serveStaticFile } from './http-utils.mjs';

import { handleAuthRoutes } from './routes/auth.mjs';
import { handleOverviewRoutes } from './routes/overview.mjs';
import { handleVpsSubRoutes } from './routes/vps-sub.mjs';
import { handleMeshRoutes } from './routes/mesh.mjs';
import { handleOpenLuckyRoutes } from './routes/openlucky.mjs';

const PUBLIC_API_PREFIXES = [
  '/healthz',
  '/api/health',
  '/api/auth/',
  '/auth/oidc/',
  '/api/share/',
  '/sub/',
  '/api/webhook/usage',
];

function isPublicPath(pathname) {
  for (const prefix of PUBLIC_API_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const db = new HubDatabase(config);
  const auth = new AuthManager(config, db);
  const headscale = new HeadscaleAdapter(config);
  const openlucky = new OpenLuckyAdapter(config);
  const scheduler = new HubScheduler(config, db);
  const startedAt = Date.now();

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || `${config.host}:${config.port}`;
      const url = new URL(req.url || '/', `http://${host}`);
      const pathname = url.pathname;
      const user = auth.authenticateRequest(req);

      const ctx = {
        req,
        res,
        url,
        pathname,
        config,
        db,
        auth,
        headscale,
        openlucky,
        user,
        startedAt,
      };

      // 1. Auth routes (/api/auth/* & /auth/oidc/*)
      if (pathname.startsWith('/api/auth/') || pathname.startsWith('/auth/oidc/')) {
        const handled = await handleAuthRoutes(ctx);
        if (handled !== false) return;
      }

      // 2. Public / health / sub / share / webhook routes
      if (pathname === '/healthz' || pathname === '/api/health') {
        const handled = await handleOverviewRoutes(ctx);
        if (handled !== false) return;
        return sendError(res, 405, 'Method not allowed');
      }

      if (
        pathname.startsWith('/sub/') ||
        pathname.startsWith('/api/share/') ||
        pathname === '/api/webhook/usage'
      ) {
        const handled = await handleVpsSubRoutes(ctx);
        if (handled !== false) return;
      }

      // 3. Protected API gate
      if (pathname.startsWith('/api/')) {
        if (!user && !isPublicPath(pathname)) {
          return sendError(res, 401, 'Authentication required', {
            setupRequired: auth.isSetupRequired(),
          });
        }

        if (
          pathname === '/api/overview' ||
          pathname === '/api/settings' ||
          pathname === '/api/audit-logs' ||
          pathname === '/api/export-config'
        ) {
          const handled = await handleOverviewRoutes(ctx);
          if (handled !== false) return;
        }

        if (pathname.startsWith('/api/vps/') || pathname.startsWith('/api/subscriptions')) {
          const handled = await handleVpsSubRoutes(ctx);
          if (handled !== false) return;
        }

        if (pathname.startsWith('/api/mesh/')) {
          const handled = await handleMeshRoutes(ctx);
          if (handled !== false) return;
        }

        if (pathname.startsWith('/api/openlucky/')) {
          const handled = await handleOpenLuckyRoutes(ctx);
          if (handled !== false) return;
        }

        return sendError(res, 404, `API endpoint not found: ${req.method} ${pathname}`);
      }

      // 4. Static UI pages & assets (GET/HEAD only)
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (pathname === '/' || pathname === '/index.html') {
          if (serveStaticFile(res, config.publicDir, 'index.html')) return;
          return sendText(
            res,
            200,
            '<!doctype html><html><head><meta charset="utf-8"><title>HomeNet Hub</title></head><body><h1>HomeNet Hub API is running</h1></body></html>',
            'text/html; charset=utf-8'
          );
        }

        if (/^\/share\/[^/]+$/.test(pathname)) {
          if (serveStaticFile(res, config.publicDir, 'share.html')) return;
          return sendText(
            res,
            200,
            '<!doctype html><html><head><meta charset="utf-8"><title>HomeNet Hub Share</title></head><body><h1>Subscription Share</h1></body></html>',
            'text/html; charset=utf-8'
          );
        }

        // Decode safely and block path traversal
        let decodedPath;
        try {
          decodedPath = decodeURIComponent(pathname);
        } catch {
          return sendError(res, 400, 'Malformed request path');
        }
        if (decodedPath.includes('\0') || decodedPath.includes('..')) {
          return sendError(res, 403, 'Forbidden path');
        }
        if (serveStaticFile(res, config.publicDir, decodedPath)) return;
      }

      return sendError(res, 404, 'Not found');
    } catch (err) {
      const status = Number(err?.statusCode || 500);
      const message = err?.message || 'Internal server error';
      if (!res.headersSent) {
        sendError(res, status, message);
      } else {
        res.end();
      }
    }
  });

  return {
    server,
    config,
    db,
    auth,
    headscale,
    openlucky,
    scheduler,
    start() {
      scheduler.start();
      return new Promise((resolve) => {
        server.listen(config.port, config.host, () => {
          const addr = server.address();
          resolve({
            host: typeof addr === 'object' && addr ? addr.address : config.host,
            port: typeof addr === 'object' && addr ? addr.port : config.port,
          });
        });
      });
    },
    stop() {
      scheduler.stop();
      return new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      });
    },
  };
}

const __filename = fileURLToPath(import.meta.url);
const isDirectMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectMain) {
  const app = createApp();
  app.start().then(({ host, port }) => {
    console.log(
      `[HomeNet Hub] v${app.config.version} listening on http://${host}:${port} (mode=${app.config.demoMode ? 'demo' : 'live'}, setupRequired=${app.auth.isSetupRequired()})`
    );
  });

  const shutdown = async (signal) => {
    console.log(`[HomeNet Hub] Received ${signal}, shutting down gracefully...`);
    await app.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
