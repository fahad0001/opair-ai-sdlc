// GitHub Copilot SDK (@github/copilot-sdk) adapter.
//
//   import * as copilot from '@github/copilot-sdk';
//   import { openHub, runCopilot, copilotSessionConfig } from './.framework/sdk/index.mjs';
//   const hub = openHub({ cwd, role: 'developer' });
//   const r = await runCopilot(copilot, hub, { id: 'REQ-AUTH-7Q2K' });
//   // or: client.createSession(copilotSessionConfig(hub, { onPermissionRequest: copilot.approveAll }))
//
// The SDK's session hooks (onSessionStart, onUserPromptSubmitted, onPreToolUse,
// onPostToolUse, onSessionEnd) call the same canonical fw hooks as the editor.
// The SDK has no stop hook, so runCopilot runs the definition-of-done check
// after each reply and sends the agent back when it refuses the stop.
import { normalizeTool } from '../lib/adapters.mjs';
import { setEnv } from './hub.mjs';

export function copilotHooks(hub, { role = hub.role } = {}) {
  const handle = (event, extra) => hub.hook({ harness: 'copilot', event, role, ...extra });
  const wrap = (prompt, ctx) => `${prompt ?? ''}\n\n<fw-context>\n${ctx}\n</fw-context>`;
  return {
    onSessionStart: async (input) => {
      const r = await handle('session.start', { source: input?.source });
      return r.context ? { additionalContext: r.context } : null;
    },
    onUserPromptSubmitted: async (input) => {
      const r = await handle('prompt.submit', { prompt: input?.prompt });
      return r.context ? { modifiedPrompt: wrap(input?.prompt, r.context) } : null;
    },
    onPreToolUse: async (input) => {
      const r = await handle('tool.before', { tool: normalizeTool(input?.toolName, input?.toolArgs) });
      if (r.decision === 'deny' || r.decision === 'ask') return { permissionDecision: r.decision, permissionDecisionReason: r.reason || 'blocked by fw policy' };
      return r.context ? { additionalContext: r.context } : null;
    },
    onPostToolUse: async (input) => {
      const r = await handle('tool.after', { tool: normalizeTool(input?.toolName, input?.toolArgs) });
      const ctx = [r.block ? r.blockReason : null, r.context].filter(Boolean).join('\n');
      return ctx ? { additionalContext: ctx } : null;
    },
    onSessionEnd: async (input) => {
      await handle('session.end', { reason: input?.reason });
      return null;
    },
  };
}

// createSession() configuration: the fw agents as custom agents, the hub's
// skill folders, the hooks above, the fw MCP server and the role pre-selected.
export function copilotSessionConfig(hub, { role = hub.role, agents = true, mcp = 'auto', skills = true, onPermissionRequest, config = {} } = {}) {
  hub.assertAllowed('sdk', 'copilot');
  const rt = hub.config.runtime?.sdk?.copilot || {};
  const c = { sessionId: hub.session, hooks: copilotHooks(hub, { role }) };
  if (rt.model) c.model = rt.model;
  if (agents) {
    c.customAgents = hub.agents('copilot').map((a) => ({ name: a.name, displayName: a.name, description: a.description, prompt: a.prompt, tools: null, ...(skills && a.skills.length ? { skills: a.skills } : {}) }));
    if (role) c.agent = role;
  }
  if (skills) c.skillDirectories = hub.skillDirectories();
  if (mcp === true || (mcp === 'auto' && hub.allowed('mcp').ok)) {
    const s = hub.mcpServer();
    c.mcpServers = { fw: { type: 'local', command: s.command, args: s.args, tools: ['*'] } };
  }
  if (onPermissionRequest) c.onPermissionRequest = onPermissionRequest;
  return { ...c, ...config };
}

export async function runCopilot(sdk, hub, { id, role = hub.role, prompt, timeoutMs, client: given, clientOptions = {}, ...rest } = {}) {
  const Client = sdk.CopilotClient || sdk.default?.CopilotClient;
  if (!given && typeof Client !== 'function') throw new TypeError('runCopilot needs the SDK module: import * as copilot from "@github/copilot-sdk" and pass it');
  // The fw pre-tool hook decides; Copilot's own permission prompt is approved.
  const approve = rest.onPermissionRequest || sdk.approveAll || (async () => ({ kind: 'approve-once' }));
  const config = copilotSessionConfig(hub, { role, ...rest, onPermissionRequest: approve });
  const ms = timeoutMs || Number(hub.config.autonomy?.budgets?.minutes || 45) * 60e3;
  const followUps = Number(hub.config.runtime?.followUps ?? 1);
  hub.begin({ id, role, harness: 'copilot' });
  const replies = [];
  let error;
  let session;
  let client = given;
  // The CLI child process inherits these, so the fw commands the agent runs share this session.
  const restore = setEnv({ FW_SESSION: hub.session, FW_HARNESS: 'copilot', FW_UNATTENDED: '1', FW_ROLE: role });
  try {
    client ||= new Client({ cwd: hub.cwd, ...clientOptions });
    if (!given && client.start) await client.start();
    session = await client.createSession(config);
    const send = async (text) => {
      const r = await session.sendAndWait({ prompt: text }, ms);
      replies.push(r?.data?.content ?? '');
    };
    await send(prompt || hub.prompt(role, id, 'copilot'));
    for (let i = 0; i < followUps; i++) {
      const s = await hub.stopCheck({ role, attempt: i });
      if (!s.block) break;
      await send(s.reason);
    }
  } catch (e) {
    error = e;
  } finally {
    try {
      if (session) await (session.disconnect?.() ?? session.destroy?.());
      if (!given && client.stop) await client.stop();
    } catch {
      /* closing is best effort */
    }
    restore();
  }
  const out = { runtime: 'sdk', harness: 'copilot', role, id, result: replies.at(-1), followUps: Math.max(0, replies.length - 1), sessionId: hub.session, isError: !!error, ...(error ? { error: String(error.message || error) } : {}) };
  hub.finish({ id, role, harness: 'copilot', isError: out.isError || undefined, followUps: out.followUps });
  return out;
}
