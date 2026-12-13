// Running agents without an editor: the agent CLIs (`fw run-agent`) and the
// agent SDKs (the sdk/ folder, also `fw run-agent --sdk`).
//
// Both are on by default, like everything else. Two places can switch them off:
//   project/fw.config.json   capabilities.headless (CLIs), capabilities.sdk, capabilities.mcp
//   policy (any layer)       runtime.cli, runtime.sdk, runtime.mcp: false
//                            runtime.allow / runtime.deny: ["cli:claude", "sdk:*", ...]
// An organisation layer that lists `runtime` in `enforce` can only be tightened.
//
// Command lines below use flags from each CLI's own reference (December 2026):
//   claude -p <prompt> --output-format json --agent <name> --permission-mode <mode> --allowedTools <list> [--max-turns n] [--model m]
//   copilot -p <prompt> --agent <name> -s --allow-all-tools | --allow-tool=<t> [--model m]
//   codex exec --json --sandbox <mode> [--model m] <prompt>
//   opencode run --format json --agent <name> [--model provider/model] <prompt>
// CLIs change; runtime.cli.<name>.extraArgs adds flags and runtime.commands.<name>
// replaces a whole command line.
import { spawnSync } from 'node:child_process';
import { FwError, nowIso, matchCommand } from './util.mjs';

export const CLIS = ['claude', 'copilot', 'codex', 'opencode'];
export const SDK_PACKAGES = { claude: '@anthropic-ai/claude-agent-sdk', copilot: '@github/copilot-sdk', codex: '@openai/codex-sdk', opencode: '@opencode-ai/sdk' };
const CAPABILITY = { cli: 'headless', sdk: 'sdk', mcp: 'mcp' };

// { ok, reason } for a runtime kind (cli | sdk | mcp) and an optional name (claude, copilot, ...).
// `cfg` is the project configuration and `policy` the effective policy object.
export function runtimeDecision({ cfg, policy }, kind, name) {
  const cap = CAPABILITY[kind];
  if (!cap) throw new FwError('E_INPUT', `unknown runtime kind "${kind}" (cli, sdk, mcp)`);
  if (cfg?.capabilities?.[cap] === false) return { ok: false, reason: `${kind === 'cli' ? 'agent CLI runs are' : kind === 'sdk' ? 'agent SDK runs are' : 'the MCP server is'} switched off in project/fw.config.json (capabilities.${cap}: false)` };
  const r = policy?.runtime || {};
  if (r[kind] === false) return { ok: false, reason: `policy forbids ${kind} runs (runtime.${kind}: false); fw policy shows which layer` };
  if (name) {
    const id = `${kind}:${name}`;
    const hit = matchCommand(id, r.deny || []);
    if (hit) return { ok: false, reason: `policy denies ${id} (runtime.deny: ${hit})` };
    if ((r.allow || []).length && !matchCommand(id, r.allow)) return { ok: false, reason: `${id} is not in runtime.allow (${r.allow.join(', ')})` };
  }
  return { ok: true };
}

export function assertRuntime(p, kind, name) {
  const d = runtimeDecision({ cfg: p.cfg, policy: p.policy.p }, kind, name);
  if (!d.ok) throw new FwError('E_POLICY', d.reason);
  return d;
}

const SAFE = /^[A-Za-z0-9._-]+$/;

// The one instruction every unattended run starts from, CLI or SDK. It has no
// quotes, percent signs or angle brackets, so it passes through any shell.
export function unattendedPrompt(role, id, { harness } = {}) {
  if (!SAFE.test(String(role || ''))) throw new FwError('E_INPUT', `role "${role}" is not a plain agent name`);
  if (!SAFE.test(String(id || ''))) throw new FwError('E_INPUT', `"${id}" is not a plain item ID`);
  return [
    `You are the ${role} agent of this hub, working unattended on ${id}.`,
    harness === 'codex' ? `Your role instructions are in .codex/agents/${role}.toml; read them first.` : null,
    `Start with: fw context ${id} --for ${role}. Do the next step it names, with the skill it names.`,
    `Never ask questions. When a person must decide, run fw run block ${id} followed by the question, then stop.`,
    'Work on a branch, never push to the main branch, and end with fw pr-summary for the pull request description.',
  ]
    .filter(Boolean)
    .join(' ');
}

