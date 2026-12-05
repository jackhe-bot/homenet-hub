import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../server/index.mjs';
import { BUILTIN_DSH_ROLES } from '../server/adapters/dsh.mjs';
import {
  GEN_UI_SYSTEM_PROMPT,
  MAX_UI_BLOCKS,
  extractGenUiFromText,
  panelCardsToGenUiBlocks,
  sanitizeGenUiBlocks,
} from '../server/lib/gen-ui.mjs';
import {
  ASSISTANT_ROOM_ID,
  assembleRoomContext,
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// =============================================================================
// 1. Unit tests: sanitizeGenUiBlocks & XSS stripping & 7 component types
// =============================================================================

test('sanitizeGenUiBlocks: validates all 7 component types, strips XSS/HTML, enforces max 4 blocks', () => {
  const sanitized = sanitizeGenUiBlocks([
    {
      type: 'metrics',
      title: '<b>系统指标</b><script>alert(1)</script>',
      tone: 'success',
      items: [
        { label: 'CPU', value: '24%', delta: '-3%', tone: 'ok' },
        { label: '', value: 'ignored' },
      ],
      action: { label: '打开 PVE', view: 'pve' },
    },
    {
      type: 'chart',
      chartType: 'bar',
      title: '内存对比',
      unit: '%',
      data: [
        { label: 'router', value: 60, tone: 'blue' },
        { label: 'bad', value: 'NaN' },
        { label: 'core', value: 80.123, tone: 'warn' },
      ],
    },
    {
      type: 'table',
      title: '节点列表',
      columns: [
        { key: 'name', label: '名称' },
        { key: 'status', label: '状态', align: 'right' },
      ],
      rows: [
        { name: '<img src=x onerror=alert(1)>pve-1', status: '运行中', secretExtra: 'dropped' },
      ],
      statusCol: 'status',
    },
    {
      type: 'unknown_evil',
      html: '<iframe src="evil"></iframe>',
    },
    {
      type: 'actions',
      title: '快捷动作',
      items: [
        { label: '跳转', kind: 'navigate', view: 'pve', tone: 'blue' },
        { label: '非法视图', kind: 'navigate', view: '../../etc/passwd' },
        { label: '复制', kind: 'copy', value: 'systemctl status nginx' },
      ],
    },
    {
      type: 'kv',
      title: '第 5 块应被上限截断',
      items: [{ label: 'K', value: 'V' }],
    },
  ]);

  assert.equal(sanitized.length, MAX_UI_BLOCKS);
  assert.equal(sanitized[0].type, 'metrics');
  assert.equal(sanitized[0].title, '系统指标');
  assert.equal(sanitized[0].tone, 'ok');
  assert.equal(sanitized[0].items.length, 1);

  assert.equal(sanitized[1].type, 'chart');
  assert.equal(sanitized[1].data.length, 2);
  assert.equal(sanitized[1].data[1].value, 80.12);

  assert.equal(sanitized[2].type, 'table');
  assert.equal(sanitized[2].rows[0].name, 'pve-1');
  assert.equal('secretExtra' in sanitized[2].rows[0], false);

  assert.equal(sanitized[3].type, 'actions');
  assert.equal(sanitized[3].items.length, 2);

  // Also test comparison, steps & kv directly
  const extra3 = sanitizeGenUiBlocks([
    {
      type: 'comparison',
      title: '方案对比',
      options: [{ name: '方案 A', recommended: true, pros: ['快'], cons: ['贵'], metrics: [{ label: '延迟', value: '12ms' }] }],
    },
    {
      type: 'steps',
      title: '排障步骤',
      items: [{ title: '查日志', status: 'done', owner: '运维员' }],
    },
    {
      type: 'kv',
      title: '配置摘要',
      items: [{ label: '端口', value: '4400', mono: true }],
    },
  ]);
  assert.deepEqual(extra3.map((b) => b.type), ['comparison', 'steps', 'kv']);
  assert.equal(extra3[2].items[0].mono, true);
});

// =============================================================================
// 2. Unit tests: extractGenUiFromText & panelCardsToGenUiBlocks & Prompt Injection
// =============================================================================

test('extractGenUiFromText: single/array fences, trailing comma tolerance, broken JSON stripping & chitchat', () => {
  // Single block with trailing comma
  const single = extractGenUiFromText(
    '巡检完成，状态正常。\n\n```genui\n{"type":"metrics","title":"健康度","items":[{"label":"在线","value":"4/4",},]}\n```'
  );
  assert.equal(single.cleanedContent, '巡检完成，状态正常。');
  assert.equal(single.uiBlocks.length, 1);
  assert.equal(single.uiBlocks[0].type, 'metrics');
  assert.equal(single.cleanedContent.includes('```'), false);

  // json:genui array with multiple blocks
  const multi = extractGenUiFromText(
    '```json:genui\n[{"type":"kv","items":[{"label":"Host","value":"192.168.31.12"}]},{"type":"actions","items":[{"label":"打开日志","kind":"navigate","view":"logs"}]}]\n```'
  );
  assert.equal(multi.uiBlocks.length, 2);
  assert.ok(multi.cleanedContent.length > 0, 'pure UI reply should receive clean minimal lead-in');

  // Malformed JSON -> stripped cleanly without crashing or leaking raw fence
  const broken = extractGenUiFromText('结论如下：\n```genui\n{ not valid json \n```');
  assert.equal(broken.cleanedContent, '结论如下：');
  assert.deepEqual(broken.uiBlocks, []);

  // Plain chitchat -> untouched & zero blocks
  const chitchat = extractGenUiFromText('你好呀，有什么可以帮你的？');
  assert.equal(chitchat.cleanedContent, '你好呀，有什么可以帮你的？');
  assert.deepEqual(chitchat.uiBlocks, []);
});

test('panelCardsToGenUiBlocks & assembleRoomContext GEN_UI_SYSTEM_PROMPT injection', () => {
  const blocks = panelCardsToGenUiBlocks([
    {
      view: 'pve',
      title: '虚拟机 PVE 实时状态',
      badge: '运行中 4/4',
      tone: 'ok',
      kpis: [
        { label: '在线节点', value: '1/1', sub: 'CPU 14% · 内存 61%', tone: 'ok' },
        { label: 'QEMU 虚拟机', value: '3/3', sub: '运行中', tone: 'blue' },
      ],
      chartType: 'bar',
      chartTitle: 'PVE 实例内存占用对比',
      chartUnit: '%',
      chartData: [
        { label: 'router-gateway', value: 60, tone: 'blue' },
        { label: 'core-services', value: 80, tone: 'warn' },
      ],
      items: [
        { name: 'router-gateway', meta: 'VMID 100', status: '运行中 · 内存 60%', tone: 'ok' },
      ],
      actionLabel: '打开虚拟机 PVE ↗',
      actionView: 'pve',
    },
  ]);

  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks.map((b) => b.type), ['metrics', 'chart', 'table', 'actions']);

  // assembleRoomContext auto-injects GEN_UI_SYSTEM_PROMPT for normal queries, skips for chitchat
  const normalCtx = assembleRoomContext({
    room: { id: ASSISTANT_ROOM_ID, name: '主助理', defaultRoleId: 'chief', contextBudgetTokens: 12000 },
    messages: [],
    roles: BUILTIN_DSH_ROLES,
    currentQuery: '帮我分析下 PVE 宿主机内存占用趋势',
  });
  assert.ok(normalCtx.promptContext.includes('[Generative UI 声明式视图规范]'));

  const chitchatCtx = assembleRoomContext({
    room: { id: ASSISTANT_ROOM_ID, name: '主助理', defaultRoleId: 'chief', contextBudgetTokens: 12000 },
    messages: [],
    roles: BUILTIN_DSH_ROLES,
    currentQuery: '你好',
  });
  assert.equal(chitchatCtx.promptContext.includes(GEN_UI_SYSTEM_PROMPT), false);
});

