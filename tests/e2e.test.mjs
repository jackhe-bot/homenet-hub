import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { DatabaseSync } from 'node:sqlite';

import { createApp } from '../server/index.mjs';
import { createNodeAdapter } from '../server/adapters/vps-providers.mjs';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

function makeTempDir(prefix = 'homenet-hub-e2e-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function extractCookies(setCookieHeaders = []) {
  const jar = {};
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const header of list) {
    if (!header) continue;
    const firstPart = String(header).split(';')[0];
    const eq = firstPart.indexOf('=');
    if (eq > 0) {
      const k = firstPart.slice(0, eq).trim();
      const v = firstPart.slice(eq + 1).trim();
      jar[k] = v;
    }
  }
  return jar;
}

async function reqJson(baseUrl, pathname, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.cookie ? { Cookie: options.cookie } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    redirect: options.redirect || 'manual',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const rawSetCookie = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  return {
    status: res.status,
    headers: res.headers,
    cookies: extractCookies(rawSetCookie),
    rawSetCookie,
    text,
    json,
  };
}

// =============================================================================
// 1. Auth, First-Run Setup, Session, Password Change, Rate Limit, Admin Token
// =============================================================================
test('Auth lifecycle: setupRequired -> 401 gate -> setup -> duplicate 403 -> password change -> logout -> rate limit', async () => {
  const dataDir = makeTempDir();
  const app = createApp({
    skipDotEnv: true,
    PORT: 0,
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    DEMO_MODE: 'false',
    ADMIN_TOKEN: 'test-static-admin-token-001',
    WEBHOOK_SECRET: 'test-webhook-secret-001',
    ENABLE_SCHEDULER: 'false',
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Health & auth status before setup
    const health = await reqJson(baseUrl, '/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.setupRequired, true);

    const status0 = await reqJson(baseUrl, '/api/auth/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.json.authenticated, false);
    assert.equal(status0.json.setupRequired, true);

    // Unauthenticated access to protected endpoints must return 401
    for (const protectedPath of ['/api/overview', '/api/vps/nodes', '/api/mesh/overview', '/api/openlucky/overview']) {
      const r = await reqJson(baseUrl, protectedPath);
      assert.equal(r.status, 401, `Expected 401 for ${protectedPath}`);
    }

    // Weak password rejected
    const weakSetup = await reqJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: '123' },
    });
    assert.equal(weakSetup.status, 400);

    // Valid initial setup
    const setupRes = await reqJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'StrongPassword#123' },
    });
    assert.equal(setupRes.status, 201);
    assert.equal(setupRes.json.ok, true);
    assert.ok(setupRes.cookies.homenet_session, 'Must issue homenet_session cookie');
    const sessionCookie1 = `homenet_session=${setupRes.cookies.homenet_session}`;

    // Repeat setup must return 403
    const repeatSetup = await reqJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'attacker', password: 'AnotherPassword#123' },
    });
    assert.equal(repeatSetup.status, 403);

    // Second login creates second session
    const login2 = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'StrongPassword#123' },
    });
    assert.equal(login2.status, 200);
    const sessionCookie2 = `homenet_session=${login2.cookies.homenet_session}`;

    // Change password via session 1 -> revokes session 2
    const pwRes = await reqJson(baseUrl, '/api/auth/password', {
      method: 'PUT',
      cookie: sessionCookie1,
      body: {
        currentPassword: 'StrongPassword#123',
        newPassword: 'UpdatedPassword#456',
      },
    });
    assert.equal(pwRes.status, 200);

    // Session 2 must now be revoked (401)
    const revokedCheck = await reqJson(baseUrl, '/api/overview', { cookie: sessionCookie2 });
    assert.equal(revokedCheck.status, 401);

    // Session 1 still works
    const activeCheck = await reqJson(baseUrl, '/api/overview', { cookie: sessionCookie1 });
    assert.equal(activeCheck.status, 200);

    // Admin token works
    const tokenCheck = await reqJson(baseUrl, '/api/overview', {
      headers: { 'X-Admin-Token': 'test-static-admin-token-001' },
    });
    assert.equal(tokenCheck.status, 200);

    // Logout revokes session 1
    const logoutRes = await reqJson(baseUrl, '/api/auth/logout', {
      method: 'POST',
      cookie: sessionCookie1,
    });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await reqJson(baseUrl, '/api/overview', { cookie: sessionCookie1 });
    assert.equal(afterLogout.status, 401);

    // Login with new password succeeds
    const loginNew = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'UpdatedPassword#456' },
    });
    assert.equal(loginNew.status, 200);

    // Rate limiting: 10 failed attempts -> 11th returns 429
    for (let i = 0; i < 10; i++) {
      const fail = await reqJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'wrong-password' },
      });
      assert.equal(fail.status, 401);
    }
    const blocked = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'UpdatedPassword#456' },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 2. VPS Nodes, Secret Masking, Parse-Import, Real TCP Probe, Subscriptions & Webhook
