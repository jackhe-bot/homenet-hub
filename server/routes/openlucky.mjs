import { readJsonBody, safeDecodeURIComponent, sendError, sendJson } from '../http-utils.mjs';
import { describeSite } from '../site-access.mjs';
const savingSites = new Set();

function enrichRuleWithWaf(rule, waf, wafRoutes) {
  if (!rule) return rule;
  const resolved = waf
    ? waf.resolveRealUpstream(rule.listener, rule.domain, rule.target, wafRoutes)
    : { viaWaf: false, registered: false, realUpstream: '' };
  return {
    ...rule,
    viaWaf: Boolean(resolved.viaWaf),
    wafRegistered: Boolean(resolved.registered),
    wafRealUpstream: resolved.realUpstream || '',
  };
}

export async function handleOpenLuckyRoutes(ctx) {
  const { req, res, pathname, db, openlucky, waf, user } = ctx;
  const method = req.method;
  if (!user) return false;

  const siteMatch = pathname.match(/^\/api\/openlucky\/sites\/([^/]+)$/);
  if ((method === 'PATCH' && siteMatch) || (method === 'POST' && pathname === '/api/openlucky/sites')) {
    const body = await readJsonBody(req);
    const domain = siteMatch ? safeDecodeURIComponent(siteMatch[1]) : String(body.domain || '');
    if (savingSites.has(domain.toLowerCase())) return sendError(res, 409, '该站点正在保存，请稍后重试');
    savingSites.add(domain.toLowerCase());
    try {
      const result = await openlucky.saveSite(domain, body, method === 'POST');
      db.addAudit({ actor: user.username, module: 'openlucky', action: 'save_site_access', target: domain,
        detail: `站点访问：公网 ${result.site.publicEnabled ? '开启' : '关闭'}；内网 ${result.site.lanEnabled ? '开启' : '关闭'}；备份 ${result.backupFile}`, status: 'ok' });
      return sendJson(res, method === 'POST' ? 201 : 200, result);
    } finally { savingSites.delete(domain.toLowerCase()); }
  }

  // GET /api/openlucky/overview
  if (method === 'GET' && pathname === '/api/openlucky/overview') {
    const [overview, wafStatus] = await Promise.all([
      openlucky.getOverview(),
      waf ? waf.getStatus() : Promise.resolve(null),
    ]);
    const settings = db.getSettings();
    const wafRoutes = Array.isArray(wafStatus?.routes) ? wafStatus.routes : [];

    const hits=new Map(db.db.prepare('SELECT lower(host) host, COUNT(*) n FROM security_events WHERE cleared_at = \'\' AND created_at >= ? GROUP BY lower(host)').all(new Date(Date.now()-86400000).toISOString()).map(r=>[r.host,Number(r.n)]));
    const enrichedWebRules = (overview.webRules || []).map((rule) =>
      ({...enrichRuleWithWaf(rule, waf, wafRoutes),anomalyHits24h:hits.get(String(rule.domain).toLowerCase())||0})
    );
    const enrichedById = new Map(enrichedWebRules.map((r) => [r.id, r]));
    const enrichedPairedDomains = (overview.pairedDomains || []).map((pair) => ({
      ...pair,
      defaultRule: pair.defaultRule
        ? enrichedById.get(pair.defaultRule.id) || enrichRuleWithWaf(pair.defaultRule, waf, wafRoutes)
        : null,
      homeRule: pair.homeRule
        ? enrichedById.get(pair.homeRule.id) || enrichRuleWithWaf(pair.homeRule, waf, wafRoutes)
        : null,
    }));

    return sendJson(res, 200, {
      ...overview,
      webRules: enrichedWebRules,
      pairedDomains: enrichedPairedDomains,
      sites: enrichedPairedDomains.map((p) => describeSite([p.defaultRule, p.homeRule].filter(Boolean))),
      waf: wafStatus,
      certPolicy: {
        certAutoRenewEnabled: Boolean(settings.certAutoRenewEnabled ?? true),
        certRenewBeforeDays: Number(settings.certRenewBeforeDays ?? 15),
      },
    });
  }

  // GET /api/openlucky/waf
  if (method === 'GET' && pathname === '/api/openlucky/waf') {
    const status = waf
      ? await waf.getStatus()
      : {
          mode: 'unconfigured',
          status: 'unconfigured',
          engine: 'ModSecurity + OWASP CRS',
          wafMode: 'unknown',
          publicUrl: '',
          defaultUpstream: 'http://127.0.0.1:25810',
          homeUpstream: 'http://127.0.0.1:25811',
          protectedCount: 0,
          routes: [],
          message: 'WAF adapter unavailable',
        };
    return sendJson(res, 200, status);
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

  // POST /api/openlucky/web/:id/toggle-waf
  const toggleWafMatch = pathname.match(/^\/api\/openlucky\/web\/([^/]+)\/toggle-waf$/);
  if (method === 'POST' && toggleWafMatch) {
    const id = safeDecodeURIComponent(toggleWafMatch[1]);
    const body = await readJsonBody(req);
    if (typeof body.enableWaf !== 'boolean') {
      return sendError(res, 400, 'enableWaf boolean is required');
    }
    if (!waf) {
      return sendError(res, 503, 'WAF adapter is unavailable');
    }

    const [overview, wafStatus] = await Promise.all([
      openlucky.getOverview(),
      waf.getStatus(),
    ]);
    const rule = (overview.webRules || []).find((r) => r.id === id);
    if (!rule) {
      return sendError(res, 404, 'Web rule not found');
    }

    if (!waf.isValidWafDomain(rule.domain)) {
      return sendError(res, 400, `规则域名 ${rule.domain} 格式不合法，拒绝同步至 WAF`);
    }

    const wafRoutes = Array.isArray(wafStatus?.routes) ? wafStatus.routes : [];
    const resolved = waf.resolveRealUpstream(rule.listener, rule.domain, rule.target, wafRoutes);
    const fallbackTarget = String(body.fallbackTarget || '').trim().replace(/\/+$/, '');

    if (body.enableWaf) {
      // Enable WAF (zero-downtime order):
      // 1. Validate realUpstream & block loopback to WAF itself
      let realUpstream = '';
      if (waf.isWafUpstreamTarget(rule.target)) {
        if (resolved.registered && waf.isValidUpstreamUrl(resolved.realUpstream)) {
          realUpstream = resolved.realUpstream;
        } else if (fallbackTarget && waf.isValidUpstreamUrl(fallbackTarget)) {
          realUpstream = fallbackTarget;
        } else {
          return sendError(
            res,
            400,
            `规则当前已指向 WAF 地址 (${rule.target}) 且无法确认真实后端地址，禁止形成 WAF 自环`
          );
        }
      } else {
        if (!waf.isValidUpstreamUrl(rule.target)) {
          return sendError(
            res,
            400,
            `规则上游地址 ${rule.target} 不合法或指向 WAF 自身，拒绝启用 WAF`
          );
        }
        realUpstream = String(rule.target || '').trim().replace(/\/+$/, '');
      }

      // 2. Sync WAF route FIRST so WAF is ready before OpenLucky shifts traffic (prevents 421)
      const syncRes = await waf.syncRoute({
        listener: rule.listener,
        domain: rule.domain,
        upstream: realUpstream,
        enabled: true,
      });

      // 3. Update OpenLucky rule to point to WAF entry (auto pre-write backup inside updateWebRule)
      const nextTarget = resolved.wafUpstream;
      let result;
      try {
        result = await openlucky.updateWebRule(id, { target: nextTarget });
      } catch (err) {
        // Roll back newly added WAF route if OpenLucky rule update fails
        if (!resolved.registered) {
          await waf
            .syncRoute({
              listener: rule.listener,
              domain: rule.domain,
              upstream: realUpstream,
              enabled: false,
            })
            .catch(() => {});
        }
        throw err;
      }
      const latestWaf = await waf.getStatus();
      const enrichedRule = enrichRuleWithWaf(result.rule, waf, latestWaf.routes || []);

      // 4. Audit log
      db.addAudit({
        actor: user.username,
        module: 'openlucky',
        action: 'toggle_waf',
        target: `${rule.domain} (${id})`,
        detail: `Enabled WAF via ${syncRes.mode} (${rule.target} -> ${nextTarget}, upstream=${realUpstream}); pre-write backup: ${result.backupFile}`,
        status: 'ok',
      });

      return sendJson(res, 200, {
        ok: true,
        backupFile: result.backupFile,
        syncMode: syncRes.mode,
        protectedCount: syncRes.protectedCount,
        viaWaf: enrichedRule.viaWaf,
        wafRealUpstream: enrichedRule.wafRealUpstream || realUpstream,
        rule: enrichedRule,
      });
    }

    // Disable WAF (zero-downtime order):
    // 1. Resolve real upstream from WAF route map or validated fallbackTarget
    let realUpstream = '';
    if (resolved.realUpstream && waf.isValidUpstreamUrl(resolved.realUpstream)) {
      realUpstream = resolved.realUpstream;
    } else if (fallbackTarget) {
      if (!waf.isValidUpstreamUrl(fallbackTarget)) {
        return sendError(res, 400, `fallbackTarget ${fallbackTarget} 不合法或指向 WAF 自身`);
      }
      realUpstream = fallbackTarget;
    } else {
      return sendError(
        res,
        400,
        `域名 ${rule.domain} (${rule.listener}) 未在 WAF 路由表中找到真实后端地址，请提供合法的 fallbackTarget`
      );
    }

    // 2. Restore OpenLucky rule to direct upstream FIRST to prevent downtime
    const result = await openlucky.updateWebRule(id, { target: realUpstream });

    // 3. Remove domain from WAF afterwards
    const syncRes = await waf.syncRoute({
      listener: rule.listener,
      domain: rule.domain,
      upstream: realUpstream,
      enabled: false,
    });

    const latestWaf = await waf.getStatus();
    const enrichedRule = enrichRuleWithWaf(result.rule, waf, latestWaf.routes || []);

    // 4. Audit log
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'toggle_waf',
      target: `${rule.domain} (${id})`,
      detail: `Disabled WAF via ${syncRes.mode} (${rule.target} -> ${realUpstream}); pre-write backup: ${result.backupFile}`,
      status: 'ok',
    });

    return sendJson(res, 200, {
      ok: true,
      backupFile: result.backupFile,
      syncMode: syncRes.mode,
      protectedCount: syncRes.protectedCount,
      viaWaf: enrichedRule.viaWaf,
      wafRealUpstream: enrichedRule.wafRealUpstream,
      rule: enrichedRule,
    });
  }

  // PUT / DELETE /api/openlucky/web/:id
  const webIdMatch = pathname.match(/^\/api\/openlucky\/web\/([^/]+)$/);
  if (webIdMatch) {
    const id = safeDecodeURIComponent(webIdMatch[1]);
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

  // PATCH /api/openlucky/certificates/policy
  if (method === 'PATCH' && pathname === '/api/openlucky/certificates/policy') {
    const body = await readJsonBody(req);
    const patch = {};
    if (body.certAutoRenewEnabled !== undefined) {
      patch.certAutoRenewEnabled = body.certAutoRenewEnabled;
    }
    if (body.certRenewBeforeDays !== undefined) {
      patch.certRenewBeforeDays = body.certRenewBeforeDays;
    }
    if (Object.keys(patch).length === 0) {
      return sendError(res, 400, 'Provide certAutoRenewEnabled and/or certRenewBeforeDays');
    }
    const updated = db.updateSettings(patch);
    const certPolicy = {
      certAutoRenewEnabled: Boolean(updated.certAutoRenewEnabled),
      certRenewBeforeDays: Number(updated.certRenewBeforeDays),
    };
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'update_cert_policy',
      target: 'certPolicy',
      detail: `certAutoRenewEnabled=${certPolicy.certAutoRenewEnabled}, certRenewBeforeDays=${certPolicy.certRenewBeforeDays}`,
      status: 'ok',
    });
    return sendJson(res, 200, { ok: true, certPolicy, settings: updated });
  }

  // POST /api/openlucky/certificates/auto-renew-check
  if (method === 'POST' && pathname === '/api/openlucky/certificates/auto-renew-check') {
    const body = await readJsonBody(req);
    const settings = db.getSettings();
    const beforeDays =
      body.beforeDays !== undefined ? body.beforeDays : settings.certRenewBeforeDays ?? 15;
    const force = Boolean(body.force);
    const result = await openlucky.runAutoRenewCheck({ beforeDays, force });

    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'cert_auto_renew_check',
      target: 'certificates',
      detail: `checked=${result.checked}, renewed=${result.renewed.length}, skipped=${result.skipped.length}, failed=${result.failed.length}, beforeDays=${result.beforeDays}, force=${force}`,
      status: result.failed.length > 0 && result.renewed.length === 0 ? 'error' : 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/openlucky/certificates/:id/renew
  const renewMatch = pathname.match(/^\/api\/openlucky\/certificates\/([^/]+)\/renew$/);
  if (method === 'POST' && renewMatch) {
    const id = safeDecodeURIComponent(renewMatch[1]);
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

  // PUT /api/openlucky/certificates/:id
  const certIdMatch = pathname.match(/^\/api\/openlucky\/certificates\/([^/]+)$/);
  if (method === 'PUT' && certIdMatch) {
    const id = safeDecodeURIComponent(certIdMatch[1]);
    const body = await readJsonBody(req);
    if (typeof body.autoRenew !== 'boolean') {
      return sendError(res, 400, 'autoRenew boolean is required');
    }
    const result = await openlucky.updateCertificate(id, { autoRenew: body.autoRenew });
    db.addAudit({
      actor: user.username,
      module: 'openlucky',
      action: 'update_certificate',
      target: id,
      detail: `Set autoRenew=${body.autoRenew}; pre-write backup: ${result.backupFile}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  return false;
}