// =============================================================================
// 3. E2E HTTP: Model Gateway & Demo mode return sanitized meta.uiBlocks
// =============================================================================

test('E2E POST /messages: Model Gateway strips ```genui into meta.uiBlocks & Demo mode auto-generates uiBlocks', async () => {
  // Part A: Model Gateway emits ```genui fence
  const gwRequests = [];
  const mockGw = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    gwRequests.push({ url: req.url, body });
    const respond = (s, d) => {
      res.writeHead(s, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(d));
    };
    if (req.url === '/v1/models') return respond(200, { data: [{ id: 'deepseek/deepseek-chat' }] });
    if (req.url === '/v1/chat/completions') {
      const replyWithGenUi = [
        '已完成两组部署方案对比，推荐方案 A。',
        '',
        '```genui',
        JSON.stringify([
          {
            type: 'comparison',
            title: '反向代理选型对比',
            options: [
              { name: 'OpenLucky', recommended: true, tag: '当前已部署', summary: '可视化面板完善', pros: ['自动续签 SSL'], cons: [] },
              { name: '手写 Nginx', recommended: false, summary: '灵活但纯手工', pros: ['轻量'], cons: ['无图形告警'] },
            ],
          },
          {
            type: 'actions',
            title: '快捷跳转',
            items: [{ label: '打开反代与证书', kind: 'navigate', view: 'openlucky', tone: 'blue' }],
          },
        ]),
        '```',
      ].join('\n');
      return respond(200, {
        id: 'chatcmpl-genui-1',
        object: 'chat.completion',
        model: 'deepseek/deepseek-chat',
        choices: [{ index: 0, message: { role: 'assistant', content: replyWithGenUi }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 180, completion_tokens: 90, total_tokens: 270 },
      });
    }
    respond(404, { error: 'not found' });
  });
  await new Promise((r) => mockGw.listen(0, '127.0.0.1', r));
  const gwUrl = `http://127.0.0.1:${mockGw.address().port}`;

  const dirGw = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-genui-gw-'));
  const appGw = createTestApp(dirGw, {
    DEMO_MODE: 'false',
    MODEL_GATEWAY_URL: gwUrl,
    MODEL_GATEWAY_API_KEY: 'sk-genui-test',
  });
  const { port: portGw } = await appGw.start();
  try {
    const cookie = await loginSession(portGw);
    const authHeaders = { Cookie: cookie };

    const sendRes = await sendHttp(portGw, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: { content: '帮我对比一下 OpenLucky 和手写 Nginx 哪个更适合家庭网络', disableAutoSpawn: true },
    });
    assert.equal(sendRes.status, 201);
    const msgId = sendRes.json.agentMessages[0].id;
    await sleep(140);

    // Verify gateway system prompt received GEN_UI_SYSTEM_PROMPT
    const chatReq = gwRequests.find((r) => r.url === '/v1/chat/completions');
    assert.ok(chatReq.body.messages[0].content.includes('[Generative UI 声明式视图规范]'));

    const poll = await sendHttp(portGw, {
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
    });
    const done = poll.json.messages.find((m) => m.id === msgId);
    assert.equal(done.status, 'completed');
    assert.equal(done.content.includes('```genui'), false, 'raw genui fence must be stripped from content');
    assert.ok(done.content.includes('已完成两组部署方案对比'));
    assert.equal(done.uiBlocks.length, 2);
    assert.equal(done.meta.uiBlocks.length, 2);
    assert.equal(done.uiBlocks[0].type, 'comparison');
    assert.equal(done.uiBlocks[1].type, 'actions');
  } finally {
    await appGw.stop();
    await new Promise((r) => mockGw.close(r));
    fs.rmSync(dirGw, { recursive: true, force: true });
  }

  // Part B: Demo mode auto-generates uiBlocks for PVE status & comparison, zero blocks for "你好"
  const dirDemo = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-genui-demo-'));
  const appDemo = createTestApp(dirDemo, { DEMO_MODE: 'true' });
  const { port: portDemo } = await appDemo.start();
  try {
    const cookie = await loginSession(portDemo);
    const authHeaders = { Cookie: cookie };

    // 1) PVE query -> metrics + chart + table + actions
    const pveSend = await sendHttp(portDemo, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: {
        content: '帮我巡检当前 PVE 节点状态',
        pageContext: { view: 'pve', label: '虚拟机 PVE', enabled: true },
        disableAutoSpawn: true,
      },
    });
    assert.equal(pveSend.status, 201);
    const pveMsgId = pveSend.json.agentMessages[0].id;
    await sleep(100);

    const pvePoll = await sendHttp(portDemo, {
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
    });
    const pveDone = pvePoll.json.messages.find((m) => m.id === pveMsgId);
    assert.equal(pveDone.status, 'completed');
    assert.ok(pveDone.uiBlocks.some((b) => b.type === 'metrics'));
    assert.ok(pveDone.uiBlocks.some((b) => b.type === 'chart'));
    assert.ok(pveDone.uiBlocks.some((b) => b.type === 'actions'));
    assert.ok(pveDone.panelCards.length >= 1, 'panelCards preserved for backwards compatibility');

    // 2) Chitchat "你好" -> zero uiBlocks
    const hiSend = await sendHttp(portDemo, {
      method: 'POST',
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
      body: { content: '你好', disableAutoSpawn: true },
    });
    assert.equal(hiSend.status, 201);
    const hiMsgId = hiSend.json.agentMessages[0].id;
    await sleep(100);
    const hiPoll = await sendHttp(portDemo, {
      path: `/api/agent-chat/rooms/${ASSISTANT_ROOM_ID}/messages`,
      headers: authHeaders,
    });
    const hiDone = hiPoll.json.messages.find((m) => m.id === hiMsgId);
    assert.equal(hiDone.status, 'completed');
    assert.deepEqual(hiDone.uiBlocks, []);
  } finally {
    await appDemo.stop();
    fs.rmSync(dirDemo, { recursive: true, force: true });
  }
});