// The argv for one CLI run. `rt` is runtime.cli.<harness> from the configuration.
export function cliCommand(harness, { prompt, agent, model, rt = {} }) {
  const extra = [].concat(rt.extraArgs || []).map(String);
  const m = model || rt.model;
  let args;
  if (harness === 'claude') {
    args = ['-p', prompt, '--output-format', 'json'];
    if (agent) args.push('--agent', agent);
    args.push('--permission-mode', rt.permissionMode || 'acceptEdits');
    const tools = rt.allowedTools === undefined ? ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__fw'] : [].concat(rt.allowedTools);
    if (tools.length) args.push('--allowedTools', tools.join(','));
    if (rt.maxTurns) args.push('--max-turns', String(rt.maxTurns));
    if (m) args.push('--model', m);
    args.push(...extra);
  } else if (harness === 'copilot') {
    args = ['-p', prompt];
    if (agent) args.push('--agent', agent);
    args.push('-s');
    if (rt.allowAllTools !== false) args.push('--allow-all-tools');
    for (const t of [].concat(rt.allowTools || [])) args.push(`--allow-tool=${t}`);
    if (m) args.push('--model', m);
    args.push(...extra);
  } else if (harness === 'codex') {
    args = ['exec', '--json', '--sandbox', rt.sandbox || 'workspace-write'];
    if (m) args.push('--model', m);
    args.push(...extra, prompt);
  } else if (harness === 'opencode') {
    args = ['run', '--format', 'json'];
    if (agent) args.push('--agent', agent);
    if (m) args.push('--model', m);
    args.push(...extra, prompt);
  } else throw new FwError('E_INPUT', `no built-in command line for "${harness}"; set runtime.commands.${harness}`);
  return { bin: rt.bin || harness, args };
}

// Quoting for display and for Windows, where npm-installed CLIs are .cmd shims
// that only start through the shell.
const PLAIN = /^[A-Za-z0-9_./:=,@+-]+$/;
export function quoteArg(s, platform = process.platform) {
  const v = String(s);
  if (PLAIN.test(v)) return v;
  if (platform === 'win32') return `"${v.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
  return `'${v.replace(/'/g, `'\\''`)}'`;
}
export function displayCommand(bin, args, platform = process.platform) {
  return [bin, ...args].map((a) => quoteArg(a, platform)).join(' ');
}

export function spawnCli({ bin, args, shellCommand }, opts) {
  if (shellCommand) return spawnSync(shellCommand, { ...opts, shell: true });
  if (process.platform === 'win32') return spawnSync(displayCommand(bin, args, 'win32'), { ...opts, shell: true });
  return spawnSync(bin, args, opts);
}

// Best-effort reading of each CLI's machine output.
export function parseCliOutput(harness, stdout = '') {
  const lines = String(stdout).split('\n').map((l) => l.trim()).filter(Boolean);
  const json = (l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  };
  try {
    if (harness === 'claude') {
      const r = lines.map(json).filter(Boolean).reverse().find((o) => o.type === 'result') || json(String(stdout).trim());
      if (r) return { result: r.result, sessionId: r.session_id, isError: !!r.is_error, costUsd: r.total_cost_usd, turns: r.num_turns };
    }
    if (harness === 'codex') {
      const ev = lines.map(json).filter(Boolean);
      const msg = ev.filter((e) => e.type === 'item.completed' && (e.item?.type === 'agent_message' || e.item?.item_type === 'assistant_message')).at(-1);
      const thread = ev.find((e) => e.type === 'thread.started');
      const failed = ev.find((e) => e.type === 'turn.failed' || e.type === 'error');
      return { result: msg?.item?.text, sessionId: thread?.thread_id, isError: !!failed, usage: ev.filter((e) => e.type === 'turn.completed').at(-1)?.usage };
    }
    if (harness === 'opencode') {
      const ev = lines.map(json).filter(Boolean);
      const text = ev.filter((e) => e.type === 'text').map((e) => e.part?.text ?? e.text ?? '').join('');
      return { result: text || undefined, sessionId: ev.find((e) => e.sessionID)?.sessionID, isError: ev.some((e) => e.type === 'error') };
    }
  } catch {
    /* fall through */
  }
  return { result: String(stdout).trim().split('\n').slice(-40).join('\n') || undefined };
}

