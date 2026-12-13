// OpenAI Codex SDK (@openai/codex-sdk) adapter.
//
//   import { Codex } from '@openai/codex-sdk';
//   import { openHub, runCodex } from './.framework/sdk/index.mjs';
//   const r = await runCodex({ Codex }, openHub({ cwd, role: 'developer' }), { id: 'REQ-AUTH-7Q2K' });
//
// The SDK drives the codex CLI, which reads the hub's AGENTS.md, .agents/skills,
// .codex/agents, the hooks in .codex/hooks.json and the MCP server in
// .codex/config.toml (project files load in trusted projects). The SDK has no
// hook callbacks of its own, so runCodex adds what a hook would give: the
// session context when the hub has no Codex hooks installed, and the
// definition-of-done check after each turn.
import path from 'node:path';
import { exists, readText } from '../lib/util.mjs';
import { setEnv } from './hub.mjs';

export function codexThreadOptions(hub, { options = {} } = {}) {
  hub.assertAllowed('sdk', 'codex');
  const rt = hub.config.runtime?.sdk?.codex || {};
  return { workingDirectory: hub.cwd, sandboxMode: rt.sandboxMode || 'workspace-write', ...(rt.model ? { model: rt.model } : {}), ...options };
}

const hasCodexHooks = (root) => exists(path.join(root, '.codex', 'hooks.json')) && readText(path.join(root, '.codex', 'hooks.json')).includes('fw.mjs');

export async function runCodex(sdk, hub, { id, role = hub.role, prompt, codexOptions = {}, options = {}, codex: given } = {}) {
  const Codex = sdk.Codex || sdk.default?.Codex;
  if (!given && typeof Codex !== 'function') throw new TypeError('runCodex needs the SDK module: import { Codex } from "@openai/codex-sdk" and pass { Codex }');
  const threadOptions = codexThreadOptions(hub, { options });
  const followUps = Number(hub.config.runtime?.followUps ?? 1);
  hub.begin({ id, role, harness: 'codex' });
  const restore = setEnv({ FW_SESSION: hub.session, FW_HARNESS: 'codex', FW_UNATTENDED: '1', FW_ROLE: role });
  const turns = [];
  let error;
  let thread;
  try {
    const codex = given || new Codex(codexOptions);
    thread = codex.startThread(threadOptions);
    let text = prompt || hub.prompt(role, id, 'codex');
    if (!(hub.cwd === hub.root && hasCodexHooks(hub.root))) {
      const ctx = await hub.startContext({ role });
      if (ctx) text = `${text}\n\n<fw-context>\n${ctx}\n</fw-context>`;
    }
    turns.push(await thread.run(text));
    for (let i = 0; i < followUps; i++) {
      const s = await hub.stopCheck({ role, attempt: i });
      if (!s.block) break;
      turns.push(await thread.run(s.reason));
    }
  } catch (e) {
    error = e;
  } finally {
    restore();
  }
  const last = turns.at(-1);
  const out = { runtime: 'sdk', harness: 'codex', role, id, result: last?.finalResponse, sessionId: thread?.id || hub.session, followUps: Math.max(0, turns.length - 1), usage: last?.usage, isError: !!error, ...(error ? { error: String(error.message || error) } : {}) };
  hub.finish({ id, role, harness: 'codex', isError: out.isError || undefined, followUps: out.followUps, sessionId: out.sessionId });
  return out;
}
