import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadConfig } from '../server/config.mjs';
import { createApp } from '../server/index.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sendHttp(port, { method = 'GET', path: reqPath, headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload =
      body === null || body === undefined
        ? null
        : typeof body === 'string' || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body);
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, method, path: reqPath, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(buf.toString('utf8'));
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode || 0, headers: res.headers, json, text: buf.toString('utf8') });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

test('DM & Assistant message fork creates sibling session preserving history up to target msg and blocks group channels', async (t) => {
  const dataDir = makeTempDir('homenet-fork-test-');
  const app = createApp({
    skipDotEnv: true,
    HOST: '127.0.0.1',
    PORT: 0,
    DATA_DIR: dataDir,
    DEMO_MODE: 'true',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'StrongPassword!2026',
    ENABLE_SCHEDULER: 'false',
    DSH_API_TOKEN: '',
  });

  t.after(async () => {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const { port } = await app.start();

  // Login
  const loginRes = await sendHttp(port, {
    method: 'POST',
    path: '/api/auth/login',
    body: { username: 'admin', password: 'StrongPassword!2026' },
  });
  assert.equal(loginRes.status, 200);
  const cookie = (loginRes.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  const csrf = loginRes.json?.csrfToken || '';
  const authHeaders = { Cookie: cookie, 'X-CSRF-Token': csrf };

  // Create DM room for developer
  const dmRes = await sendHttp(port, {
    method: 'POST',
    path: '/api/agent-chat/dm',
    headers: authHeaders,
    body: { roleId: 'developer' },
  });
  assert.ok(dmRes.status === 200 || dmRes.status === 201);
  const dmRoomId = dmRes.json.room.id;
  const dmGroupId = dmRes.json.room.sessionGroupId;

  // Seed 4 messages directly into DB for deterministic slicing test
  const ts1 = '2026-12-06T01:00:00.000Z';
  const ts2 = '2026-12-06T01:00:05.000Z';
  const ts3 = '2026-12-06T01:00:10.000Z';
  const ts4 = '2026-12-06T01:00:15.000Z';
  const ins = app.db.db.prepare(`
    INSERT INTO agent_chat_messages (
      id, room_id, sender_type, sender_id, sender_name, role_id, subagent_seq,
      content, status, reply_to_msg_id, reply_quote_json, route_mode, route_reason,
      dsh_task_id, dsh_team, review_mode, traces_json, approval_json, review_card_json,
      usage_json, meta_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'completed', ?, 'null', '', '', '', 0, '', '[]', 'null', 'null', 'null', '{}', ?, ?)
  `);
  ins.run('m-u1', dmRoomId, 'user', 'admin', 'admin', '', '第一轮问题：帮我设计路由', '', ts1, ts1);
  ins.run('m-a1', dmRoomId, 'agent', 'developer', '开发员', 'developer', '第一轮回答内容', 'm-u1', ts2, ts2);
  ins.run('m-u2', dmRoomId, 'user', 'admin', 'admin', '', '第二轮追问：改一下颜色', 'm-a1', ts3, ts3);
  ins.run('m-a2', dmRoomId, 'agent', 'developer', '开发员', 'developer', '第二轮回答内容', 'm-u2', ts4, ts4);

  // Fork from m-a1 (should copy ONLY m-u1 and m-a1, leaving m-u2 & m-a2 out!)
  const forkRes = await sendHttp(port, {
    method: 'POST',
    path: `/api/agent-chat/rooms/${encodeURIComponent(dmRoomId)}/messages/m-a1/fork`,
    headers: authHeaders,
    body: {},
  });
  assert.equal(forkRes.status, 201);
  assert.equal(forkRes.json.ok, true);
  assert.equal(forkRes.json.forkedMessageCount, 2);
  const forkedRoom = forkRes.json.room;
  assert.notEqual(forkedRoom.id, dmRoomId);
  assert.equal(forkedRoom.kind, 'dm');
  assert.equal(forkedRoom.sessionGroupId, dmGroupId);
  assert.equal(forkedRoom.origin, 'fork');
  assert.equal(forkedRoom.parentRoomId, dmRoomId);

  // Verify messages inside forked room
  const forkedMsgsRes = await sendHttp(port, {
    path: `/api/agent-chat/rooms/${encodeURIComponent(forkedRoom.id)}/messages`,
    headers: authHeaders,
  });
  assert.equal(forkedMsgsRes.status, 200);
  const fMsgs = forkedMsgsRes.json.messages;
  assert.equal(fMsgs.length, 2);
  assert.equal(fMsgs[0].content, '第一轮问题：帮我设计路由');
  assert.equal(fMsgs[1].content, '第一轮回答内容');
  assert.equal(fMsgs[1].replyToMsgId, fMsgs[0].id);

  // Source room still untouched with 4 messages
  const srcMsgsRes = await sendHttp(port, {
    path: `/api/agent-chat/rooms/${encodeURIComponent(dmRoomId)}/messages`,
    headers: authHeaders,
  });
  assert.equal(srcMsgsRes.json.messages.length, 4);

  // Group channel rejects fork with 400
  const chRes = await sendHttp(port, {
    method: 'POST',
    path: '/api/agent-chat/rooms',
    headers: authHeaders,
    body: { name: '多人协作测试频道', defaultRoleId: 'developer', memberRoleIds: ['developer', 'operator'] },
  });
  assert.equal(chRes.status, 201);
  const chId = chRes.json.room.id;
  ins.run('m-ch1', chId, 'user', 'admin', 'admin', '', '频道消息', '', ts1, ts1);
  const chForkRes = await sendHttp(port, {
    method: 'POST',
    path: `/api/agent-chat/rooms/${encodeURIComponent(chId)}/messages/m-ch1/fork`,
    headers: authHeaders,
    body: {},
  });
  assert.equal(chForkRes.status, 400);
});