// fw run-agent: one unattended run through an agent CLI.
export async function runCli(p, { role, id, harness, budget, dryRun, prompt, model, agentNames = [], installed = [] }) {
  const cfg = p.cfg;
  const h = harness || cfg.runtime?.defaultCli || cfg.harnesses?.find((x) => CLIS.includes(x)) || 'claude';
  const custom = cfg.runtime?.commands?.[h];
  if (!CLIS.includes(h) && !custom) throw new FwError('E_INPUT', `unknown agent CLI "${h}" (${CLIS.join(', ')}); or set runtime.commands.${h}`);
  assertRuntime(p, 'cli', h);
  if (cfg.autonomy?.killSwitch) throw new FwError('E_POLICY', 'the automation kill switch is on (fw kill off)');
  if (agentNames.length && !agentNames.includes(role)) throw new FwError('E_INPUT', `no agent "${role}"; agents: ${agentNames.join(', ')}`);
  const warnings = [];
  if (!installed.includes(h)) warnings.push(`the ${h} harness is not installed in this hub, so its agents, skills and hooks are missing: fw install --harness ${[...new Set([...installed, h])].join(',')}`);
  const text = prompt || unattendedPrompt(role, id, { harness: h });
  const rt = cfg.runtime?.cli?.[h] || {};
  let cmd;
  if (custom) {
    const q = quoteArg(text);
    cmd = { shellCommand: String(custom).replaceAll('{prompt}', q).replaceAll('{role}', role).replaceAll('{agent}', role).replaceAll('{id}', id).replaceAll('{model}', model || rt.model || '') };
  } else cmd = cliCommand(h, { prompt: text, agent: role, model, rt });
  const shown = cmd.shellCommand || displayCommand(cmd.bin, cmd.args);
  if (dryRun) return { runtime: 'cli', harness: h, role, id, command: shown, dryRun: true, ...(warnings.length ? { warnings } : {}) };
  if (warnings.length && !custom) throw new FwError('E_INPUT', warnings[0]);
  const minutes = Number(budget || cfg.autonomy?.budgets?.minutes || 45);
  p.ledger.append({ type: 'headless.started', item: id, data: { runtime: 'cli', role, harness: h, at: nowIso() } });
  const r = spawnCli(cmd, { cwd: p.spoke?.path || p.root, encoding: 'utf8', timeout: minutes * 60e3, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, FW_UNATTENDED: '1', FW_ROLE: role, FW_HARNESS: h, FW_RUN_ITEM: id } });
  if (r.error?.code === 'ENOENT') throw new FwError('E_INPUT', `${cmd.bin} was not found on PATH; install the ${h} CLI or set runtime.cli.${h}.bin`);
  const timedOut = r.signal === 'SIGTERM' || r.error?.code === 'ETIMEDOUT';
  const parsed = parseCliOutput(h, r.stdout);
  p.ledger.append({ type: 'headless.finished', item: id, data: { runtime: 'cli', role, harness: h, exit: r.status, timedOut, isError: parsed.isError || undefined, sessionId: parsed.sessionId } });
  return { runtime: 'cli', harness: h, role, id, command: shown, exit: r.status, timedOut, ...parsed, stderr: (r.stderr || '').split('\n').slice(-10).join('\n') || undefined };
}
