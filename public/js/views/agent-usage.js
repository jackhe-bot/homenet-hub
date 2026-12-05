/**
 * HomeNet Hub — 💬 Chat · 模型与额度 (#/agent-usage)
 * 轻量入口模块：全宽承载 Gemini/DeepSeek/Codex 活力大盘与 LiteLLM 网关模型双向增删同步
 */

import { renderAgentHubView } from './agent-chat.js?v=20261205v12';

export async function renderView(hostEl, ctx) {
  return renderAgentHubView(hostEl, ctx, { mode: 'usage' });
}