// =============================================================================
test('VPS & Subscriptions: CRUD, masking, parse-import, TCP probe, Clash YAML, circuit-break, webhook, sanitized share', async () => {
  const dataDir = makeTempDir();
  // Start a local ephemeral TCP echo listener to validate real TCP probe
  const tcpTarget = net.createServer((sock) => sock.end());
  await new Promise((resolve) => tcpTarget.listen(0, '127.0.0.1', resolve));
  const tcpPort = tcpTarget.address().port;

  const app = createApp({
    skipDotEnv: true,
    PORT: 0,
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    DEMO_MODE: 'false',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'BootstrapPassword#1',
    WEBHOOK_SECRET: 'wh-secret-xyz',
    ENABLE_SCHEDULER: 'false',
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'BootstrapPassword#1' },
    });
    assert.equal(login.status, 200);
    const cookie = `homenet_session=${login.cookies.homenet_session}`;

    // Parse-import: VLESS Reality URI
    const vlessUri =
      'vless://11111111-2222-4333-8444-555555555555@us.example.com:20443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.example.com&fp=chrome&pbk=DemoPubKeyAbc123456&sid=a1b2c3d4&type=tcp#US-Reality';
    const parsedVless = await reqJson(baseUrl, '/api/vps/parse-import', {
      method: 'POST',
      cookie,
      body: { raw: vlessUri },
    });
    assert.equal(parsedVless.status, 200);
    assert.equal(parsedVless.json.parsed.protocol, 'vless');
    assert.equal(parsedVless.json.parsed.domain, 'us.example.com');
    assert.equal(parsedVless.json.parsed.port, 20443);
    assert.equal(parsedVless.json.parsed.realityPublicKey, 'DemoPubKeyAbc123456');
    assert.equal(parsedVless.json.parsed.realityShortId, 'a1b2c3d4');
    assert.equal(parsedVless.json.parsed.flow, 'xtls-rprx-vision');

    // Parse-import: Clash Proxy YAML snippet
    const yamlSnippet = `
  - name: "HK-YAML"
    type: vless
    server: "hk.example.com"
    port: 443
    uuid: "22222222-3333-4444-8555-666666666666"
    network: tcp
    tls: true
    servername: "cdn.example.com"
    client-fingerprint: "firefox"
    reality-opts:
      public-key: "DemoYamlPubKey999"
      short-id: "ff00ee11"
`;
    const parsedYaml = await reqJson(baseUrl, '/api/vps/parse-import', {
      method: 'POST',
      cookie,
      body: { raw: yamlSnippet },
    });
    assert.equal(parsedYaml.status, 200);
    assert.equal(parsedYaml.json.parsed.name, 'HK-YAML');
    assert.equal(parsedYaml.json.parsed.domain, 'hk.example.com');
    assert.equal(parsedYaml.json.parsed.realityPublicKey, 'DemoYamlPubKey999');
    assert.equal(parsedYaml.json.parsed.realityShortId, 'ff00ee11');

    // Create VPS Node 1 (node_static credential + adapter secret)
    const secretUuid = 'aaaa1111-bbbb-4ccc-8ddd-eeee22223333';
    const adapterSecret = 'super-secret-panel-password';
    const createNode1 = await reqJson(baseUrl, '/api/vps/nodes', {
      method: 'POST',
      cookie,
      body: {
        name: 'Local-Probe-Node',
        region: 'US',
        provider: 'Example Cloud',
        domain: '127.0.0.1',
        publicIp: '198.51.100.10',
        port: tcpPort,
        protocol: 'vless',
        network: 'tcp',
        tls: true,
        flow: 'xtls-rprx-vision',
        sni: 'us.example.com',
        realityPublicKey: 'TestPubKey001',
        realityShortId: 'abcd1234',
        credentialMode: 'node_static',
        staticCredential: secretUuid,
        adapterType: '3x-ui',
        adapterEndpoint: 'http://10.0.0.10:2053',
        adapterUsername: 'panel-admin',
        adapterSecret,
      },
    });
    assert.equal(createNode1.status, 201);
    const node1 = createNode1.json.node;

    // Verify strict secret masking on read responses
    assert.equal(node1.hasStaticCredential, true);
    assert.equal(node1.staticCredentialMasked, 'aaaa****3333');
    assert.equal(node1.hasAdapterSecret, true);
    assert.equal(node1.staticCredential, undefined);
    assert.equal(node1.adapterSecret, undefined);
    assert.equal(node1.adapterUsername, undefined);
    assert.ok(!JSON.stringify(node1).includes(secretUuid));
    assert.ok(!JSON.stringify(node1).includes(adapterSecret));

    // Create VPS Node 2 (per_subscription mode)
    const createNode2 = await reqJson(baseUrl, '/api/vps/nodes', {
      method: 'POST',
      cookie,
      body: {
        name: 'HK-PerSub',
        region: 'HK',
        domain: 'hk.example.com',
        publicIp: '203.0.113.10',
        port: 8443,
        protocol: 'hysteria2',
        credentialMode: 'per_subscription',
      },
    });
    assert.equal(createNode2.status, 201);
    const node2 = createNode2.json.node;

    // Real TCP probe against local listener
    const probeRes = await reqJson(baseUrl, `/api/vps/nodes/${node1.id}/probe`, {
      method: 'POST',
      cookie,
    });
    assert.equal(probeRes.status, 200);
    assert.equal(probeRes.json.reachable, true);
    assert.ok(probeRes.json.latencyMs >= 1);
    assert.equal(probeRes.json.node.status, 'online');

    // Traffic accounting: add -> reset
    const trAdd = await reqJson(baseUrl, `/api/vps/nodes/${node1.id}/traffic`, {
      method: 'POST',
      cookie,
      body: { mode: 'add', uploadBytes: 1000, downloadBytes: 5000 },
    });
    assert.equal(trAdd.status, 200);
    assert.equal(trAdd.json.node.uploadBytes, 1000);
    assert.equal(trAdd.json.node.downloadBytes, 5000);

    const trReset = await reqJson(baseUrl, `/api/vps/nodes/${node1.id}/traffic`, {
      method: 'POST',
      cookie,
      body: { mode: 'reset' },
    });
    assert.equal(trReset.json.node.uploadBytes, 0);
    assert.equal(trReset.json.node.downloadBytes, 0);

    // Create Subscription bound to both nodes (quota 100 MB)
    const subCreate = await reqJson(baseUrl, '/api/subscriptions', {
      method: 'POST',
      cookie,
      body: {
        name: 'Primary-Test-Sub',
        email: 'primary@example.com',
        quotaBytes: 100 * 1024 * 1024,
        nodeIds: [node1.id, node2.id],
        ruleTemplate: 'standard',
      },
    });
    assert.equal(subCreate.status, 201);
    const sub = subCreate.json.subscription;

    // Public Clash subscription pull: GET /sub/:token
    const pullRes = await reqJson(baseUrl, `/sub/${sub.token}`);
    assert.equal(pullRes.status, 200);
    assert.ok(pullRes.headers.get('content-type').includes('text/yaml'));
    assert.ok(pullRes.headers.get('subscription-userinfo').includes('total=104857600'));
    assert.equal(pullRes.headers.get('profile-update-interval'), '12');
    assert.ok(pullRes.headers.get('content-disposition').includes('attachment;'));
    assert.ok(pullRes.headers.get('profile-web-page-url').includes(`/share/${sub.token}`));
    assert.equal(pullRes.headers.get('x-subscription-status'), 'active');
    // Verify dual credential modes inside generated YAML
    assert.ok(pullRes.text.includes(`uuid: "${secretUuid}"`), 'node_static should use staticCredential');
    assert.ok(pullRes.text.includes(`password: "${sub.uuid}"`), 'per_subscription should use sub.uuid');
    assert.ok(pullRes.text.includes('MATCH,PROXY'));

    // Sanitized public share endpoint: GET /api/share/:token
    const shareRes = await reqJson(baseUrl, `/api/share/${sub.token}`);
    assert.equal(shareRes.status, 200);
    assert.equal(shareRes.json.subscription.name, 'Primary-Test-Sub');
    assert.equal(shareRes.json.subscription.uuid, undefined);
    assert.ok(!shareRes.text.includes(sub.uuid), 'Share endpoint must NOT leak subscription uuid');
    assert.ok(!shareRes.text.includes(secretUuid), 'Share endpoint must NOT leak node staticCredential');

    // Webhook usage: reject bad secret
    const badWh = await reqJson(baseUrl, '/api/webhook/usage', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': 'wrong' },
      body: { subscriptionId: sub.id, downloadMb: 50 },
    });
    assert.equal(badWh.status, 401);

    // Webhook usage: valid incremental report (60 MB)
    const okWh = await reqJson(baseUrl, '/api/webhook/usage', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': 'wh-secret-xyz' },
      body: { subscriptionId: sub.id, uploadMb: 10, downloadMb: 50 },
    });
    assert.equal(okWh.status, 200);
    assert.equal(okWh.json.newlyExhausted, false);

    // Consume additional 50 MB -> exceeds 100 MB quota -> auto circuit-break!
    const consumeRes = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/consume`, {
      method: 'POST',
      cookie,
      body: { downloadMb: 50 },
    });
    assert.equal(consumeRes.status, 200);
    assert.equal(consumeRes.json.newlyExhausted, true);
    assert.equal(consumeRes.json.subscription.status, 'exhausted');

    // Blocked pull returns 403 by default, and 200 placeholder YAML with ?fallback=notice
    const blockedPull = await reqJson(baseUrl, `/sub/${sub.token}`);
    assert.equal(blockedPull.status, 403);
    assert.equal(blockedPull.headers.get('x-subscription-status'), 'exhausted');

    const fallbackPull = await reqJson(baseUrl, `/sub/${sub.token}?fallback=notice`);
    assert.equal(fallbackPull.status, 200);
    assert.ok(fallbackPull.text.includes('Quota Exhausted'));
    assert.ok(fallbackPull.text.includes('MATCH,DIRECT'));

    // Reset restores active status
    const resetSub = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/reset`, {
      method: 'POST',
      cookie,
    });
    assert.equal(resetSub.status, 200);
    assert.equal(resetSub.json.subscription.status, 'active');

    // Rotate token invalidates old token
    const rotated = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/rotate-token`, {
      method: 'POST',
      cookie,
    });
    assert.equal(rotated.status, 200);
    const newToken = rotated.json.subscription.token;
    assert.notEqual(newToken, sub.token);
    assert.equal((await reqJson(baseUrl, `/sub/${sub.token}`)).status, 404);
    assert.equal((await reqJson(baseUrl, `/sub/${newToken}`)).status, 200);

    // Delete Node 2 -> cascade clean from subscription nodeIds
    const delNode2 = await reqJson(baseUrl, `/api/vps/nodes/${node2.id}`, {
      method: 'DELETE',
      cookie,
    });
    assert.equal(delNode2.status, 200);
    const subListAfter = await reqJson(baseUrl, '/api/subscriptions', { cookie });
    const updatedSub = subListAfter.json.subscriptions.find((s) => s.id === sub.id);
    assert.deepEqual(updatedSub.nodeIds, [node1.id]);
  } finally {
    tcpTarget.close();
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 3. Headscale Mesh + OpenLucky (with mandatory pre-write backup) + Overview + Audits
// =============================================================================
test('Demo mode: Headscale whitelist & 6-platform commands, OpenLucky pre-write backup & paired domains, Overview & Audits', async () => {
  const dataDir = makeTempDir();
  const app = createApp({
    skipDotEnv: true,
    PORT: 0,
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    DEMO_MODE: 'true',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'DemoPassword#123',
    ENABLE_SCHEDULER: 'false',
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'DemoPassword#123' },
    });
    assert.equal(login.status, 200);
    const cookie = `homenet_session=${login.cookies.homenet_session}`;

    // --- Headscale ---
    const meshOv1 = await reqJson(baseUrl, '/api/mesh/overview', { cookie });
    assert.equal(meshOv1.status, 200);
    assert.equal(meshOv1.json.mode, 'demo');
    assert.ok(meshOv1.json.nodes.length >= 4);
    for (const k of meshOv1.json.preAuthKeys) {
      assert.equal(k.key, undefined, 'preAuthKeys list must NEVER leak plaintext key');
    }

    // Create PreAuthKey -> returns one-time key + 6 platform commands
    const createKey = await reqJson(baseUrl, '/api/mesh/preauthkeys', {
      method: 'POST',
      cookie,
      body: { user: 'homelab', reusable: true, ephemeral: false, expirationHours: 48, aclTags: ['tag:client'] },
    });
    assert.equal(createKey.status, 201);
    const oneTimeKey = createKey.json.preAuthKey.key;
    assert.ok(oneTimeKey && oneTimeKey.startsWith('hskey-demo-'));
    for (const platform of ['linux', 'macos', 'windows', 'docker', 'subnetRouter', 'exitNode']) {
      assert.ok(createKey.json.commands[platform].includes(oneTimeKey), `Missing key in ${platform} command`);
    }

    // Confirm subsequent list STILL strips the newly created key plaintext
    const meshOv2 = await reqJson(baseUrl, '/api/mesh/overview', { cookie });
    assert.ok(!meshOv2.text.includes(oneTimeKey), 'Newly created preAuthKey must NOT leak in overview');

    // Approve routes & rename node
    const approveRes = await reqJson(baseUrl, '/api/mesh/nodes/103/approve-routes', {
      method: 'POST',
      cookie,
      body: { routes: ['198.51.100.0/24'] },
    });
    assert.equal(approveRes.status, 200);
    assert.deepEqual(approveRes.json.node.approvedRoutes, ['198.51.100.0/24']);
    assert.deepEqual(approveRes.json.node.pendingRoutes, []);

    const renameRes = await reqJson(baseUrl, '/api/mesh/nodes/103/rename', {
      method: 'POST',
      cookie,
      body: { name: 'us-edge-renamed' },
    });
    assert.equal(renameRes.status, 200);
    assert.equal(renameRes.json.node.givenName, 'us-edge-renamed');

    // --- OpenLucky ---
    const backupDir = path.join(dataDir, 'backups', 'openlucky');
    assert.equal(fs.readdirSync(backupDir).length, 0);

    // Dual-listener create must write backup snapshot BEFORE creating 2 rules
    const createDual = await reqJson(baseUrl, '/api/openlucky/web', {
      method: 'POST',
      cookie,
      body: {
        name: 'Git Service',
        domain: 'git.example.com',
        listener: 'both',
        defaultTarget: 'http://10.0.0.30:3000',
        homeTarget: 'http://10.0.0.30:3000',
        certificateId: 'cert_wildcard',
        groupId: 'grp_core',
        sanitizeLanAuthHeader: true,
      },
    });
    assert.equal(createDual.status, 201);
    assert.equal(createDual.json.created.length, 2);
    assert.ok(createDual.json.backupFile, 'Must return pre-write backup filename');
    const backupPath = path.join(backupDir, createDual.json.backupFile);
    assert.ok(fs.existsSync(backupPath), 'Backup file must exist on disk');
    const parsedSnap = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    assert.ok(Array.isArray(parsedSnap.web));

    const extRule = createDual.json.created.find((r) => r.listener === 'default');
    assert.equal(extRule.requestHeaders['X-Lan-Auth-Bypass'], '');

    // Verify pairedDomains aggregation
    const luckyOv = await reqJson(baseUrl, '/api/openlucky/overview', { cookie });
    assert.equal(luckyOv.status, 200);
    const gitPair = luckyOv.json.pairedDomains.find((d) => d.domain === 'git.example.com');
    assert.ok(gitPair);
    assert.ok(gitPair.defaultRule);
    assert.ok(gitPair.homeRule);
    assert.equal(gitPair.allEnabled, true);

    // Update rule (toggle disabled) -> triggers another backup
    const updRule = await reqJson(baseUrl, `/api/openlucky/web/${extRule.id}`, {
      method: 'PUT',
      cookie,
      body: { enabled: false },
    });
    assert.equal(updRule.status, 200);
    assert.equal(updRule.json.rule.enabled, false);
    assert.ok(fs.existsSync(path.join(backupDir, updRule.json.backupFile)));

    // Renew certificate -> triggers backup & updates daysLeft
    const renewRes = await reqJson(baseUrl, '/api/openlucky/certificates/cert_edge/renew', {
      method: 'POST',
      cookie,
    });
    assert.equal(renewRes.status, 200);
    assert.ok(renewRes.json.result.certificate.daysLeft >= 89);

    // Delete rule -> triggers backup
    const delRule = await reqJson(baseUrl, `/api/openlucky/web/${extRule.id}`, {
      method: 'DELETE',
      cookie,
    });
    assert.equal(delRule.status, 200);

    const backupsList = await reqJson(baseUrl, '/api/openlucky/backups', { cookie });
    assert.equal(backupsList.status, 200);
    assert.ok(backupsList.json.backups.length >= 4);

    // --- Overview, Settings, Audit Logs, Export, Path Traversal ---
    const demoSubs = await reqJson(baseUrl, '/api/subscriptions', { cookie });
    assert.equal(demoSubs.status, 200);
    const mainDemoSub = demoSubs.json.subscriptions.find((s) => s.id === 'sub_main_demo');
    const mobileDemoSub = demoSubs.json.subscriptions.find((s) => s.id === 'sub_mobile_demo');
    assert.equal(mainDemoSub.maxDevices, 3);
    assert.equal(mainDemoSub.activeDeviceCount, 2);
    assert.equal(mobileDemoSub.maxDevices, 2);
    assert.equal(mobileDemoSub.activeDeviceCount, 1);

    const ov = await reqJson(baseUrl, '/api/overview', { cookie });
    assert.equal(ov.status, 200);
    assert.equal(ov.json.summary.vpsTotal, 3);
    assert.equal(ov.json.summary.subTotal, 2);
    assert.equal(ov.json.trafficSeries.h24.length, 24);
    assert.equal(ov.json.trafficSeries.d7.length, 7);
    assert.ok(Array.isArray(ov.json.recentAudits) && ov.json.recentAudits.length > 0);

    const patchSettings = await reqJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      cookie,
      body: { profileUpdateInterval: 6, customDirectDomains: ['intranet.example.com'] },
    });
    assert.equal(patchSettings.status, 200);
    assert.equal(patchSettings.json.settings.profileUpdateInterval, 6);

    const exported = await reqJson(baseUrl, '/api/export-config', { cookie });
    assert.equal(exported.status, 200);
    assert.equal(exported.json.sanitized, true);

    const audits = await reqJson(baseUrl, '/api/audit-logs?limit=20&module=openlucky', { cookie });
    assert.equal(audits.status, 200);
    assert.ok(audits.json.logs.length >= 4);

    // Static path traversal must be blocked
    const traversal = await reqJson(baseUrl, '/..%2fpackage.json');
    assert.equal(traversal.status, 403);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 4. OIDC PKCE (S256) End-to-End Flow with Local Mock OIDC Provider
// =============================================================================
test('OIDC PKCE S256 login + callback + allowlist enforcement', async () => {
  const dataDir = makeTempDir();
  let lastAuthChallenge = '';
  let lastNonce = '';
  let oidcBaseUrl = '';

  const mockOidc = http.createServer(async (req, res) => {
    const u = new URL(req.url, oidcBaseUrl);
    if (u.pathname === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: oidcBaseUrl,
          authorization_endpoint: `${oidcBaseUrl}/authorize`,
          token_endpoint: `${oidcBaseUrl}/token`,
          userinfo_endpoint: `${oidcBaseUrl}/userinfo`,
        })
      );
      return;
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const verifier = form.get('code_verifier') || '';
      const computedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      if (computedChallenge !== lastAuthChallenge) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }
      const idPayload = Buffer.from(
        JSON.stringify({ sub: 'user-oidc-1', nonce: lastNonce, preferred_username: 'admin' })
      ).toString('base64url');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: 'mock-access-token',
          id_token: `eyJhbGciOiJub25lIn0.${idPayload}.sig`,
        })
      );
      return;
    }
    if (u.pathname === '/userinfo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ sub: 'user-oidc-1', preferred_username: 'admin', email: 'admin@example.com' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockOidc.listen(0, '127.0.0.1', resolve));
  oidcBaseUrl = `http://127.0.0.1:${mockOidc.address().port}`;

  const app = createApp({
    skipDotEnv: true,
    PORT: 0,
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    DEMO_MODE: 'false',
    OIDC_ISSUER: oidcBaseUrl,
    OIDC_CLIENT_ID: 'homenet-test-client',
    OIDC_CLIENT_SECRET: 'homenet-test-secret',
    OIDC_PROVIDER_NAME: 'MockSSO',
    OIDC_ALLOWED_USERS: 'admin@example.com',
    ENABLE_SCHEDULER: 'false',
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginInit = await reqJson(baseUrl, '/auth/oidc/login');
    assert.equal(loginInit.status, 302);
    const loc = new URL(loginInit.headers.get('location'));
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    lastAuthChallenge = loc.searchParams.get('code_challenge');
    lastNonce = loc.searchParams.get('nonce');
    const state = loc.searchParams.get('state');
    const txCookie = `homenet_oidc_tx=${loginInit.cookies.homenet_oidc_tx}`;

    const cb = await reqJson(
      baseUrl,
      `/auth/oidc/callback?code=mock-code-123&state=${encodeURIComponent(state)}`,
      { cookie: txCookie }
    );
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), '/');
    assert.ok(cb.cookies.homenet_session, 'OIDC callback must issue homenet_session');

    const st = await reqJson(baseUrl, '/api/auth/status', {
      cookie: `homenet_session=${cb.cookies.homenet_session}`,
    });
    assert.equal(st.status, 200);
    assert.equal(st.json.authenticated, true);
    assert.equal(st.json.user.authMethod, 'oidc');
    assert.equal(st.json.user.username, 'admin');
  } finally {
    mockOidc.close();
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 5. Subscription Concurrent Device Limit, Tracking, Kick, Clear, 3x-ui Sync & DB Migration
// =============================================================================
test('Device limit & tracking: maxDevices enforcement, fallback notice, kick, clear, 3x-ui sync, webhook, settings & DB migration', async () => {
  const dataDir = makeTempDir();
  const dbPath = path.join(dataDir, 'homenet-hub.sqlite');

  // 5a. Pre-create legacy subscriptions table WITHOUT max_devices to verify zero-data-loss migration
  {
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE subscriptions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL UNIQUE,
        uuid TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        quota_bytes INTEGER NOT NULL DEFAULT 536870912000,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        expire_at TEXT,
        node_ids_json TEXT NOT NULL DEFAULT '[]',
        rule_template TEXT NOT NULL DEFAULT 'standard',
        pull_count INTEGER NOT NULL DEFAULT 0,
        last_pull_at TEXT,
        revoked_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO subscriptions (
        id, name, email, token, uuid, status, quota_bytes, created_at, updated_at
      ) VALUES (
        'sub_legacy_keep', 'Legacy-Sub', 'legacy@example.com', 'legacy_tok_001',
        '00000000-0000-4000-8000-000000000099', 'active', 1073741824,
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
      );
    `);
    legacyDb.close();
  }

  // Start mock 3x-ui server to verify syncDeviceLimit(subscription)
  const syncedUpdates = [];
  let mock3xuiClientUuid = '';
  const mock3xui = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && u.pathname === '/login') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': '3x-ui=mock-cookie-abc; Path=/',
      });
      res.end(JSON.stringify({ success: true }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/panel/api/inbounds/get/7') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          obj: {
            id: 7,
            settings: JSON.stringify({
              clients: [
                {
                  id: mock3xuiClientUuid,
                  email: 'devlimit@example.com',
                  enable: true,
                  limitIp: 0,
                },
              ],
            }),
          },
        })
      );
      return;
    }
    if (req.method === 'POST' && u.pathname.startsWith('/panel/api/inbounds/updateClient/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const parsedSettings = JSON.parse(payload.settings);
      syncedUpdates.push({
        pathname: u.pathname,
        inboundId: payload.id,
        client: parsedSettings.clients[0],
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mock3xui.listen(0, '127.0.0.1', resolve));
  const mock3xuiUrl = `http://127.0.0.1:${mock3xui.address().port}`;

  const app = createApp({
    skipDotEnv: true,
    PORT: 0,
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    DEMO_MODE: 'false',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'DeviceLimit#123',
    WEBHOOK_SECRET: 'wh-dev-secret',
    ENABLE_SCHEDULER: 'false',
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'DeviceLimit#123' },
    });
    assert.equal(login.status, 200);
    const cookie = `homenet_session=${login.cookies.homenet_session}`;

    // Verify legacy row survived migration with default maxDevices = 0 and activeDeviceCount = 0
    const subListInit = await reqJson(baseUrl, '/api/subscriptions', { cookie });
    assert.equal(subListInit.status, 200);
    const legacyRow = subListInit.json.subscriptions.find((s) => s.id === 'sub_legacy_keep');
    assert.ok(legacyRow, 'Legacy subscription must be preserved after schema migration');
    assert.equal(legacyRow.maxDevices, 0);
    assert.equal(legacyRow.activeDeviceCount, 0);

    // Non-3x-ui adapters return control-plane-only for syncDeviceLimit
    const manualSync = await createNodeAdapter({ adapterType: 'manual' }).syncDeviceLimit(legacyRow);
    assert.deepEqual(manualSync, { ok: true, mode: 'control-plane-only' });
    const xraySync = await createNodeAdapter({ adapterType: 'xray-stats' }).syncDeviceLimit(legacyRow);
    assert.deepEqual(xraySync, { ok: true, mode: 'control-plane-only' });
    const whSync = await createNodeAdapter({ adapterType: 'webhook' }).syncDeviceLimit(legacyRow);
    assert.deepEqual(whSync, { ok: true, mode: 'control-plane-only' });

    // Create a 3x-ui node pointing to mock server
    const nodeRes = await reqJson(baseUrl, '/api/vps/nodes', {
      method: 'POST',
      cookie,
      body: {
        name: 'Mock-3xUI-Node',
        region: 'HK',
        domain: 'hk.example.com',
        publicIp: '203.0.113.20',
        port: 443,
        protocol: 'vless',
        credentialMode: 'per_subscription',
        adapterType: '3x-ui',
        adapterEndpoint: mock3xuiUrl,
        adapterInboundId: 7,
        adapterUsername: 'admin',
        adapterSecret: 'mock-pass',
      },
    });
    assert.equal(nodeRes.status, 201);
    const node = nodeRes.json.node;

    // Create subscription with maxDevices: 2
    const subRes = await reqJson(baseUrl, '/api/subscriptions', {
      method: 'POST',
      cookie,
      body: {
        name: 'Device-Limited-Sub',
        email: 'devlimit@example.com',
        quotaBytes: 200 * 1024 * 1024,
        nodeIds: [node.id],
        maxDevices: 2,
      },
    });
    assert.equal(subRes.status, 201);
    const sub = subRes.json.subscription;
    mock3xuiClientUuid = sub.uuid;
    assert.equal(sub.maxDevices, 2);
    assert.equal(sub.activeDeviceCount, 0);

    // 1. Device A pulls -> 200 (active 1/2)
    const pullA1 = await reqJson(baseUrl, `/sub/${sub.token}`, {
      headers: {
        'X-HWID': 'hwid-device-A',
        'User-Agent': 'clash-verge/v2.0.1',
      },
    });
    assert.equal(pullA1.status, 200);
    assert.equal(pullA1.headers.get('x-device-limit'), '2');
    assert.equal(pullA1.headers.get('x-active-devices'), '1');
    assert.equal(pullA1.headers.get('x-subscription-status'), 'active');

    // 2. Device B pulls -> 200 (active 2/2)
    const pullB1 = await reqJson(baseUrl, `/sub/${sub.token}`, {
      headers: {
        'X-Device-Id': 'devid-device-B',
        'User-Agent': 'Shadowrocket/2260 CFNetwork/1498',
      },
    });
    assert.equal(pullB1.status, 200);
    assert.equal(pullB1.headers.get('x-device-limit'), '2');
    assert.equal(pullB1.headers.get('x-active-devices'), '2');

    // 3. Device A pulls repeatedly -> 200 (still active 2/2)
    const pullA2 = await reqJson(baseUrl, `/sub/${sub.token}`, {
      headers: {
        'X-HWID': 'hwid-device-A',
        'User-Agent': 'clash-verge/v2.0.1',
      },
    });
    assert.equal(pullA2.status, 200);
    assert.equal(pullA2.headers.get('x-active-devices'), '2');

    // 4. Device C pulls -> 403 device_limit_exceeded
    const pullCBlocked = await reqJson(baseUrl, `/sub/${sub.token}?device=query-device-C`, {
      headers: { 'User-Agent': 'FlClash/v0.8.2' },
    });
    assert.equal(pullCBlocked.status, 403);
    assert.equal(pullCBlocked.json.error, 'device_limit_exceeded');
    assert.equal(pullCBlocked.json.activeDevices, 2);
    assert.equal(pullCBlocked.json.maxDevices, 2);
    assert.equal(pullCBlocked.headers.get('x-subscription-status'), 'device_limit');
    assert.equal(pullCBlocked.headers.get('x-device-limit'), '2');
    assert.equal(pullCBlocked.headers.get('x-active-devices'), '2');
    assert.ok(pullCBlocked.headers.get('subscription-userinfo'));

    // 5. Device C pulls with ?fallback=notice -> 200 Chinese notice YAML
    const pullCFallback = await reqJson(
      baseUrl,
      `/sub/${sub.token}?device=query-device-C&fallback=notice`,
      { headers: { 'User-Agent': 'FlClash/v0.8.2' } }
    );
    assert.equal(pullCFallback.status, 200);
    assert.equal(pullCFallback.headers.get('x-subscription-status'), 'device_limit');
    assert.ok(pullCFallback.text.includes('已达同时设备上限 (2/2)'));
    assert.ok(pullCFallback.text.includes('MATCH,DIRECT'));

    // Verify public share endpoint exposes maxDevices & activeDeviceCount, NOT IPs or UAs
    const shareRes = await reqJson(baseUrl, `/api/share/${sub.token}`);
    assert.equal(shareRes.status, 200);
    assert.equal(shareRes.json.subscription.maxDevices, 2);
    assert.equal(shareRes.json.subscription.activeDeviceCount, 2);
    assert.ok(!shareRes.text.includes('clash-verge'), 'Public share must not leak device UA');
    assert.ok(!shareRes.text.includes('hwid-device-A'), 'Public share must not leak device fingerprint');

    // Verify admin device list has only Device A & B (Device C was NOT inserted)
    const devList1 = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/devices`, { cookie });
    assert.equal(devList1.status, 200);
    assert.equal(devList1.json.activeCount, 2);
    assert.equal(devList1.json.maxDevices, 2);
    assert.equal(devList1.json.deviceWindowHours, 24);
    assert.equal(devList1.json.devices.length, 2);
    const devA = devList1.json.devices.find((d) => d.deviceFingerprint === 'hwid-device-A');
    const devB = devList1.json.devices.find((d) => d.deviceFingerprint === 'devid-device-B');
    assert.ok(devA && devA.active && devA.pullCount === 2 && devA.clientApp === 'Clash Verge');
    assert.ok(devB && devB.active && devB.clientApp === 'Shadowrocket');

    // 6. Kick Device B -> activeCount drops to 1 -> Device C pull now succeeds (200)!
    const kickB = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/devices/${devB.id}`, {
      method: 'DELETE',
      cookie,
    });
    assert.equal(kickB.status, 200);
    assert.equal(kickB.json.ok, true);
    assert.equal(kickB.json.activeCount, 1);

    const pullCSuccess = await reqJson(baseUrl, `/sub/${sub.token}?device=query-device-C`, {
      headers: { 'User-Agent': 'FlClash/v0.8.2' },
    });
    assert.equal(pullCSuccess.status, 200);
    assert.equal(pullCSuccess.headers.get('x-active-devices'), '2');

    // 7. PATCH maxDevices -> 5 (triggers 3x-ui syncDeviceLimit) -> new UA+IP device D succeeds
    const patchTo5 = await reqJson(baseUrl, `/api/subscriptions/${sub.id}`, {
      method: 'PATCH',
      cookie,
      body: { maxDevices: 5 },
    });
    assert.equal(patchTo5.status, 200);
    assert.equal(patchTo5.json.subscription.maxDevices, 5);
    assert.equal(syncedUpdates.length, 1);
    assert.equal(syncedUpdates[0].client.limitIp, 5);
    assert.ok(syncedUpdates[0].pathname.includes(sub.uuid));

    const pullD = await reqJson(baseUrl, `/sub/${sub.token}`, {
      headers: { 'User-Agent': 'Surge/5.0' },
    });
    assert.equal(pullD.status, 200);
    assert.equal(pullD.headers.get('x-device-limit'), '5');
    assert.equal(pullD.headers.get('x-active-devices'), '3');

    // 8. PATCH maxDevices -> 0 (unlimited)
    const patchTo0 = await reqJson(baseUrl, `/api/subscriptions/${sub.id}`, {
      method: 'PATCH',
      cookie,
      body: { maxDevices: 0 },
    });
    assert.equal(patchTo0.status, 200);
    assert.equal(patchTo0.json.subscription.maxDevices, 0);
    assert.equal(syncedUpdates.length, 2);
    assert.equal(syncedUpdates[1].client.limitIp, 0);

    const pullUnlimited = await reqJson(baseUrl, `/sub/${sub.token}`, {
      headers: { 'User-Agent': 'Stash/2.6' },
    });
    assert.equal(pullUnlimited.status, 200);
    assert.equal(pullUnlimited.headers.get('x-device-limit'), 'unlimited');
    assert.equal(pullUnlimited.headers.get('x-active-devices'), '4');

    // 9. Webhook usage reports optional deviceId/ip/clientApp
    const whDev = await reqJson(baseUrl, '/api/webhook/usage', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': 'wh-dev-secret' },
      body: {
        subscriptionId: sub.id,
        downloadMb: 5,
        deviceId: 'wh-device-E',
        ip: '198.51.100.77',
        clientApp: 'Mihomo',
      },
    });
    assert.equal(whDev.status, 200);
    assert.equal(whDev.json.subscription.activeDeviceCount, 5);

    // 10. Settings whitelist for deviceWindowHours (0 ~ 720)
    const badSetting = await reqJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      cookie,
      body: { deviceWindowHours: 999 },
    });
    assert.equal(badSetting.status, 400);

    const okSetting = await reqJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      cookie,
      body: { deviceWindowHours: 48 },
    });
    assert.equal(okSetting.status, 200);
    assert.equal(okSetting.json.settings.deviceWindowHours, 48);

    // 11. Clear all devices -> removed = 5, activeCount = 0
    const clearRes = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/devices/clear`, {
      method: 'POST',
      cookie,
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.ok, true);
    assert.equal(clearRes.json.removed, 5);

    const devListAfterClear = await reqJson(baseUrl, `/api/subscriptions/${sub.id}/devices`, {
      cookie,
    });
    assert.equal(devListAfterClear.status, 200);
    assert.equal(devListAfterClear.json.activeCount, 0);
    assert.equal(devListAfterClear.json.devices.length, 0);
    assert.equal(devListAfterClear.json.deviceWindowHours, 48);
  } finally {
    mock3xui.close();
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =============================================================================
// Test Runner
// =============================================================================
let passed = 0;
let failed = 0;

for (const t of tests) {
  const start = Date.now();
  try {
    await t.fn();
    passed += 1;
    console.log(`PASS  ${t.name} (${Date.now() - start}ms)`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}`);
    console.error(err);
  }
}

console.log(`\nTotal: ${tests.length}, Passed: ${passed}, Failed: ${failed}`);
if (failed > 0) {
  process.exit(1);
}
