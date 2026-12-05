import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../server/index.mjs';
import { BUILTIN_DSH_ROLES } from '../server/adapters/dsh.mjs';
import {
  DEFAULT_ROOM_ID,
  PAGE_CONTEXT_ROLE_MAP,
  assembleRoomContext,
  resolveRouting,
  sanitizePageContext,
} from '../server/routes/agent-chat.mjs';

function sendHttp(port, { method = 'GET', path: reqPath = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = { Connection: 'close', ...headers };
    let payload = null;
    if (body !== null && body !== undefined) {
      payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
      if (!reqHeaders['Content-Type'] && typeof body === 'object' && !Buffer.isBuffer(body)) {
        reqHeaders['Content-Type'] = 'application/json';
      }
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { host: '127.0.0.1', port, method, path: reqPath, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-json
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function loginSession(port, username = 'admin', password = 'TestPassword123!') {
  const res = await sendHttp(port, {
    method: 'POST',
    path: '/api/auth/login',
    body: { username, password },
  });
  assert.equal(res.status, 200);
  const cookies = Array.isArray(res.headers['set-cookie'])
    ? res.headers['set-cookie']
    : [res.headers['set-cookie']].filter(Boolean);
  const sess = cookies.find((c) => c.startsWith('homenet_session='));
  assert.ok(sess, 'expected session cookie');
  return sess.split(';')[0];
}

function createTestApp(dir, extraOverrides = {}) {
  return createApp({
    skipDotEnv: true,
    HOST: '127.0.0.1',
    PORT: 0,
    DATA_DIR: dir,
    DEMO_MODE: 'true',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'TestPassword123!',
    ENABLE_SCHEDULER: 'false',
    DSH_API_TOKEN: '',
    ...extraOverrides,
  });
}

async function waitForMessageState(port, authHeaders, roomId, msgId, predicate, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  let lastMsg = null;
  while (Date.now() < deadline) {
    const res = await sendHttp(port, {
      path: `/api/agent-chat/rooms/${roomId}/messages`,
      headers: authHeaders,
    });
    assert.equal(res.status, 200);
    lastMsg = (res.json?.messages || []).find((m) => m.id === msgId) || null;
    if (lastMsg && predicate(lastMsg, res.json)) {
      return { msg: lastMsg, roomPayload: res.json };
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(
    `Timed out waiting for message ${msgId}; lastStatus=${lastMsg?.status}, lastContent=${lastMsg?.content}`
  );
}

test('Unit: sanitizePageContext 清洗 <=64 字符并校验结构，resolveRouting 按页面智能加权默认专家', () => {
  assert.equal(sanitizePageContext(null), null);
  assert.equal(sanitizePageContext(undefined), null);
  assert.throws(() => sanitizePageContext('invalid-string'), /pageContext 必须为对象/);
  assert.throws(() => sanitizePageContext(['pve']), /pageContext 必须为对象/);

  const longView = `PVE-${'x'.repeat(90)}`;
  const longLabel = `虚拟机面板-${'甲'.repeat(80)}`;
  const cleaned = sanitizePageContext({
    view: `  ${longView}\u0007 `,
    label: ` ${longLabel}\n `,
    enabled: true,
  });
  assert.equal(cleaned.view.length, 64);
  assert.equal(cleaned.view, longView.slice(0, 64).toLowerCase());
  assert.equal(cleaned.label.length, 64);
  assert.equal(cleaned.enabled, true);

  const expectedPairs = [
    ['pve', 'operator'],
    ['vps-sub', 'operator'],
    ['mesh', 'operator'],
    ['openlucky', 'guardian'],
    ['logs', 'guardian'],
    ['notes', 'office'],
    ['homepage', 'chief'],
    ['home', 'chief'],
    ['model-gateway', 'chief'],
  ];
  for (const [view, expectedRole] of expectedPairs) {
    assert.equal(PAGE_CONTEXT_ROLE_MAP[view], expectedRole);
    const route = resolveRouting({
      room: { defaultRoleId: 'developer', continuousWindowSec: 180 },
      content: '帮我看一下当前面板整体情况',
      roles: BUILTIN_DSH_ROLES,
      messages: [],
      pageContext: { view, label: view, enabled: true },
      nowMs: 1_700_000_000_000,
    });
    assert.equal(route.primaryRoleId, expectedRole, `view=${view} 应默认匹配 ${expectedRole}`);
    assert.equal(route.reason, 'page_context');
  }

  // disabled pageContext falls back to room default / steward logic
  const disabledRoute = resolveRouting({
    room: { defaultRoleId: 'developer', continuousWindowSec: 180 },
    content: '帮我看一下当前面板整体情况',
    roles: BUILTIN_DSH_ROLES,
    messages: [],
    pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: false },
    nowMs: 1_700_000_000_000,
  });
  assert.equal(disabledRoute.primaryRoleId, 'developer');

  // Explicit @mention always takes precedence over pageContext
  const mentionRoute = resolveRouting({
    room: { defaultRoleId: 'developer', continuousWindowSec: 180 },
    content: '@安全守卫 检查当前反代证书告警',
    roles: BUILTIN_DSH_ROLES,
    messages: [],
    pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
    nowMs: 1_700_000_000_000,
  });
  assert.equal(mentionRoute.primaryRoleId, 'guardian');
  assert.equal(mentionRoute.routeMode, 'mention');

  // Pronoun continuation follow-up preserves lastActiveRoleId instead of hijacking to pageContext
  const t0 = 1_700_000_000_000;
  const pronounRoute = resolveRouting({
    room: {
      defaultRoleId: 'developer',
      lastActiveRoleId: 'guardian',
      lastUserMsgAt: new Date(t0 - 15_000).toISOString(),
      continuousWindowSec: 180,
    },
    content: '那刚才那个告警规则怎么调整？',
    roles: BUILTIN_DSH_ROLES,
    messages: [
      {
        id: 'u1',
        senderType: 'user',
        content: '@安全卫士 检查 WAF 规则',
        createdAt: new Date(t0 - 15_000).toISOString(),
      },
      {
        id: 'a1',
        senderType: 'agent',
        roleId: 'guardian',
        senderName: '安全卫士',
        content: 'WAF 规则正常',
        createdAt: new Date(t0 - 14_000).toISOString(),
      },
    ],
    pageContext: { view: 'notes', label: '随手记', enabled: true },
    nowMs: t0,
  });
  assert.equal(pronounRoute.primaryRoleId, 'guardian');
  assert.equal(pronounRoute.routeMode, 'continuous');

  // assembleRoomContext injects [当前页面实时上下文] layer when enabled
  const ctxPack = assembleRoomContext({
    room: { contextBudgetTokens: 12000 },
    messages: [],
    roles: BUILTIN_DSH_ROLES,
    pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
    pageSnapshotText: 'PVE 节点在线 1/1；实例总数 4',
    nowMs: t0,
  });
  assert.ok(ctxPack.promptContext.includes('[当前页面实时上下文 · 虚拟机 PVE (pve)]'));
  assert.ok(ctxPack.promptContext.includes('PVE 节点在线 1/1；实例总数 4'));
  assert.equal(ctxPack.contextStats.pageContextView, 'pve');
});

test('E2E 1: PVE 页面上下文感知（无 @ 自动路由 operator + 真实 PVE 实例快照 + mcp_read_snapshot trace）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-copilot-pve-'));
  const app = createTestApp(dir);
  const { port } = await app.start();

  try {
    const cookie = await loginSession(port);
    const authHeaders = { Cookie: cookie };

    // Reject malformed pageContext
    const badRes = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: { content: '测试错误参数', pageContext: 'not-an-object' },
    });
    assert.equal(badRes.status, 400);

    // Send PVE inspection prompt without @mention
    const sendRes = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '巡检当前集群虚拟机运行状态',
        pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
      },
    });
    assert.equal(sendRes.status, 201);
    assert.equal(sendRes.json.routing.primaryRoleId, 'operator');
    assert.equal(sendRes.json.routing.reason, 'page_context');
    assert.deepEqual(sendRes.json.userMessage.meta.pageContext, {
      view: 'pve',
      label: '虚拟机 PVE',
      enabled: true,
    });
    assert.equal(sendRes.json.contextStats.pageContextView, 'pve');

    const agentMsgId = sendRes.json.agentMessages[0].id;
    const { msg: completed } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      agentMsgId,
      (m) => m.status === 'completed'
    );

    assert.equal(completed.roleId, 'operator');
    assert.equal(completed.content.includes('实时面板数据快照'), false, '携带 panelCards 时正文应瘦身，不堆砌旧快照文本墙');
    assert.ok(Array.isArray(completed.panelCards) && completed.panelCards.length === 1, '应输出结构化 panelCards');
    const pveCard = completed.panelCards[0];
    assert.equal(pveCard.view, 'pve');
    assert.equal(pveCard.actionView, 'pve');
    assert.ok(Array.isArray(pveCard.kpis) && pveCard.kpis.length >= 2);
    const pveItemNames = (pveCard.items || []).map((it) => it.name);
    assert.ok(pveItemNames.includes('router-gateway'), 'PVE panelCard 应包含真实实例 router-gateway');
    assert.ok(pveItemNames.includes('core-services'), 'PVE panelCard 应包含真实实例 core-services');
    assert.ok(pveItemNames.includes('nas-storage'), 'PVE panelCard 应包含真实实例 nas-storage');
    assert.ok(pveItemNames.includes('media-runner'), 'PVE panelCard 应包含真实 LXC 实例 media-runner');
    assert.ok(
      completed.traces.some((tr) => tr.tool === 'mcp_read_snapshot' && tr.output.includes('router-gateway')),
      'trace 必须记录 mcp_read_snapshot 步骤及真实快照摘要'
    );

    // Verify OpenLucky & Logs pageContext also route to guardian and attach structured panelCards + trace
    const olSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '检查当前页面证书与防护情况',
        pageContext: { view: 'openlucky', label: '反代与证书', enabled: true },
      },
    });
    assert.equal(olSend.status, 201);
    assert.equal(olSend.json.routing.primaryRoleId, 'guardian');
    const { msg: olCompleted } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      olSend.json.agentMessages[0].id,
      (m) => m.status === 'completed'
    );
    assert.ok(Array.isArray(olCompleted.panelCards) && olCompleted.panelCards[0]?.view === 'openlucky');
    assert.ok(olCompleted.panelCards[0].kpis.some((k) => k.label.includes('配对站点')));
    assert.ok(olCompleted.panelCards[0].kpis.some((k) => k.label.includes('WAF')));
    assert.ok(
      olCompleted.traces.some(
        (tr) => tr.tool === 'mcp_read_snapshot' && tr.output.includes('OpenLucky 配对站点') && tr.output.includes('WAF 保护站点')
      )
    );

    // Verify mesh / logs / homepage / model-gateway pageContext snapshots produce structured panelCards
    for (const [view, label, expectedRole, keyword] of [
      ['mesh', '组网 Mesh', 'operator', 'Headscale Mesh 节点在线'],
      ['logs', '异常与日志', 'guardian', '近 24h 安全与异常事件'],
      ['homepage', 'Homepage 管理', 'chief', '门户站点'],
      ['model-gateway', '模型网关与额度', 'chief', '模型网关目录可用'],
    ]) {
      const subSend = await sendHttp(port, {
        method: 'POST',
        path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
        headers: authHeaders,
        body: {
          content: '总结当前页面的关键指标',
          pageContext: { view, label, enabled: true },
          forceNewSubagent: true,
        },
      });
      assert.equal(subSend.status, 201);
      assert.equal(subSend.json.routing.primaryRoleId, expectedRole);
      const { msg: subDone } = await waitForMessageState(
        port,
        authHeaders,
        DEFAULT_ROOM_ID,
        subSend.json.agentMessages[0].id,
        (m) => m.status === 'completed'
      );
      assert.ok(Array.isArray(subDone.panelCards) && subDone.panelCards.length >= 1, `view=${view} 应携带结构化 panelCards`);
      assert.equal(subDone.panelCards[0].view, view);
      assert.ok(subDone.panelCards[0].kpis.length >= 2);
      assert.ok(
        subDone.traces.some((tr) => tr.tool === 'mcp_read_snapshot' && tr.output.includes(keyword)),
        `view=${view} trace 应包含真实摘要关键词 ${keyword}`
      );
    }

    // Casual greeting "你好" MUST NOT trigger homepage snapshot, panelCards or mcp_read_snapshot
    const hiSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '你好',
        pageContext: { view: 'home', label: '首页概览', enabled: true },
        forceNewSubagent: true,
      },
    });
    assert.equal(hiSend.status, 201);
    const { msg: hiDone } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      hiSend.json.agentMessages[0].id,
      (m) => m.status === 'completed'
    );
    assert.equal(hiDone.traces.length, 0, '闲聊不应伪造任何工具调用');
    assert.equal(hiDone.panelCards.length, 0, '闲聊不应强塞首页面板卡片');
    assert.equal(hiDone.content.includes('实时面板数据快照'), false);
    assert.equal(hiDone.content.includes('已处理请求'), false);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E2E 2: 常规安全写操作直通 + meta.mutatedViews 实时联动信号（随手记写入 / OpenLucky 备份 / 节点探测）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-copilot-write-'));
  const app = createTestApp(dir);
  const { port } = await app.start();

  try {
    const cookie = await loginSession(port);
    const authHeaders = { Cookie: cookie };

    const beforeNotes = app.db.listPersonalNotes({ status: 'all', limit: 20 });
    const beforeCount = beforeNotes.total;

    // 1) Create personal note under notes pageContext
    const noteSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '帮我记一条随手记：周五检查 NAS 快照',
        pageContext: { view: 'notes', label: '随手记', enabled: true },
      },
    });
    assert.equal(noteSend.status, 201);
    assert.equal(noteSend.json.routing.primaryRoleId, 'office');

    const { msg: noteDone } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      noteSend.json.agentMessages[0].id,
      (m) => m.status === 'completed'
    );

    assert.ok(Array.isArray(noteDone.meta?.mutatedViews), 'meta.mutatedViews 应为数组');
    assert.ok(noteDone.meta.mutatedViews.includes('notes'), 'meta.mutatedViews 应包含 notes');
    assert.ok(noteDone.mutatedViews.includes('notes'), '顶层 mutatedViews 应同步暴露 notes');

    const afterNotes = app.db.listPersonalNotes({ status: 'all', limit: 20 });
    assert.equal(afterNotes.total, beforeCount + 1, 'personal_notes 表应真实新增 1 条记录');
    assert.ok(
      afterNotes.notes.some(
        (n) => n.title.includes('周五检查 NAS 快照') || n.body.includes('周五检查 NAS 快照')
      ),
      '新增随手记内容应与用户指令一致'
    );

    // 2) Manual OpenLucky backup safe write -> mutatedViews: ['openlucky']
    const backupsBefore = app.openlucky.listBackups().length;
    const backupSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '手动备份一次 OpenLucky 配置',
        pageContext: { view: 'openlucky', label: '反代与证书', enabled: true },
      },
    });
    assert.equal(backupSend.status, 201);
    const { msg: backupDone } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      backupSend.json.agentMessages[0].id,
      (m) => m.status === 'completed'
    );
    assert.ok(backupDone.meta.mutatedViews.includes('openlucky'));
    assert.equal(app.openlucky.listBackups().length, backupsBefore + 1);

    // 3) Probe all VPS nodes -> mutatedViews: ['vps-sub', 'home']
    const probeSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '触发全部 VPS 节点连通性探测',
        pageContext: { view: 'vps-sub', label: '订阅与规则', enabled: true },
      },
    });
    assert.equal(probeSend.status, 201);
    const { msg: probeDone } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      probeSend.json.agentMessages[0].id,
      (m) => m.status === 'completed'
    );
    assert.ok(probeDone.meta.mutatedViews.includes('vps-sub'));
    assert.ok(probeDone.meta.mutatedViews.includes('home'));
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('E2E 3: 高危操作触发 waiting_approval 审批卡 -> /approve 批准真实执行并返回 mutatedViews，拒绝或保护锁绝不越权执行', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-copilot-approve-'));
  const app = createTestApp(dir);
  const { port } = await app.start();

  try {
    const cookie = await loginSession(port);
    const authHeaders = { Cookie: cookie };

    // Case A: Non-protected VM 103 (nas-storage) shutdown -> waiting_approval -> approve -> stopped + mutatedViews
    const beforeOv = await app.pve.getOverview();
    const vm103Before = beforeOv.vms.find((g) => g.vmid === 103);
    assert.equal(vm103Before?.status, 'running');
    assert.equal(vm103Before?.protected, false);

    const riskSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '把 PVE 虚拟机 103 关机',
        pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
      },
    });
    assert.equal(riskSend.status, 201);
    const riskMsgId = riskSend.json.agentMessages[0].id;

    const { msg: waitingMsg, roomPayload } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      riskMsgId,
      (m) => m.status === 'waiting_approval'
    );
    assert.equal(waitingMsg.status, 'waiting_approval');
    assert.equal(roomPayload.room.pendingApprovalCount, 1);
    assert.equal(waitingMsg.meta?.approval?.state, 'pending');
    assert.equal(waitingMsg.meta?.approval?.pendingAction?.kind, 'pve_power');
    assert.equal(waitingMsg.meta?.approval?.pendingAction?.vmid, 103);
    assert.equal(waitingMsg.meta?.approval?.pendingAction?.powerAction, 'shutdown');

    // Before approval, VM 103 must STILL be running
    const midOv = await app.pve.getOverview();
    assert.equal(midOv.vms.find((g) => g.vmid === 103)?.status, 'running');

    // Approve execution
    const approveRes = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/messages/${riskMsgId}/approve`,
      headers: authHeaders,
      body: { decision: 'approve', scope: 'once', note: '允许关机维护' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.ok, true);
    assert.ok(Array.isArray(approveRes.json.mutatedViews));
    assert.ok(approveRes.json.mutatedViews.includes('pve'));
    assert.equal(approveRes.json.message.status, 'completed');
    assert.ok(approveRes.json.message.meta.mutatedViews.includes('pve'));

    // Verify VM 103 actually transitioned to stopped
    const afterApproveOv = await app.pve.getOverview();
    assert.equal(afterApproveOv.vms.find((g) => g.vmid === 103)?.status, 'stopped');

    // Case B: High-risk request + decision='deny' -> never executes write & mutatedViews is []
    const denySend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '把 PVE 虚拟机 100 关机',
        pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
      },
    });
    assert.equal(denySend.status, 201);
    const denyMsgId = denySend.json.agentMessages[0].id;

    await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      denyMsgId,
      (m) => m.status === 'waiting_approval'
    );

    const denyRes = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/messages/${denyMsgId}/approve`,
      headers: authHeaders,
      body: { decision: 'deny', scope: 'once', note: '主路由严禁停机' },
    });
    assert.equal(denyRes.status, 200);
    assert.equal(denyRes.json.ok, true);
    assert.deepEqual(denyRes.json.mutatedViews, []);
    assert.equal(denyRes.json.message.status, 'denied');
    assert.deepEqual(denyRes.json.message.meta.mutatedViews, []);

    const afterDenyOv = await app.pve.getOverview();
    assert.equal(afterDenyOv.vms.find((g) => g.vmid === 100)?.status, 'running');

    // Case C: Protected VM 101 (core-services) strictly respects protectedVmids lock even if approved
    const lockedSend = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${DEFAULT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '把 PVE 虚拟机 101 关机',
        pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
      },
    });
    assert.equal(lockedSend.status, 201);
    const lockedMsgId = lockedSend.json.agentMessages[0].id;

    const { msg: lockedWaiting } = await waitForMessageState(
      port,
      authHeaders,
      DEFAULT_ROOM_ID,
      lockedMsgId,
      (m) => m.status === 'waiting_approval'
    );
    assert.equal(lockedWaiting.meta?.approval?.pendingAction?.protected, true);
    assert.ok(lockedWaiting.content.includes('protectedVmids'));

    const lockedApproveRes = await sendHttp(port, {
      method: 'POST',
      path: `/api/agent-chat/messages/${lockedMsgId}/approve`,
      headers: authHeaders,
      body: { decision: 'approve', scope: 'once' },
    });
    assert.equal(lockedApproveRes.status, 200);
    assert.equal(lockedApproveRes.json.errorCode, 'protected_vm_locked');
    assert.deepEqual(lockedApproveRes.json.mutatedViews, []);
    assert.equal(lockedApproveRes.json.message.status, 'failed');

    const afterLockedOv = await app.pve.getOverview();
    assert.equal(afterLockedOv.vms.find((g) => g.vmid === 101)?.status, 'running');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
