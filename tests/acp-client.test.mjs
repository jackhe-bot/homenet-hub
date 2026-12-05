import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AcpDispatchUncertainError,
  AcpPoolManager,
  clipTextUtf8,
  parseRelaxedJsonObject,
  selectAcpTier,
} from '../server/adapters/acp-client.mjs';

const MOCK_ACP_SCRIPT = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
let currentModel = 'gemini-4-neon';
let currentThought = 'medium';
let setConfigCount = 0;
let activeTimer = null;
let activePromptId = null;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { agentCapabilities: { sessionCapabilities: { resume: true } } },
    });
    return;
  }
  if (msg.method === 'session/new' || msg.method === 'session/resume') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: msg.params.sessionId || 'sess-mock-001',
        configOptions: [
          { id: 'model', currentValue: currentModel, options: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'] },
          { id: 'thought_level', currentValue: currentThought, options: ['low', 'medium', 'high'] },
        ],
      },
    });
    return;
  }
  if (msg.method === 'session/set_config_option') {
    setConfigCount += 1;
    if (msg.params.configId === 'model') currentModel = msg.params.value;
    if (msg.params.configId === 'thought_level') currentThought = msg.params.value;
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        configOptions: [
          { id: 'model', currentValue: currentModel },
          { id: 'thought_level', currentValue: currentThought },
        ],
      },
    });
    return;
  }
  if (msg.method === 'session/cancel') {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
      send({ jsonrpc: '2.0', id: activePromptId, result: { stopReason: 'cancelled' } });
      activePromptId = null;
    }
    return;
  }
  if (msg.method === 'session/prompt') {
    const text = msg.params.prompt?.[0]?.text || '';
    if (text.includes('__CRASH_AFTER_DISPATCH__')) {
      process.stderr.write('simulated crash after prompt dispatch\\n');
      process.exit(2);
    }
    if (text.includes('__SLOW_CANCEL__')) {
      activePromptId = msg.id;
      send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'thinking slowly...' } } } });
      activeTimer = setTimeout(() => {
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        activeTimer = null;
      }, 5000);
      return;
    }
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'plan step' } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'pve.metrics', status: 'running', rawInput: { node: 'pve-01' } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed', rawOutput: { mem: 74 } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'echo:' + text + '|cfgCalls=' + setConfigCount } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`;

test('clipTextUtf8 preserves head and tail within byte budget & parseRelaxedJsonObject repairs stray braces', () => {
  const big = 'HEAD_MARKER_' + '中'.repeat(1200) + '_TAIL_MARKER';
  const clipped = clipTextUtf8(big, 300);
  assert.ok(Buffer.byteLength(clipped, 'utf8') <= 300);
  assert.ok(clipped.startsWith('HEAD_MARKER_'));
  assert.ok(clipped.endsWith('_TAIL_MARKER'));

  const repaired = parseRelaxedJsonObject('```json\n{"ok":true,"count":2}}}\n```');
  assert.deepEqual(repaired, { ok: true, count: 2 });

  assert.equal(selectAcpTier('hi', { isAuxTask: true }).thoughtLevel, 'low');
  assert.equal(selectAcpTier('请做一次完整的系统架构与根因深度分析').tier, 'deep');

  // Chief / 主助理小黑 floor: never drops below gemini-4-neon + high even on short greetings
  const chiefShort = selectAcpTier('你好', { roleId: 'chief' });
  assert.equal(chiefShort.tier, 'default');
  assert.equal(chiefShort.model, 'gemini-4-neon');
  assert.equal(chiefShort.thoughtLevel, 'high');

  const chiefDeep = selectAcpTier('请做一次完整的系统架构与根因深度分析', { roleId: 'chief' });
  assert.equal(chiefDeep.tier, 'deep');
  assert.equal(chiefDeep.model, 'gemini-4-carbon');
  assert.equal(chiefDeep.thoughtLevel, 'high');

  const chiefAux = selectAcpTier('你好', { isAuxTask: true, roleId: 'chief' });
  assert.equal(chiefAux.tier, 'fast');
  assert.equal(chiefAux.model, 'gemini-4-hydrogen');
  assert.equal(chiefAux.thoughtLevel, 'low');
});

test('AcpPoolManager: sessionPool reuse, incremental delta, skip redundant config RPC, xhigh downgrade, cancel & dispatch fence', async () => {
  const pool = new AcpPoolManager({ sessionPoolMax: 4, warmPoolMax: 2, idleTtlMs: 30_000 });
  const command = process.execPath;
  const args = ['-e', MOCK_ACP_SCRIPT];

  try {
    // Turn 1: fresh wire, same model & medium thought -> 0 redundant set_config_option calls!
    const chunks = [];
    const r1 = await pool.runPrompt({
      sessionKey: 'room-1:dev',
      command,
      args,
      model: 'gemini-4-neon',
      thoughtLevel: 'medium',
      fullPrompt: 'FULL_TURN_1',
      deltaPrompt: 'DELTA_1',
      prefixHash: 'hash-1',
      onChunk: (c) => chunks.push(c),
    });
    assert.equal(r1.wireSource, 'fresh');
    assert.equal(r1.usedIncrementalDelta, false);
    assert.equal(r1.traces.length, 1);
    assert.equal(r1.traces[0].status, 'ok');
    assert.equal(r1.thinkingText, 'plan step');
    assert.match(r1.text, /echo:FULL_TURN_1\|cfgCalls=0/);
    assert.equal(chunks.join(''), r1.text);
    assert.equal(pool.getStats().sessionPoolSize, 1);

    // Turn 2: reuses exact warm session wire + sends incremental delta only + auto-downgrades xhigh -> high
    const savedHash = pool.sessionState.get('room-1:dev').prefixHash;
    const r2 = await pool.runPrompt({
      sessionKey: 'room-1:dev',
      command,
      args,
      model: 'gemini-4-neon',
      thoughtLevel: 'xhigh',
      fullPrompt: 'FULL_SHOULD_NOT_SEND',
      deltaPrompt: 'ONLY_DELTA_2',
      prefixHash: savedHash,
    });
    assert.equal(r2.wireSource, 'session_pool');
    assert.equal(r2.usedIncrementalDelta, true);
    assert.equal(r2.confirmedThoughtLevel, 'high');
    assert.match(r2.text, /echo:ONLY_DELTA_2/);

    // Turn 3: Graceful `session/cancel` interrupts cleanly AND keeps wire alive in pool!
    const slowPromise = pool.runPrompt({
      runId: 'run-slow-cancel',
      sessionKey: 'room-1:dev',
      command,
      args,
      fullPrompt: '__SLOW_CANCEL__',
    });
    await new Promise((r) => setTimeout(r, 150));
    const cancelRes = await pool.cancelRun('run-slow-cancel', 2000);
    assert.equal(cancelRes.cancelled, true);
    assert.equal(cancelRes.method, 'session_cancel');
    const r3 = await slowPromise;
    assert.equal(r3.stopReason, 'cancelled');
    assert.equal(pool.getStats().sessionPoolSize, 1);

    // Turn 4: Crash AFTER `session/prompt` triggers AcpDispatchUncertainError (no silent replay)
    await assert.rejects(
      () =>
        pool.runPrompt({
          sessionKey: 'room-crash',
          command,
          args,
          fullPrompt: '__CRASH_AFTER_DISPATCH__',
        }),
      (err) => err instanceof AcpDispatchUncertainError && err.dispatchOutcomeUnknown === true
    );
  } finally {
    await pool.shutdown();
  }
});
