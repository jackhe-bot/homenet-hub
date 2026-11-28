import crypto from 'node:crypto';

const fail = (code, message) => { throw Object.assign(new Error(message), {statusCode: code}); };
const hash = (value) => crypto.createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex');
const isBound = (sub, node) => !sub.nodeIds.length || sub.nodeIds.includes(node.id);
const identity = (sub, node) => node.credentialMode === 'node_static' && node.staticCredential ? node.staticCredential : sub.uuid || node.staticCredential || '00000000-0000-4000-8000-000000000000';
const hasSchema = (db) => Boolean(db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='subscription_usage_sources'").get());

export function initializeUsageAccounting(db) {
  db.db.exec(`CREATE TABLE IF NOT EXISTS subscription_usage_periods (
    subscription_id TEXT PRIMARY KEY REFERENCES subscriptions(id) ON DELETE CASCADE,
    period_id TEXT NOT NULL, started_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS subscription_usage_sources (
    subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL REFERENCES vps_nodes(id) ON DELETE CASCADE,
    credential_hash TEXT NOT NULL, source_kind TEXT NOT NULL, source_epoch TEXT NOT NULL,
    period_id TEXT NOT NULL, upload_total INTEGER, download_total INTEGER,
    observed_at TEXT, baseline_at TEXT, attempted_at TEXT NOT NULL,
    needs_baseline INTEGER NOT NULL DEFAULT 1, issue TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(subscription_id,node_id));`);
}

function period(db, subscriptionId, startedAt) {
  let row = db.db.prepare('SELECT * FROM subscription_usage_periods WHERE subscription_id=?').get(subscriptionId);
  if (!row) {
    db.db.prepare('INSERT INTO subscription_usage_periods VALUES(?,?,?)').run(subscriptionId, crypto.randomUUID(), startedAt);
    row = db.db.prepare('SELECT * FROM subscription_usage_periods WHERE subscription_id=?').get(subscriptionId);
  }
  return row;
}

function sharesIdentity(db, sub, node) {
  const target = hash(identity(sub, node));
  return db.listSubscriptions().some((other) => other.id !== sub.id && isBound(other,node) && hash(identity(other,node)) === target);
}

export function invalidateSharedUsageSources(db) {
  if (!hasSchema(db)) return;
  const subs = db.listSubscriptions();
  for (const node of db.listNodesWithSecrets()) {
    const groups = new Map();
    for (const sub of subs.filter(s => isBound(s,node))) {
      const key = hash(identity(sub,node)); groups.set(key, (groups.get(key) || 0) + 1);
    }
    for (const [key,count] of groups) if (count > 1) db.db.prepare("UPDATE subscription_usage_sources SET needs_baseline=1,issue='shared_identity' WHERE node_id=? AND credential_hash=?").run(node.id,key);
  }
}

export function resetUsagePeriod(db, subscriptionId, patch = {uploadBytes:0,downloadBytes:0,status:'active'}) {
  initializeUsageAccounting(db);
  db.db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.updateSubscription(subscriptionId,patch);
    if (!result) fail(404,'Subscription not found');
    db.db.prepare('INSERT INTO subscription_usage_periods VALUES(?,?,?) ON CONFLICT(subscription_id) DO UPDATE SET period_id=excluded.period_id,started_at=excluded.started_at').run(subscriptionId,crypto.randomUUID(),new Date().toISOString());
    db.db.prepare("UPDATE subscription_usage_sources SET needs_baseline=1,issue='new_period' WHERE subscription_id=?").run(subscriptionId);
    db.db.exec('COMMIT'); return result;
  } catch (error) { db.db.exec('ROLLBACK'); throw error; }
}

