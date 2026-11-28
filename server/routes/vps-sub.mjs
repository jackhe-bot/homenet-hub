import crypto from 'node:crypto';
import { safeEqualString } from '../auth.mjs';
import {
  buildClashYaml,
  buildNoticeClashYaml,
  buildSubscriptionHeaders,
  getBlockedReason,
  parseNodeImport,
} from '../clash-builder.mjs';
import { generateToken } from '../db.mjs';
import { normalizeRuleGroup } from '../rule-templates.mjs';
import { validateRuleSources } from '../rule-source-validation.mjs';
import { applyUsageSnapshot, getUsageAccounting, resetUsagePeriod, invalidateSharedUsageSources } from '../usage-accounting.mjs';
import { createNodeAdapter, probeNodeTcp } from '../adapters/vps-providers.mjs';
import {
  getClientIp,
  readJsonBody,
  resolveBaseUrl,
  safeDecodeURIComponent,
  sendError,
  sendJson,
  sendText,
} from '../http-utils.mjs';

function detectClientApp(userAgent = '') {
  const ua = String(userAgent || '').trim();
  if (!ua) return 'Unknown';
  if (/clash[-_\s]?verge/i.test(ua)) return 'Clash Verge';
  if (/flclash/i.test(ua)) return 'FlClash';
  if (/stash/i.test(ua)) return 'Stash';
  if (/shadowrocket/i.test(ua)) return 'Shadowrocket';
  if (/surge/i.test(ua)) return 'Surge';
  if (/quantumult/i.test(ua)) return 'Quantumult X';
  if (/sing-?box|sfa|sfi/i.test(ua)) return 'sing-box';
  if (/mihomo|clash\.meta|clashmeta/i.test(ua)) return 'Mihomo';
  if (/clash/i.test(ua)) return 'Clash';
  if (/v2rayn|v2rayng|nekobox|nekoray/i.test(ua)) return 'V2Ray';
  if (/mozilla\/|chrome\/|safari\/|firefox\/|edg\//i.test(ua)) return 'Browser';
  if (/curl\/|wget\/|node|undici|python/i.test(ua)) return 'CLI';
  return 'Unknown';
}

function buildDeviceFingerprint({ explicitId = '', clientApp = 'Unknown', ip = '' }) {
  const cleanExplicit = String(explicitId || '').trim();
  if (cleanExplicit) {
    return cleanExplicit.slice(0, 128);
  }
  const normalizedApp = String(clientApp || 'Unknown').trim().toLowerCase();
  const normalizedIp = String(ip || '').trim().toLowerCase();
  return crypto
    .createHash('sha256')
    .update(`${normalizedApp}|${normalizedIp}`)
    .digest('hex')
    .slice(0, 24);
}

function extractDeviceInfo(req, url, config) {
  const ip = getClientIp(req, config.trustedProxy?.ips || []);
  const userAgent = String(req.headers['user-agent'] || '').trim().slice(0, 256);
  const clientApp = detectClientApp(userAgent);
  const explicitId = String(
    req.headers['x-hwid'] ||
      req.headers['x-device-id'] ||
      url.searchParams.get('device') ||
      ''
  ).trim();
  const explicitName = String(
    req.headers['x-device-name'] ||
      req.headers['x-device-model'] ||
      url.searchParams.get('deviceName') ||
      ''
  )
    .trim()
    .slice(0, 120);

  const fingerprint = buildDeviceFingerprint({ explicitId, clientApp, ip });
  const deviceName =
    explicitName ||
    (explicitId
      ? `${clientApp !== 'Unknown' ? clientApp : 'Device'} (${explicitId.slice(0, 32)})`
      : `${clientApp} (${ip})`);

  return {
    fingerprint,
    deviceName,
    clientApp,
    ip,
    userAgent,
  };
}

function summarizeNodes(nodes) {
  const total = nodes.length;
  const online = nodes.filter((n) => n.status === 'online').length;
  const enabled = nodes.filter((n) => n.enabled).length;
  const usedBytes = nodes.reduce((s, n) => s + (n.uploadBytes || 0) + (n.downloadBytes || 0), 0);
  const quotaBytes = nodes.reduce((s, n) => s + Math.round((n.monthlyQuotaGb || 0) * 1024 ** 3), 0);
  const latencies = nodes.filter((n) => n.latencyMs > 0).map((n) => n.latencyMs);
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : 0;
  return { total, online, enabled, usedBytes, quotaBytes, avgLatencyMs };
}

function summarizeSubscriptions(subs) {
  const total = subs.length;
  const active = subs.filter((s) => s.status === 'active').length;
  const exhausted = subs.filter((s) => s.status === 'exhausted').length;
  const paused = subs.filter((s) => s.status === 'paused').length;
  const expired = subs.filter((s) => s.status === 'expired').length;
  const usedBytes = subs.reduce((s, sub) => s + (sub.uploadBytes || 0) + (sub.downloadBytes || 0), 0);
  const quotaBytes = subs.reduce((s, sub) => s + (sub.quotaBytes || 0), 0);
  return { total, active, exhausted, paused, expired, usedBytes, quotaBytes };
}

function evaluateAndEnforceSubscription(db, sub, settings) {
  let current = sub;
  if (current.status === 'active' && current.expireAt && Date.parse(current.expireAt) <= Date.now()) {
    current = db.updateSubscription(current.id, { status: 'expired' });
  }
  const used = (current.uploadBytes || 0) + (current.downloadBytes || 0);
  if (
    current.status === 'active' &&
    settings.autoCircuitBreak !== false &&
    current.quotaBytes > 0 &&
    used >= current.quotaBytes
  ) {
    current = db.updateSubscription(current.id, { status: 'exhausted' });
  }
  return current;
}

async function applySubscriptionConsume(db, sub, uploadDelta, downloadDelta, actor) {
  const settings = db.getSettings();
  const prevStatus = sub.status;
  const nextUpload = (sub.uploadBytes || 0) + Math.max(0, Math.round(uploadDelta));
  const nextDownload = (sub.downloadBytes || 0) + Math.max(0, Math.round(downloadDelta));
  const totalUsed = nextUpload + nextDownload;

  let nextStatus = sub.status;
  let newlyExhausted = false;
  if (
    settings.autoCircuitBreak !== false &&
    sub.quotaBytes > 0 &&
    totalUsed >= sub.quotaBytes &&
    sub.status === 'active'
  ) {
    nextStatus = 'exhausted';
    newlyExhausted = true;
  }

  const updated = db.updateSubscription(sub.id, {
    uploadBytes: nextUpload,
    downloadBytes: nextDownload,
    status: nextStatus,
  });
  db.recordTrafficDelta(uploadDelta, downloadDelta);

  if (newlyExhausted && prevStatus !== 'exhausted') {
    db.addAudit({
      actor,
      module: 'sub',
      action: 'circuit_break',
      target: sub.id,
      detail: `Subscription "${sub.name}" reached quota (${totalUsed} / ${sub.quotaBytes})`,
      status: 'ok',
    });

    // Best-effort notify any node-level adapters bound to this subscription
    const nodes = db.listNodesWithSecrets().filter((n) =>
      sub.nodeIds.length === 0 || sub.nodeIds.includes(n.id)
    );
    await Promise.allSettled(
      nodes
        .filter((n) => n.adapterType && n.adapterType !== 'manual')
        .map((n) => createNodeAdapter(n).setClientEnabled(sub.uuid, false, { subscriptionId: sub.id }))
    );
  }

  return { subscription: updated, newlyExhausted };
}

export async function handleVpsSubRoutes(ctx) {
  const { req, res, pathname, url, config, db, user } = ctx;
  const method = req.method;

  // ==================== Public Endpoints ====================

  // GET /sub/:token
  const subPullMatch = pathname.match(/^\/sub\/([^/]+)$/);
  if (method === 'GET' && subPullMatch) {
    const token = safeDecodeURIComponent(subPullMatch[1]);
    let sub = db.getSubscriptionByToken(token);
    if (!sub) {
      return sendError(res, 404, 'Subscription not found');
    }

    const settings = db.getSettings();
    sub = evaluateAndEnforceSubscription(db, sub, settings);
    const baseUrl = resolveBaseUrl(req, config, settings);
    const fallbackParam = String(url.searchParams.get('fallback') || '').toLowerCase();

    if (sub.status !== 'active') {
      sub = db.recordSubscriptionPull(sub.id);
      const headers = buildSubscriptionHeaders(sub, settings, baseUrl);
      const reason = getBlockedReason(sub);
      const clientIp = getClientIp(req, config.trustedProxy?.ips || []);
      const isNotice = fallbackParam === 'notice' || settings.blockedSubBehavior === 'notice';
      db.recordSecurityEvent({
        category: 'sub_limit',
        source: 'sub',
        severity: 'warn',
        host: sub.name || sub.id,
        listener: 'default',
        method: 'GET',
        path: '/sub/[redacted]',
        statusCode: isNotice ? 200 : 403,
        clientIp,
        title:
          sub.status === 'exhausted'
            ? `订阅配额超限拦截: ${sub.name}`
            : `非活跃订阅拉取拦截: ${sub.name} (${sub.status})`,
        detail: `订阅「${sub.name}」因状态 ${sub.status} (${reason}) 拒绝下发有效节点`,
        retentionTier: 'standard',
      });
      if (isNotice) {
        const noticeYaml = buildNoticeClashYaml(sub, settings, reason);
        return sendText(res, 200, noticeYaml, 'text/yaml; charset=utf-8', headers);
      }
      return sendJson(
        res,
        403,
        { ok: false, status: sub.status, error: reason },
        { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
      );
    }

    // Active subscription: enforce concurrent device limit & track active device
    const deviceInfo = extractDeviceInfo(req, url, config);
    const deviceCheck = db.recordOrCheckSubscriptionDevice(sub.id, deviceInfo);

    if (!deviceCheck.allowed) {
      const isNotice = fallbackParam === 'notice' || settings.blockedSubBehavior === 'notice';
      db.recordSecurityEvent({
        category: 'sub_limit',
        source: 'sub',
        severity: 'warn',
        host: sub.name || sub.id,
        listener: 'default',
        method: 'GET',
        path: '/sub/[redacted]',
        statusCode: isNotice ? 200 : 403,
        clientIp: deviceInfo.ip || '',
        title: `订阅设备并发超限拦截: ${sub.name} (${deviceCheck.activeCount}/${deviceCheck.maxDevices})`,
        detail: `订阅「${sub.name}」活跃设备已达上限 (${deviceCheck.activeCount}/${deviceCheck.maxDevices})，已拒绝 ${deviceInfo.clientApp || 'Unknown'} 拉取请求`,
        retentionTier: 'standard',
      });
      const blockedHeaders = buildSubscriptionHeaders(sub, settings, baseUrl, {
        status: 'device_limit',
        activeDevices: deviceCheck.activeCount,
        maxDevices: deviceCheck.maxDevices,
      });
      if (isNotice) {
        const noticeYaml = buildNoticeClashYaml(sub, settings, 'device_limit', {
          reason: 'device_limit',
          activeDevices: deviceCheck.activeCount,
          maxDevices: deviceCheck.maxDevices,
        });
        return sendText(res, 200, noticeYaml, 'text/yaml; charset=utf-8', blockedHeaders);
      }
      return sendJson(
        res,
        403,
        {
          ok: false,
          error: 'device_limit_exceeded',
          message: '已达到该订阅允许的同时登录设备数上限',
          activeDevices: deviceCheck.activeCount,
          maxDevices: deviceCheck.maxDevices,
        },
        { ...blockedHeaders, 'Content-Type': 'application/json; charset=utf-8' }
      );
    }

    sub = db.recordSubscriptionPull(sub.id);
    const headers = buildSubscriptionHeaders(sub, settings, baseUrl, {
      activeDevices: deviceCheck.activeCount,
      maxDevices: deviceCheck.maxDevices,
    });
    const nodes = db.listNodesWithSecrets();
    const yaml = buildClashYaml(sub, nodes, settings, db.listRuleTemplates());
    return sendText(res, 200, yaml, 'text/yaml; charset=utf-8', headers);
  }

  // GET /api/share/:token (public sanitized share card)
  const shareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
  if (method === 'GET' && shareMatch) {
    const token = safeDecodeURIComponent(shareMatch[1]);
    let sub = db.getSubscriptionByToken(token);
    if (!sub) {
      return sendError(res, 404, 'Subscription not found');
    }

    const settings = db.getSettings();
    sub = evaluateAndEnforceSubscription(db, sub, settings);
    const baseUrl = resolveBaseUrl(req, config, settings);
    const allowedIds = new Set(sub.nodeIds || []);
    const allNodes = db.listNodes();
    const visibleNodes = allNodes
      .filter((n) => n.enabled && (allowedIds.size === 0 || allowedIds.has(n.id)))
      .map((n) => ({
        id: n.id,
        name: n.name,
        region: n.region,
        protocol: n.protocol,
        status: n.status,
        latencyMs: n.latencyMs,
      }));

    const usedBytes = (sub.uploadBytes || 0) + (sub.downloadBytes || 0);
    const remainingBytes = Math.max(0, (sub.quotaBytes || 0) - usedBytes);
    const usedPct =
      sub.quotaBytes > 0 ? Math.min(100, Number(((usedBytes / sub.quotaBytes) * 100).toFixed(1))) : 0;

    return sendJson(res, 200, {
      subscription: {
        id: sub.id,
        name: sub.name,
        status: sub.status,
        quotaBytes: sub.quotaBytes,
        uploadBytes: sub.uploadBytes,
        downloadBytes: sub.downloadBytes,
        usedBytes,
        remainingBytes,
        usedPct,
        expireAt: sub.expireAt,
        pullCount: sub.pullCount,
        lastPullAt: sub.lastPullAt,
        ruleTemplate: sub.ruleTemplate,
        maxDevices: sub.maxDevices,
        activeDeviceCount: sub.activeDeviceCount,
        notes: sub.notes || '',
        subscribeUrl: `${baseUrl}/sub/${sub.token}`,
        blockedReason: sub.status !== 'active' ? getBlockedReason(sub) : '',
      },
      nodes: visibleNodes,
    });
  }

  // Cumulative snapshots: authoritative server counters, persistent baseline and replay safety.
  if (method === 'POST' && pathname === '/api/webhook/usage-snapshot') {
    const provided = String(req.headers['x-webhook-secret'] || '').trim();
    if (!config.webhookSecret || !provided || !safeEqualString(provided,config.webhookSecret)) return sendError(res,401,'Invalid or missing X-Webhook-Secret');
    const result = applyUsageSnapshot(db,await readJsonBody(req));
    return sendJson(res,200,{ok:true,...result});
  }

  // POST /api/webhook/usage (authenticated via X-Webhook-Secret)
  if (method === 'POST' && pathname === '/api/webhook/usage') {
    const expectedSecret = config.webhookSecret;
    const providedSecret = String(req.headers['x-webhook-secret'] || '').trim();
    if (!expectedSecret || !providedSecret || !safeEqualString(providedSecret, expectedSecret)) {
      return sendError(res, 401, 'Invalid or missing X-Webhook-Secret');
    }

    const body = await readJsonBody(req);
    const uploadBytes =
      body.uploadBytes !== undefined
        ? Number(body.uploadBytes)
        : Math.round(Number(body.uploadMb || 0) * 1024 * 1024);
    const downloadBytes =
      body.downloadBytes !== undefined
        ? Number(body.downloadBytes)
        : Math.round(Number(body.downloadMb || 0) * 1024 * 1024);

    let sub = null;
    if (body.subscriptionId) sub = db.getSubscription(body.subscriptionId);
    else if (body.token) sub = db.getSubscriptionByToken(body.token);
    else if (body.email) sub = db.getSubscriptionByEmail(body.email);

    let node = null;
    if (body.nodeId) node = db.getNode(body.nodeId);

    if (!sub && !node) {
      return sendError(res, 404, 'No matching subscription or node found');
    }

    let newlyExhausted = false;
    let updatedSub = null;
    let deviceReport = null;
    if (sub) {
      const result = await applySubscriptionConsume(db, sub, uploadBytes, downloadBytes, 'webhook');
      updatedSub = result.subscription;
      newlyExhausted = result.newlyExhausted;

      const hasDevicePayload = Boolean(
        body.deviceId || body.deviceFingerprint || body.ip || body.clientApp
      );
      if (hasDevicePayload) {
        const whClientApp =
          String(body.clientApp || '').trim() || detectClientApp(body.userAgent || '');
        const whIp = String(body.ip || '').trim();
        const whExplicitId = String(body.deviceId || body.deviceFingerprint || '').trim();
        const whFp = buildDeviceFingerprint({
          explicitId: whExplicitId,
          clientApp: whClientApp,
          ip: whIp,
        });
        const whName =
          String(body.deviceName || '').trim() ||
          (whExplicitId
            ? `${whClientApp !== 'Unknown' ? whClientApp : 'Device'} (${whExplicitId.slice(0, 32)})`
            : `${whClientApp} (${whIp || 'webhook'})`);
        deviceReport = db.recordOrCheckSubscriptionDevice(sub.id, {
          fingerprint: whFp,
          deviceName: whName,
          clientApp: whClientApp,
          ip: whIp,
          userAgent: String(body.userAgent || '').trim().slice(0, 256),
        });
        updatedSub = db.getSubscription(sub.id);
      }
    }

    let updatedNode = null;
    if (node) {
      updatedNode = db.updateNode(node.id, {
        uploadBytes: (node.uploadBytes || 0) + Math.max(0, Math.round(uploadBytes)),
        downloadBytes: (node.downloadBytes || 0) + Math.max(0, Math.round(downloadBytes)),
      });
      if (!sub) {
        db.recordTrafficDelta(uploadBytes, downloadBytes);
      }
    }

    db.addAudit({
      actor: 'webhook',
      module: sub ? 'sub' : 'vps',
      action: 'usage_report',
      target: sub ? sub.id : node.id,
      detail: `+${Math.round(uploadBytes)} up / +${Math.round(downloadBytes)} down`,
      status: 'ok',
    });

    return sendJson(res, 200, {
      ok: true,
      subscription: updatedSub,
      node: updatedNode,
      newlyExhausted,
      ...(deviceReport ? { device: deviceReport } : {}),
    });
  }

  // ==================== Protected Admin Endpoints ====================
  if (!user) return false;

  // --- VPS Nodes ---

  if (method === 'GET' && pathname === '/api/vps/nodes') {
    const nodes = db.listNodes();
    return sendJson(res, 200, { nodes, summary: summarizeNodes(nodes) });
  }

  if (method === 'POST' && pathname === '/api/vps/nodes') {
    const body = await readJsonBody(req);
    const node = db.createNode(body);
    db.addAudit({
      actor: user.username,
      module: 'vps',
      action: 'create_node',
      target: node.id,
      detail: `Created VPS node "${node.name}" (${node.protocol}://${node.domain || node.publicIp}:${node.port})`,
      status: 'ok',
    });
    return sendJson(res, 201, { node });
  }

  if (method === 'POST' && pathname === '/api/vps/parse-import') {
    const body = await readJsonBody(req);
    const raw = body.raw ?? body.text ?? body.content ?? '';
    const parsed = parseNodeImport(raw);
    return sendJson(res, 200, { parsed });
  }

  if (method === 'POST' && pathname === '/api/vps/nodes/probe-all') {
    const nodes = db.listNodes().filter((n) => n.enabled);
    const results = await Promise.all(
      nodes.map(async (node) => {
        const host = node.domain || node.publicIp;
        const probe = await probeNodeTcp(host, node.port, 3500);
        const updated = db.updateNode(node.id, {
          status: probe.reachable ? 'online' : 'offline',
          latencyMs: probe.reachable ? probe.latencyMs : 0,
          lastProbedAt: new Date().toISOString(),
        });
        if (!probe.reachable) {
          db.recordSecurityEvent({
            category: 'vps_offline',
            source: 'vps',
            severity: 'danger',
            host: host || node.name,
            listener: node.network || 'tcp',
            method: 'PROBE',
            path: `${node.protocol || 'tcp'}://${host || node.name}:${node.port}`,
            statusCode: 0,
            clientIp: node.publicIp || '',
            durationMs: probe.latencyMs || 0,
            title: `VPS 节点探针掉线: ${node.name}`,
            detail: `批量探针检测 ${host}:${node.port} 不可达 (${probe.error || 'timeout'})`,
            retentionTier: 'standard',
          });
        }
        return {
          id: node.id,
          name: node.name,
          reachable: probe.reachable,
          latencyMs: probe.latencyMs,
          error: probe.error,
          node: updated,
        };
      })
    );
    db.addAudit({
      actor: user.username,
      module: 'vps',
      action: 'probe_all_nodes',
      target: `${results.length} nodes`,
      detail: `${results.filter((r) => r.reachable).length}/${results.length} reachable`,
      status: 'ok',
    });
    return sendJson(res, 200, { results, nodes: db.listNodes() });
  }

  const nodeTrafficMatch = pathname.match(/^\/api\/vps\/nodes\/([^/]+)\/traffic$/);
  if (method === 'POST' && nodeTrafficMatch) {
    const id = safeDecodeURIComponent(nodeTrafficMatch[1]);
    const existing = db.getNode(id);
    if (!existing) return sendError(res, 404, 'VPS node not found');

    const body = await readJsonBody(req);
    const mode = String(body.mode || 'add').toLowerCase();
    const reqUp = Math.max(0, Math.round(Number(body.uploadBytes ?? 0)));
    const reqDown = Math.max(0, Math.round(Number(body.downloadBytes ?? 0)));

    let uploadBytes = existing.uploadBytes;
    let downloadBytes = existing.downloadBytes;
    if (mode === 'reset') {
      uploadBytes = 0;
      downloadBytes = 0;
    } else if (mode === 'set') {
      uploadBytes = reqUp;
      downloadBytes = reqDown;
    } else {
      uploadBytes += reqUp;
      downloadBytes += reqDown;
      db.recordTrafficDelta(reqUp, reqDown);
    }

    const node = db.updateNode(id, { uploadBytes, downloadBytes });
    db.addAudit({
      actor: user.username,
      module: 'vps',
      action: `traffic_${mode}`,
      target: id,
      detail: `Node "${node.name}" traffic updated (${mode})`,
      status: 'ok',
    });
    return sendJson(res, 200, { node });
  }

  const nodeProbeMatch = pathname.match(/^\/api\/vps\/nodes\/([^/]+)\/probe$/);
  if (method === 'POST' && nodeProbeMatch) {
    const id = safeDecodeURIComponent(nodeProbeMatch[1]);
    const existing = db.getNode(id);
    if (!existing) return sendError(res, 404, 'VPS node not found');

    const host = existing.domain || existing.publicIp;
    const probe = await probeNodeTcp(host, existing.port, 3500);
    const node = db.updateNode(id, {
      status: probe.reachable ? 'online' : 'offline',
      latencyMs: probe.reachable ? probe.latencyMs : 0,
      lastProbedAt: new Date().toISOString(),
    });
    if (!probe.reachable) {
      db.recordSecurityEvent({
        category: 'vps_offline',
        source: 'vps',
        severity: 'danger',
        host: host || existing.name,
        listener: existing.network || 'tcp',
        method: 'PROBE',
        path: `${existing.protocol || 'tcp'}://${host || existing.name}:${existing.port}`,
        statusCode: 0,
        clientIp: existing.publicIp || '',
        durationMs: probe.latencyMs || 0,
        title: `VPS 节点探针掉线: ${existing.name}`,
        detail: `TCP 探针检测 ${host}:${existing.port} 不可达 (${probe.error || 'timeout'})`,
        retentionTier: 'standard',
      });
    }
    return sendJson(res, 200, {
      node,
      latencyMs: probe.latencyMs,
      reachable: probe.reachable,
      error: probe.error,
    });
  }

  const nodeIdMatch = pathname.match(/^\/api\/vps\/nodes\/([^/]+)$/);
  if (nodeIdMatch) {
    const id = safeDecodeURIComponent(nodeIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const node = db.updateNode(id, body);
      if (!node) return sendError(res, 404, 'VPS node not found');
      db.addAudit({
        actor: user.username,
        module: 'vps',
        action: 'update_node',
        target: id,
        detail: `Updated VPS node "${node.name}"`,
        status: 'ok',
      });
      return sendJson(res, 200, { node });
    }
    if (method === 'DELETE') {
      const existing = db.getNode(id);
      if (!existing) return sendError(res, 404, 'VPS node not found');
      db.deleteNode(id);
      db.addAudit({
        actor: user.username,
        module: 'vps',
        action: 'delete_node',
        target: id,
        detail: `Deleted VPS node "${existing.name}" and cleaned subscription references`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- Reusable routing templates (authenticated admin API) ---
  if (pathname === '/api/rule-groups') {
    if (method === 'GET') return sendJson(res, 200, { groups: db.listRuleGroups() });
    if (method === 'POST') {
      const value = normalizeRuleGroup(await readJsonBody(req));
      const sources = value.kind === 'remote' ? await validateRuleSources(value.remoteSources) : [];
      const group = db.createRuleGroup(value, sources);
      db.addAudit({ actor: user.username, module: 'sub', action: 'create_rule_group', target: group.id, detail: `Created rule group "${group.name}"` });
      return sendJson(res, 201, { group });
    }
  }
  const groupMatch = pathname.match(/^\/api\/rule-groups\/([^/]+)$/);
  if (groupMatch) {
    const id = safeDecodeURIComponent(groupMatch[1]);
    if (method === 'PATCH') {
      const existing = db.getRuleGroup(id); if (!existing) return sendError(res, 404, '规则分组不存在');
      const value = normalizeRuleGroup({ ...existing, ...await readJsonBody(req) });
      const sources = value.kind === 'remote' ? await validateRuleSources(value.remoteSources) : [];
      const group = db.updateRuleGroup(id, value, sources);
      if (!group) return sendError(res, 404, '规则分组不存在');
      db.addAudit({ actor: user.username, module: 'sub', action: 'update_rule_group', target: id, detail: `Updated rule group "${group.name}" (${group.templateCount} templates)` });
      return sendJson(res, 200, { group });
    }
    if (method === 'DELETE') {
      if (!db.deleteRuleGroup(id)) return sendError(res, 404, '规则分组不存在');
      db.addAudit({ actor: user.username, module: 'sub', action: 'delete_rule_group', target: id, detail: 'Deleted unused rule group' });
      return sendJson(res, 200, { ok: true });
    }
  }
  if (pathname === '/api/rule-templates') {
    if (method === 'GET') return sendJson(res, 200, { templates: db.listRuleTemplates(), defaultTemplateId: db.getSettings().defaultRuleTemplate || 'standard' });
    if (method === 'POST') {
      const template = db.createRuleTemplate(await readJsonBody(req));
      db.addAudit({ actor: user.username, module: 'sub', action: 'create_rule_template', target: template.id, detail: `Created routing template "${template.name}"` });
      return sendJson(res, 201, { template });
    }
  }
  const templateMatch = pathname.match(/^\/api\/rule-templates\/([^/]+)$/);
  if (templateMatch) {
    const id = safeDecodeURIComponent(templateMatch[1]);
    if (method === 'PATCH') {
      const template = db.updateRuleTemplate(id, await readJsonBody(req));
      if (!template) return sendError(res, 404, '规则模板不存在');
      db.addAudit({ actor: user.username, module: 'sub', action: 'update_rule_template', target: id, detail: `Updated routing template "${template.name}" (${template.inUseCount} subscriptions)` });
      return sendJson(res, 200, { template });
    }
    if (method === 'DELETE') {
      if (!db.deleteRuleTemplate(id)) return sendError(res, 404, '规则模板不存在');
      db.addAudit({ actor: user.username, module: 'sub', action: 'delete_rule_template', target: id, detail: 'Deleted unused routing template' });
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- Subscriptions ---

  if (method === 'GET' && pathname === '/api/subscriptions') {
    const subs = db.listSubscriptions().map(sub => ({...sub,usageAccounting:getUsageAccounting(db,sub)}));
    return sendJson(res, 200, { subscriptions: subs, summary: summarizeSubscriptions(subs) });
  }

  if (method === 'POST' && pathname === '/api/subscriptions') {
    const body = await readJsonBody(req);
    const subscription = db.createSubscription(body);
    invalidateSharedUsageSources(db);
    db.addAudit({
      actor: user.username,
      module: 'sub',
      action: 'create_subscription',
      target: subscription.id,
      detail: `Created subscription "${subscription.name}"`,
      status: 'ok',
    });
    return sendJson(res, 201, { subscription });
  }

  const subActionMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/(consume|reset|rotate-token|yaml)$/);
  if (subActionMatch) {
    const id = safeDecodeURIComponent(subActionMatch[1]);
    const action = subActionMatch[2];
    const existing = db.getSubscription(id);
    if (!existing) return sendError(res, 404, 'Subscription not found');

    if (action === 'consume' && method === 'POST') {
      const body = await readJsonBody(req);
      const uploadBytes =
        body.uploadBytes !== undefined
          ? Number(body.uploadBytes)
          : Math.round(Number(body.uploadMb || 0) * 1024 * 1024);
      const downloadBytes =
        body.downloadBytes !== undefined
          ? Number(body.downloadBytes)
          : Math.round(Number(body.downloadMb || 0) * 1024 * 1024);

      const result = await applySubscriptionConsume(
        db,
        existing,
        uploadBytes,
        downloadBytes,
        user.username
      );
      return sendJson(res, 200, result);
    }

    if (action === 'reset' && method === 'POST') {
      const subscription = resetUsagePeriod(db,id);
      db.addAudit({
        actor: user.username,
        module: 'sub',
        action: 'reset_traffic',
        target: id,
        detail: `Reset traffic and restored active status for "${subscription.name}"`,
        status: 'ok',
      });
      return sendJson(res, 200, { subscription });
    }

    if (action === 'rotate-token' && method === 'POST') {
      const subscription = db.updateSubscription(id, {
        token: generateToken(24),
        revokedAt: new Date().toISOString(),
      });
      db.addAudit({
        actor: user.username,
        module: 'sub',
        action: 'rotate_token',
        target: id,
        detail: `Rotated subscription token for "${subscription.name}"`,
        status: 'ok',
      });
      return sendJson(res, 200, { subscription });
    }

    if (action === 'yaml' && method === 'GET') {
      const settings = db.getSettings();
      const sub = evaluateAndEnforceSubscription(db, existing, settings);
      const baseUrl = resolveBaseUrl(req, config, settings);
      const headers = buildSubscriptionHeaders(sub, settings, baseUrl);
      const blocked = sub.status !== 'active';
      const reason = blocked ? getBlockedReason(sub) : '';
      const yaml = blocked
        ? buildNoticeClashYaml(sub, settings, reason)
        : buildClashYaml(sub, db.listNodesWithSecrets(), settings, db.listRuleTemplates());
      return sendJson(res, 200, { yaml, headers, blocked, reason });
    }
  }

  const subDevicesClearMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/devices\/clear$/);
  if (method === 'POST' && subDevicesClearMatch) {
    const id = safeDecodeURIComponent(subDevicesClearMatch[1]);
    const existing = db.getSubscription(id);
    if (!existing) return sendError(res, 404, 'Subscription not found');
    const removed = db.clearSubscriptionDevices(id);
    db.addAudit({
      actor: user.username,
      module: 'sub',
      action: 'clear_subscription_devices',
      target: id,
      detail: `Cleared ${removed} tracked device(s) for "${existing.name}"`,
      status: 'ok',
    });
    return sendJson(res, 200, { ok: true, removed });
  }

  const subDeviceItemMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/devices\/([^/]+)$/);
  if (method === 'DELETE' && subDeviceItemMatch) {
    const id = safeDecodeURIComponent(subDeviceItemMatch[1]);
    const deviceId = safeDecodeURIComponent(subDeviceItemMatch[2]);
    const existing = db.getSubscription(id);
    if (!existing) return sendError(res, 404, 'Subscription not found');
    const removed = db.removeSubscriptionDevice(id, deviceId);
    if (!removed) return sendError(res, 404, 'Device not found');
    const activeCount = db.countActiveSubscriptionDevices(id);
    db.addAudit({
      actor: user.username,
      module: 'sub',
      action: 'remove_subscription_device',
      target: id,
      detail: `Removed device ${deviceId} from "${existing.name}" (active: ${activeCount})`,
      status: 'ok',
    });
    return sendJson(res, 200, { ok: true, activeCount });
  }

  const subDevicesListMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/devices$/);
  if (method === 'GET' && subDevicesListMatch) {
    const id = safeDecodeURIComponent(subDevicesListMatch[1]);
    const existing = db.getSubscription(id);
    if (!existing) return sendError(res, 404, 'Subscription not found');
    const settings = db.getSettings();
    const devices = db.listSubscriptionDevices(id);
    const activeCount = devices.filter((d) => d.active).length;
    return sendJson(res, 200, {
      devices,
      activeCount,
      maxDevices: existing.maxDevices,
      deviceWindowHours: Number(settings.deviceWindowHours ?? 24),
    });
  }

  const accountingMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/accounting$/);
  if (method === 'GET' && accountingMatch) {
    const sub = db.getSubscription(safeDecodeURIComponent(accountingMatch[1]));
    if (!sub) return sendError(res,404,'Subscription not found');
    return sendJson(res,200,{accounting:getUsageAccounting(db,sub)});
  }

  const subIdMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
  if (subIdMatch) {
    const id = safeDecodeURIComponent(subIdMatch[1]);
    if (method === 'PATCH') {
      const prev = db.getSubscription(id);
      if (!prev) return sendError(res, 404, 'Subscription not found');
      const body = await readJsonBody(req);
      const before = db.getSubscription(id);
      const decreasesTraffic = before && ((body.uploadBytes !== undefined && Number(body.uploadBytes) < before.uploadBytes) || (body.downloadBytes !== undefined && Number(body.downloadBytes) < before.downloadBytes));
      const subscription = decreasesTraffic ? resetUsagePeriod(db,id,body) : db.updateSubscription(id, body);
      invalidateSharedUsageSources(db);
      if (!subscription) return sendError(res, 404, 'Subscription not found');

      const maxDevicesChanged = prev.maxDevices !== subscription.maxDevices;
      if (maxDevicesChanged) {
        const boundNodes = db
          .listNodesWithSecrets()
          .filter(
            (n) =>
              n.adapterType === '3x-ui' &&
              n.adapterEndpoint &&
              (subscription.nodeIds.length === 0 || subscription.nodeIds.includes(n.id))
          );
        if (boundNodes.length > 0) {
          await Promise.allSettled(
            boundNodes.map((n) => createNodeAdapter(n).syncDeviceLimit(subscription))
          );
        }
      }

      db.addAudit({
        actor: user.username,
        module: 'sub',
        action: 'update_subscription',
        target: id,
        detail: maxDevicesChanged
          ? `Updated subscription "${subscription.name}" (maxDevices: ${prev.maxDevices} -> ${subscription.maxDevices})`
          : `Updated subscription "${subscription.name}"`,
        status: 'ok',
      });
      return sendJson(res, 200, { subscription });
    }
    if (method === 'DELETE') {
      const existing = db.getSubscription(id);
      if (!existing) return sendError(res, 404, 'Subscription not found');
      db.deleteSubscription(id);
      db.addAudit({
        actor: user.username,
        module: 'sub',
        action: 'delete_subscription',
        target: id,
        detail: `Deleted subscription "${existing.name}"`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true });
    }
  }

  return false;
}
