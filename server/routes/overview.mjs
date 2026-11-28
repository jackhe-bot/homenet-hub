import { maskSecret } from '../db.mjs';
import { readJsonBody, sendJson } from '../http-utils.mjs';

export async function handleOverviewRoutes(ctx) {
  const { req, res, pathname, url, config, db, auth, headscale, openlucky, user, startedAt } = ctx;
  const method = req.method;

  // Public health check (GET & HEAD)
  if ((method === 'GET' || method === 'HEAD') && (pathname === '/healthz' || pathname === '/api/health')) {
    const [meshOv, luckyOv] = await Promise.all([
      headscale.getOverview(),
      openlucky.getOverview(),
    ]);
    if (method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end();
      return;
    }
    return sendJson(res, 200, {
      ok: true,
      service: 'homenet-hub',
      version: config.version,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      mode: config.demoMode ? 'demo' : 'live',
      setupRequired: auth.isSetupRequired(),
      integrations: {
        headscale: meshOv.status,
        openlucky: luckyOv.status,
      },
    });
  }

  // Authenticated endpoints below
  if (!user) return false;

  // GET /api/overview
  if (method === 'GET' && pathname === '/api/overview') {
    const [meshOv, luckyOv] = await Promise.all([
      headscale.getOverview(),
      openlucky.getOverview(),
    ]);
    const nodes = db.listNodes();
    const subs = db.listSubscriptions();
    const trafficSeries = db.getTrafficSeries();
    const recentAudits = db.listAudits({ limit: 20 });
    const settings = db.getSettings();

    const vpsOnline = nodes.filter((n) => n.status === 'online').length;
    const vpsTrafficUsedBytes = nodes.reduce(
      (sum, n) => sum + (n.uploadBytes || 0) + (n.downloadBytes || 0),
      0
    );
    const vpsTrafficQuotaBytes = nodes.reduce(
      (sum, n) => sum + Math.round((n.monthlyQuotaGb || 0) * 1024 ** 3),
      0
    );
    const latencySamples = nodes.filter((n) => n.latencyMs > 0).map((n) => n.latencyMs);
    const vpsAvgLatencyMs = latencySamples.length
      ? Math.round(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length)
      : 0;

    const subActive = subs.filter((s) => s.status === 'active').length;
    const subExhausted = subs.filter((s) => s.status === 'exhausted').length;
    const subUsedBytes = subs.reduce(
      (sum, s) => sum + (s.uploadBytes || 0) + (s.downloadBytes || 0),
      0
    );
    const subQuotaBytes = subs.reduce((sum, s) => sum + (s.quotaBytes || 0), 0);

    const certDays = luckyOv.certificates
      .map((c) => c.daysLeft)
      .filter((d) => typeof d === 'number');
    const certMinDaysLeft = certDays.length > 0 ? Math.min(...certDays) : null;

    // Build dynamic alerts
    const alerts = [];
    for (const node of nodes) {
      const quotaBytes = (node.monthlyQuotaGb || 0) * 1024 ** 3;
      const usedBytes = (node.uploadBytes || 0) + (node.downloadBytes || 0);
      const usedPct = quotaBytes > 0 ? Math.round((usedBytes / quotaBytes) * 100) : 0;
      if (node.enabled && node.status === 'offline') {
        alerts.push({
          id: `alert_vps_offline_${node.id}`,
          severity: 'danger',
          module: 'vps',
          title: `VPS 节点离线: ${node.name}`,
          detail: `${node.domain || node.publicIp} TCP 探测不可达`,
          actionView: 'vps-sub',
        });
      }
      if (quotaBytes > 0 && usedPct >= (node.warnThresholdPct || 80)) {
        alerts.push({
          id: `alert_vps_quota_${node.id}`,
          severity: usedPct >= 95 ? 'danger' : 'warn',
          module: 'vps',
          title: `VPS 流量告警: ${node.name} (${usedPct}%)`,
          detail: `已超过 ${node.warnThresholdPct}% 月度配额阈值`,
          actionView: 'vps-sub',
        });
      }
    }

    for (const sub of subs) {
      if (sub.status === 'exhausted') {
        alerts.push({
          id: `alert_sub_exhausted_${sub.id}`,
          severity: 'danger',
          module: 'sub',
          title: `订阅已超额熔断: ${sub.name}`,
          detail: '订阅拉取已被自动阻断，可按需扩容或重置流量',
          actionView: 'vps-sub',
        });
      }
    }

    if (meshOv.summary.pendingRoutes > 0) {
      alerts.push({
        id: 'alert_mesh_pending_routes',
        severity: 'warn',
        module: 'mesh',
        title: `Headscale 有 ${meshOv.summary.pendingRoutes} 条待审批路由`,
        detail: '请在私有组网视图中审核并启用子网或出口路由',
        actionView: 'mesh',
      });
    }

    for (const cert of luckyOv.certificates) {
      if (cert.daysLeft !== null && cert.daysLeft <= 14) {
        alerts.push({
          id: `alert_cert_exp_${cert.id}`,
          severity: cert.daysLeft <= 5 ? 'danger' : 'warn',
          module: 'openlucky',
          title: `SSL 证书即将到期: ${cert.name}`,
          detail: `剩余 ${cert.daysLeft} 天，建议及时触发续签`,
          actionView: 'openlucky',
        });
      }
    }

    return sendJson(res, 200, {
      summary: {
        vpsTotal: nodes.length,
        vpsOnline,
        vpsTrafficUsedBytes,
        vpsTrafficQuotaBytes,
        vpsAvgLatencyMs,
        subTotal: subs.length,
        subActive,
        subExhausted,
        subUsedBytes,
        subQuotaBytes,
        meshTotal: meshOv.summary.total,
        meshOnline: meshOv.summary.online,
        meshApprovedRoutes: meshOv.summary.approvedRoutes,
        meshPendingRoutes: meshOv.summary.pendingRoutes,
        proxyTotal: luckyOv.summary.rulesTotal,
        proxyEnabled: luckyOv.summary.rulesEnabled,
        proxyDomains: luckyOv.summary.domainsTotal,
        certTotal: luckyOv.summary.certsTotal,
        certMinDaysLeft,
      },
      integrations: {
        headscale: {
          status: meshOv.status,
          mode: meshOv.mode,
          url: meshOv.controlUrl,
          message: meshOv.message || '',
        },
        openlucky: {
          status: luckyOv.status,
          mode: luckyOv.mode,
          url: config.openlucky.url || '',
          publicUrl: settings.openluckyPublicUrl || luckyOv.publicUrl || '',
          message: luckyOv.message || '',
        },
      },
      topology: {
        vpsNodes: nodes.map((n) => {
          const quotaBytes = (n.monthlyQuotaGb || 0) * 1024 ** 3;
          const used = (n.uploadBytes || 0) + (n.downloadBytes || 0);
          return {
            id: n.id,
            name: n.name,
            region: n.region,
            domain: n.domain || n.publicIp,
            latencyMs: n.latencyMs,
            status: n.status,
            usedPct: quotaBytes > 0 ? Math.min(100, Math.round((used / quotaBytes) * 100)) : 0,
          };
        }),
        meshNodes: meshOv.nodes.map((n) => ({
          id: n.id,
          name: n.givenName || n.name,
          ip: n.ipv4,
          online: n.online,
          routes: n.approvedRoutes,
        })),
        proxyCount: luckyOv.summary.rulesTotal,
        certCount: luckyOv.summary.certsTotal,
      },
      trafficSeries,
      alerts,
      recentAudits,
    });
  }

  // GET /api/settings
  if (method === 'GET' && pathname === '/api/settings') {
    const [meshOv, luckyOv] = await Promise.all([
      headscale.getOverview(),
      openlucky.getOverview(),
    ]);
    return sendJson(res, 200, {
      settings: db.getSettings(),
      integrations: {
        headscale: {
          status: meshOv.status,
          mode: meshOv.mode,
          url: config.headscale.url || meshOv.controlUrl || '',
          controlUrl: meshOv.controlUrl,
          headplanePublicUrl: meshOv.headplanePublicUrl,
        },
        openlucky: {
          status: luckyOv.status,
          mode: luckyOv.mode,
          url: config.openlucky.url || '',
          publicUrl: luckyOv.publicUrl,
        },
        oidc: {
          enabled: config.oidc.enabled,
          providerName: config.oidc.providerName,
        },
      },
      audits: db.listAudits({ limit: 30 }),
      system: {
        nodeVersion: process.version,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        dbPath: config.dbPath,
        version: config.version,
      },
    });
  }

  // PATCH /api/settings
  if (method === 'PATCH' && pathname === '/api/settings') {
    const body = await readJsonBody(req);
    if (body.deviceWindowHours !== undefined) {
      const n = Number(body.deviceWindowHours);
      if (!Number.isFinite(n) || n < 0 || n > 720) {
        return sendJson(res, 400, {
          ok: false,
          error: 'deviceWindowHours must be between 0 and 720',
        });
      }
      body.deviceWindowHours = Math.round(n);
    }
    const updated = db.updateSettings(body);
    db.addAudit({
      actor: user.username,
      module: 'settings',
      action: 'update_settings',
      target: 'global',
      detail: `Updated keys: ${Object.keys(body).join(', ')}`,
      status: 'ok',
    });
    return sendJson(res, 200, { settings: updated });
  }

  // GET /api/audit-logs
  if (method === 'GET' && pathname === '/api/audit-logs') {
    const limit = Number(url.searchParams.get('limit') || 50);
    const mod = url.searchParams.get('module') || '';
    return sendJson(res, 200, {
      logs: db.listAudits({ limit, module: mod }),
    });
  }

  // GET /api/export-config (sanitized backup export)
  if (method === 'GET' && pathname === '/api/export-config') {
    const settings = db.getSettings();
    const nodes = db.listNodes();
    const subscriptions = db.listSubscriptions().map((sub) => ({
      ...sub,
      token: maskSecret(sub.token),
      uuid: maskSecret(sub.uuid),
    }));
    db.addAudit({
      actor: user.username,
      module: 'settings',
      action: 'export_config',
      target: 'homenet-hub',
      detail: 'Exported sanitized configuration bundle',
      status: 'ok',
    });
    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      service: 'homenet-hub',
      version: config.version,
      sanitized: true,
      settings,
      vpsNodes: nodes,
      subscriptions,
    });
  }

  return false;
}
