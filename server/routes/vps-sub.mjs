import { safeEqualString } from '../auth.mjs';
import {
  buildClashYaml,
  buildNoticeClashYaml,
  buildSubscriptionHeaders,
  getBlockedReason,
  parseNodeImport,
} from '../clash-builder.mjs';
import { generateToken } from '../db.mjs';
import { createNodeAdapter, probeNodeTcp } from '../adapters/vps-providers.mjs';
import {
  readJsonBody,
  resolveBaseUrl,
  sendError,
  sendJson,
  sendText,
} from '../http-utils.mjs';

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
    const token = decodeURIComponent(subPullMatch[1]);
    let sub = db.getSubscriptionByToken(token);
    if (!sub) {
      return sendError(res, 404, 'Subscription not found');
    }

    const settings = db.getSettings();
    sub = evaluateAndEnforceSubscription(db, sub, settings);
    sub = db.recordSubscriptionPull(sub.id);
    const baseUrl = resolveBaseUrl(req, config, settings);
    const headers = buildSubscriptionHeaders(sub, settings, baseUrl);
    const fallbackParam = String(url.searchParams.get('fallback') || '').toLowerCase();

    if (sub.status !== 'active') {
      const reason = getBlockedReason(sub);
      if (fallbackParam === 'notice' || settings.blockedSubBehavior === 'notice') {
        const noticeYaml = buildNoticeClashYaml(sub, settings, reason);
        return sendText(res, 200, noticeYaml, 'text/yaml; charset=utf-8', headers);
      }
      return sendJson(res, 403, { ok: false, status: sub.status, error: reason }, headers);
    }

    const nodes = db.listNodesWithSecrets();
    const yaml = buildClashYaml(sub, nodes, settings);
    return sendText(res, 200, yaml, 'text/yaml; charset=utf-8', headers);
  }

  // GET /api/share/:token (public sanitized share card)
  const shareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
  if (method === 'GET' && shareMatch) {
    const token = decodeURIComponent(shareMatch[1]);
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
        notes: sub.notes || '',
        subscribeUrl: `${baseUrl}/sub/${sub.token}`,
        blockedReason: sub.status !== 'active' ? getBlockedReason(sub) : '',
      },
      nodes: visibleNodes,
    });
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
    if (sub) {
      const result = await applySubscriptionConsume(db, sub, uploadBytes, downloadBytes, 'webhook');
      updatedSub = result.subscription;
      newlyExhausted = result.newlyExhausted;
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
    const id = decodeURIComponent(nodeTrafficMatch[1]);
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
    const id = decodeURIComponent(nodeProbeMatch[1]);
    const existing = db.getNode(id);
    if (!existing) return sendError(res, 404, 'VPS node not found');

    const host = existing.domain || existing.publicIp;
    const probe = await probeNodeTcp(host, existing.port, 3500);
    const node = db.updateNode(id, {
      status: probe.reachable ? 'online' : 'offline',
      latencyMs: probe.reachable ? probe.latencyMs : 0,
      lastProbedAt: new Date().toISOString(),
    });
    return sendJson(res, 200, {
      node,
      latencyMs: probe.latencyMs,
      reachable: probe.reachable,
      error: probe.error,
    });
  }

  const nodeIdMatch = pathname.match(/^\/api\/vps\/nodes\/([^/]+)$/);
  if (nodeIdMatch) {
    const id = decodeURIComponent(nodeIdMatch[1]);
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

  // --- Subscriptions ---

  if (method === 'GET' && pathname === '/api/subscriptions') {
    const subs = db.listSubscriptions();
    return sendJson(res, 200, { subscriptions: subs, summary: summarizeSubscriptions(subs) });
  }

  if (method === 'POST' && pathname === '/api/subscriptions') {
    const body = await readJsonBody(req);
    const subscription = db.createSubscription(body);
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
    const id = decodeURIComponent(subActionMatch[1]);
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
      const subscription = db.updateSubscription(id, {
        uploadBytes: 0,
        downloadBytes: 0,
        status: 'active',
      });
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
        : buildClashYaml(sub, db.listNodesWithSecrets(), settings);
      return sendJson(res, 200, { yaml, headers, blocked, reason });
    }
  }

  const subIdMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
  if (subIdMatch) {
    const id = decodeURIComponent(subIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const subscription = db.updateSubscription(id, body);
      if (!subscription) return sendError(res, 404, 'Subscription not found');
      db.addAudit({
        actor: user.username,
        module: 'sub',
        action: 'update_subscription',
        target: id,
        detail: `Updated subscription "${subscription.name}"`,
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