export function applyUsageSnapshot(db, input, now = Date.now()) {
  const sub = db.getSubscription(String(input.subscriptionId || ''));
  const node = db.getNodeWithSecret(String(input.nodeId || ''));
  if (!sub || !node || !isBound(sub,node)) fail(404,'Subscription or bound node not found');
  if (!/^[a-f0-9]{64}$/.test(input.credentialHash || '') || hash(identity(sub,node)) !== input.credentialHash) fail(409,'Credential identity changed or does not match the node');
  if (!['3x-ui-user','xray-user'].includes(input.sourceKind)) fail(400,'Unsupported source kind');
  const observed = Date.parse(input.observedAt);
  if (!Number.isFinite(observed) || observed > now + 120000 || observed < now - 300000) fail(400,'Snapshot time must be recent');
  const at = new Date(observed).toISOString();
  const up = input.uploadTotal, down = input.downloadTotal, epoch = String(input.sourceEpoch || '');
  if (input.available !== false && (!Number.isSafeInteger(up) || !Number.isSafeInteger(down) || up < 0 || down < 0 || !/^[a-zA-Z0-9:._-]{1,160}$/.test(epoch))) fail(400,'Expected non-negative cumulative byte counters and a source epoch');
  initializeUsageAccounting(db);
  if (sharesIdentity(db,sub,node)) { invalidateSharedUsageSources(db); fail(409,'Shared static credential cannot be attributed to more than one subscription'); }
  const p = period(db,sub.id,at);
  if (observed < Date.parse(p.started_at)) return {subscriptionId:sub.id,nodeId:node.id,stale:true,addedUpload:0,addedDownload:0};
  const old = db.db.prepare('SELECT * FROM subscription_usage_sources WHERE subscription_id=? AND node_id=?').get(sub.id,node.id);
  // Availability attempts and successful counters share a single time order.
  // An old failed attempt must not hide a later success, nor an old success
  // clear a newer failure. Counters are unchanged until a fresh sample arrives.
  const latestObserved = Math.max(Date.parse(old?.observed_at || '') || -Infinity, Date.parse(old?.attempted_at || '') || -Infinity);
  if (observed < latestObserved) return {subscriptionId:sub.id,nodeId:node.id,stale:true,addedUpload:0,addedDownload:0};
  if (input.available === false && observed === latestObserved) return {subscriptionId:sub.id,nodeId:node.id,duplicate:true,addedUpload:0,addedDownload:0};
  if (input.available === false) {
    const epoch = String(input.sourceEpoch || old?.source_epoch || 'unavailable').slice(0,160);
    db.db.prepare(`INSERT INTO subscription_usage_sources(subscription_id,node_id,credential_hash,source_kind,source_epoch,period_id,attempted_at,issue)
      VALUES(?,?,?,?,?,?,?,'source_unavailable') ON CONFLICT(subscription_id,node_id) DO UPDATE SET attempted_at=excluded.attempted_at,issue='source_unavailable'`)
      .run(sub.id,node.id,input.credentialHash,input.sourceKind,epoch,p.period_id,at);
    return {subscriptionId:sub.id,nodeId:node.id,available:false,addedUpload:0,addedDownload:0};
  }
  if (old?.observed_at && observed < Date.parse(old.observed_at)) return {subscriptionId:sub.id,nodeId:node.id,stale:true,addedUpload:0,addedDownload:0};
  if (old?.observed_at === at) {
    if (old.upload_total !== up || old.download_total !== down || old.source_epoch !== epoch) fail(409,'Conflicting snapshot at the same timestamp');
    return {subscriptionId:sub.id,nodeId:node.id,duplicate:true,addedUpload:0,addedDownload:0};
  }
  const changed = !old || old.needs_baseline || old.period_id !== p.period_id || old.credential_hash !== input.credentialHash || old.source_kind !== input.sourceKind || old.source_epoch !== epoch;
  const reset = old && !changed && (up < old.upload_total || down < old.download_total);
  const baseline = changed || reset;
  const deltaUp = baseline ? 0 : up - old.upload_total, deltaDown = baseline ? 0 : down - old.download_total;
  const newUp = sub.uploadBytes + deltaUp, newDown = sub.downloadBytes + deltaDown;
  if (![newUp,newDown,newUp+newDown].every(Number.isSafeInteger)) fail(400,'Traffic counter exceeds safe integer range');
  const exhausted = sub.status === 'active' && db.getSettings().autoCircuitBreak !== false && sub.quotaBytes > 0 && newUp + newDown >= sub.quotaBytes;
  db.db.exec('BEGIN IMMEDIATE');
  try {
    db.db.prepare(`INSERT INTO subscription_usage_sources VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(subscription_id,node_id) DO UPDATE SET
      credential_hash=excluded.credential_hash,source_kind=excluded.source_kind,source_epoch=excluded.source_epoch,period_id=excluded.period_id,
      upload_total=excluded.upload_total,download_total=excluded.download_total,observed_at=excluded.observed_at,baseline_at=excluded.baseline_at,
      attempted_at=excluded.attempted_at,needs_baseline=0,issue=excluded.issue`)
      .run(sub.id,node.id,input.credentialHash,input.sourceKind,epoch,p.period_id,up,down,at,baseline ? at : old.baseline_at,at,0,reset ? 'counter_reset_gap' : changed && old ? 'baseline_changed' : '');
    if (deltaUp || deltaDown) {
      db.updateSubscription(sub.id,{uploadBytes:newUp,downloadBytes:newDown,status:exhausted ? 'exhausted' : sub.status});
      db.recordTrafficDelta(deltaUp,deltaDown);
    }
    if (baseline || exhausted) db.addAudit({actor:'traffic-collector',module:'sub',action:exhausted ? 'circuit_break' : 'usage_baseline',target:sub.id,detail:`${node.name}: ${reset ? 'counter reset; new baseline' : baseline ? 'baseline initialized; historical bytes excluded' : 'quota reached'}`,status:'ok'});
    db.db.exec('COMMIT');
  } catch (error) { db.db.exec('ROLLBACK'); throw error; }
  return {subscriptionId:sub.id,nodeId:node.id,baseline:Boolean(baseline),counterReset:Boolean(reset),addedUpload:deltaUp,addedDownload:deltaDown,uploadBytes:newUp,downloadBytes:newDown,status:exhausted ? 'exhausted' : sub.status};
}

export function getUsageAccounting(db, sub, now = Date.now()) {
  const nodes = db.listNodesWithSecrets().filter(n => n.enabled && isBound(sub,n));
  const exists = hasSchema(db);
  const p = exists ? db.db.prepare('SELECT * FROM subscription_usage_periods WHERE subscription_id=?').get(sub.id) : null;
  const sources = nodes.map(node => {
    const row = exists ? db.db.prepare('SELECT * FROM subscription_usage_sources WHERE subscription_id=? AND node_id=?').get(sub.id,node.id) : null;
    const shared = sharesIdentity(db,sub,node);
    const fresh = row?.observed_at && now - Date.parse(row.observed_at) <= 180000;
    const valid = row && row.period_id === p?.period_id && row.credential_hash === hash(identity(sub,node)) && !row.needs_baseline;
    return {nodeId:node.id,name:node.name,status:shared ? 'shared_identity' : !row ? 'not_configured' : !valid ? 'baseline_pending' : row.issue === 'source_unavailable' ? 'unavailable' : fresh ? 'measured' : 'stale',baselineAt:row?.baseline_at || null,lastSampleAt:row?.observed_at || null,issue:row?.issue || ''};
  });
  const measured = sources.filter(s => s.status === 'measured').length;
  return {mode:measured === nodes.length && nodes.length ? 'complete' : measured ? 'partial' : 'unavailable',scope:'server-credential',periodStartedAt:p?.started_at || null,measuredNodes:measured,totalNodes:nodes.length,sources};
}
