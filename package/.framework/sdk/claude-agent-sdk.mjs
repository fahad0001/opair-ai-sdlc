// Claude Agent SDK (@anthropic-ai/claude-agent-sdk) adapter.
//
//   import { query } from '@anthropic-ai/claude-agent-sdk';
//   import { openHub, runClaudeAgent, claudeAgentOptions } from './.framework/sdk/index.mjs';
//   const hub = openHub({ cwd, role: 'developer' });
//   const r = await runClaudeAgent({ query }, hub, { id: 'REQ-AUTH-7Q2K' });
//   // or: for await (const m of query({ prompt, options: claudeAgentOptions(hub) })) ...
//
// Hooks: the SDK's callback hooks take the same input and return the same JSON
// as Claude Code's shell hooks, so the fw callbacks reuse the Claude Code adapter.
// When the hub's .claude/settings.json already registers the fw hooks and the
// SDK loads project settings, the shell hooks run and no callbacks are added
// (hooks: 'auto'), so nothing runs twice.
import path from 'node:path';
import { handleEvent } from '../lib/hooks.mjs';
import { parseInput, formatOutput } from '../lib/adapters.mjs';
import { exists, readText } from '../lib/util.mjs';

const EVENTS = { SessionStart: null, UserPromptSubmit: null, PreToolUse: '.*', PostToolUse: '.*', PreCompact: null, SubagentStart: null, SubagentStop: null, Stop: null, SessionEnd: null };

export function claudeHookCallbacks(hub, { role = hub.role } = {}) {
  const cb = async (input) => {
    const ev = parseInput('claude', input.hook_event_name, JSON.stringify(input));
    ev.harness = 'claude';
    ev.sessionId = hub.session;
    ev.role = ev.role || role;
    if (hub.projectKey) ev.project = hub.projectKey;
    const res = await handleEvent(ev);
    const out = formatOutput('claude', ev, res);
    return out.stdout ? JSON.parse(out.stdout) : {};
  };
  return Object.fromEntries(Object.entries(EVENTS).map(([e, matcher]) => [e, [{ ...(matcher ? { matcher } : {}), hooks: [cb] }]]));
}

function settingsHaveFwHooks(dir) {
  const f = path.join(dir, '.claude', 'settings.json');
  return exists(f) && readText(f).includes('fw.mjs');
}

// Options for query(). Everything can be overridden through `options`.
export function claudeAgentOptions(hub, { role = hub.role, hooks = 'auto', agents = 'auto', mcp = 'auto', systemPrompt = 'auto', options = {} } = {}) {
  hub.assertAllowed('sdk', 'claude');
  const cfg = hub.config;
  const rt = cfg.runtime?.sdk?.claude || {};
  const loadsProject = options.settingSources === undefined || options.settingSources.includes('project');
  const o = {
    cwd: hub.cwd,
    env: hub.env({ FW_HARNESS: 'claude' }),
    permissionMode: rt.permissionMode || 'acceptEdits',
    allowedTools: rt.allowedTools || ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__fw'],
  };
  if (rt.model) o.model = rt.model;
  // A code repo linked to the hub: give the agent the hub too. With project
  // settings, Claude Code then loads the hub's skills, commands and subagents.
  if (hub.spoke) o.additionalDirectories = [hub.root];
  const useCallbacks = hooks === true || (hooks === 'auto' && !(hub.cwd === hub.root && loadsProject && settingsHaveFwHooks(hub.root)));
  if (useCallbacks) o.hooks = claudeHookCallbacks(hub, { role });
  if (agents === true || (agents === 'auto' && !exists(path.join(hub.root, '.claude', 'agents')))) {
    o.agents = Object.fromEntries(hub.agents('claude').map((a) => [a.name, { description: a.description, prompt: a.prompt, ...(a.readOnly ? { tools: ['Read', 'Grep', 'Glob', 'Bash'] } : {}), ...(a.model ? { model: a.model } : {}) }]));
  }
  if (mcp === true || (mcp === 'auto' && hub.allowed('mcp').ok)) {
    const s = hub.mcpServer();
    o.mcpServers = { fw: { type: 'stdio', command: s.command, args: s.args } };
  }
  if (role && systemPrompt === 'auto') o.systemPrompt = { type: 'preset', preset: 'claude_code', append: hub.agent(role, 'claude').prompt };
  return { ...o, ...options };
}

// One run: the unattended prompt (or yours), the agent's messages, the result.
// The Stop hook (callback or shell) is the definition-of-done check.
export async function runClaudeAgent(sdk, hub, { id, role = hub.role, prompt, onMessage, ...rest } = {}) {
  const query = sdk.query || sdk.default?.query;
  if (typeof query !== 'function') throw new TypeError('runClaudeAgent needs the SDK module: import { query } from "@anthropic-ai/claude-agent-sdk" and pass { query }');
  const options = claudeAgentOptions(hub, { role, ...rest });
  const text = prompt || hub.prompt(role, id, 'claude');
  hub.begin({ id, role, harness: 'claude' });
  let result;
  let error;
  try {
    for await (const m of query({ prompt: text, options })) {
      if (m.type === 'result') result = m;
      if (onMessage) await onMessage(m);
    }
  } catch (e) {
    error = e;
  }
  const out = { runtime: 'sdk', harness: 'claude', role, id, result: result?.result, sessionId: result?.session_id, isError: !!(error || result?.is_error), costUsd: result?.total_cost_usd, turns: result?.num_turns, ...(error ? { error: String(error.message || error) } : {}) };
  hub.finish({ id, role, harness: 'claude', isError: out.isError || undefined, sessionId: out.sessionId, costUsd: out.costUsd });
  return out;
}
