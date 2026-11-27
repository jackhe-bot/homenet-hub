import { probeNodeTcp } from './adapters/vps-providers.mjs';

export class HubScheduler {
  constructor(config, db) {
    this.config = config;
    this.db = db;
    this._timers = [];
  }

  start() {
    if (!this.config.enableScheduler) return;

    // 1. Every 60s: enforce subscription expiration, quota circuit break, monthly VPS traffic reset, session pruning
    const maintenanceTimer = setInterval(() => {
      try {
        this.runMaintenanceTick();
      } catch {
        // never crash background loop
      }
    }, 60 * 1000);
    maintenanceTimer.unref();
    this._timers.push(maintenanceTimer);

    // 2. Periodic TCP probe for enabled VPS nodes (if probeIntervalMin > 0)
    const intervalMin = Number(this.db.getSettings().probeIntervalMin ?? this.config.probeIntervalMin);
    if (intervalMin > 0 && !this.config.demoMode) {
      const probeTimer = setInterval(() => {
        this.runProbeTick().catch(() => {});
      }, intervalMin * 60 * 1000);
      probeTimer.unref();
      this._timers.push(probeTimer);
    }
  }

  stop() {
    for (const timer of this._timers) {
      clearInterval(timer);
    }
    this._timers = [];
  }

  runMaintenanceTick(now = new Date()) {
    this.db.pruneExpiredSessions();
    const settings = this.db.getSettings();

    // Subscription expiration & quota enforcement
    const subs = this.db.listSubscriptions();
    for (const sub of subs) {
      if (sub.status === 'active') {
        if (sub.expireAt && Date.parse(sub.expireAt) <= now.getTime()) {
          this.db.updateSubscription(sub.id, { status: 'expired' });
          this.db.addAudit({
            actor: 'scheduler',
            module: 'sub',
            action: 'auto_expire',
            target: sub.id,
            detail: `Subscription "${sub.name}" expired`,
            status: 'ok',
          });
          continue;
        }
        const used = (sub.uploadBytes || 0) + (sub.downloadBytes || 0);
        if (settings.autoCircuitBreak && sub.quotaBytes > 0 && used >= sub.quotaBytes) {
          this.db.updateSubscription(sub.id, { status: 'exhausted' });
          this.db.addAudit({
            actor: 'scheduler',
            module: 'sub',
            action: 'auto_circuit_break',
            target: sub.id,
            detail: `Subscription "${sub.name}" exceeded quota and was paused`,
            status: 'ok',
          });
        }
      }
    }

    // Monthly VPS node traffic reset by resetDay (idempotent per YYYY-MM)
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentDay = now.getDate();
    const nodes = this.db.listNodesWithSecrets();
    for (const node of nodes) {
      const resetDay = Math.min(28, Math.max(1, Number(node.resetDay || 1)));
      if (currentDay >= resetDay && node.lastResetMonth !== currentMonth) {
        if ((node.uploadBytes || 0) > 0 || (node.downloadBytes || 0) > 0) {
          this.db.updateNode(node.id, {
            uploadBytes: 0,
            downloadBytes: 0,
            lastResetMonth: currentMonth,
          });
          this.db.addAudit({
            actor: 'scheduler',
            module: 'vps',
            action: 'monthly_traffic_reset',
            target: node.id,
            detail: `Reset monthly traffic for "${node.name}" (resetDay=${resetDay}, month=${currentMonth})`,
            status: 'ok',
          });
        } else {
          this.db.updateNode(node.id, { lastResetMonth: currentMonth });
        }
      }
    }
  }

  async runProbeTick() {
    const nodes = this.db.listNodes().filter((n) => n.enabled);
    await Promise.all(
      nodes.map(async (node) => {
        const host = node.domain || node.publicIp;
        if (!host) return;
        const result = await probeNodeTcp(host, node.port, 3500);
        this.db.updateNode(node.id, {
          status: result.reachable ? 'online' : 'offline',
          latencyMs: result.reachable ? result.latencyMs : 0,
          lastProbedAt: new Date().toISOString(),
        });
      })
    );
  }
}
