// The engine as a library: everything `fw` does, callable from your own program,
// plus what an agent SDK needs to run the framework's agents with the same
// skills, hooks, guardrails and memory as the editor and the CLIs.
//
//   import { openHub } from './.framework/sdk/index.mjs';   // inside a hub
//   import { openHub } from '@opair/ai-sdlc/sdk';            // npm install @opair/ai-sdlc
//   const hub = openHub({ cwd: '/path/to/hub-or-code-repo', role: 'developer' });
//   await hub.run(['status']);                               // any fw command, JSON result
//   await hub.context('REQ-AUTH-7Q2K');                       // the context pack for the role
//
// No dependency on any agent SDK: adapters receive the SDK module you import.
import path from 'node:path';
import { findRoot, loadConfig, FRAMEWORK_DIR, engineRoot } from '../lib/config.mjs';
import { openProject } from '../lib/project.mjs';
import { handleEvent, touchSession } from '../lib/hooks.mjs';
import { normalizeTool } from '../lib/adapters.mjs';
import { agentVariants, agentBody, modelsFor, readLock } from '../lib/install.mjs';
import { runtimeDecision, unattendedPrompt } from '../lib/runtime.mjs';
import { FwError, exists, nowIso, randomToken } from '../lib/util.mjs';

const SKILL_DIRS = ['.github/skills', '.claude/skills', '.agents/skills', '.opencode/skills'];

export class Hub {
  constructor({ cwd = process.cwd(), role, session, harness = 'sdk', project } = {}) {
    const found = findRoot(cwd, { project });
    if (!found) throw new FwError('E_NO_PROJECT', `no fw hub at or above ${cwd}: run fw init in the spec repo, or fw link in a code repo`);
    this.cwd = path.resolve(cwd);
    this.root = found.root;
    // A project of a central spec repo, chosen with { project } or FW_PROJECT.
    this.projectKey = project || null;
    this.spoke = found.spoke;
    this.role = role;
    this.harness = harness;
    this.session = session || `${harness}-${Date.now().toString(36)}-${randomToken(2)}`;
  }

  // ---------- the engine ----------
  get config() {
    return loadConfig(this.root);
  }

  project(opts = {}) {
    return openProject({ cwd: this.cwd, harness: opts.harness || this.harness, role: opts.role ?? this.role, session: opts.session || this.session, project: this.projectKey || undefined });
  }

  // Any fw command, in-process; returns what `fw <command> --json` prints.
  async run(argv, opts = {}) {
    const { execute } = await import('../commands/index.mjs');
    const list = typeof argv === 'string' ? argv.split(/\s+/).filter(Boolean) : [].concat(argv).map(String);
    if (!list.includes('--json')) list.push('--json');
    return execute(list, { cwd: this.cwd, harness: opts.harness || this.harness, role: opts.role ?? this.role, session: opts.session || this.session, project: this.projectKey || undefined });
  }

  context(id, role = this.role, extra = []) {
    if (!role) throw new FwError('E_INPUT', 'context needs a role: openHub({ role }) or hub.context(id, role)');
    return this.run(['context', id, '--for', role, ...extra]);
  }

  // One canonical hook event (session.start, prompt.submit, tool.before,
  // tool.after, compact.before, subagent.start, subagent.stop, agent.stop,
  // session.end). `tool` may be { name, input } from any SDK.
  hook(ev) {
    const tool = ev.tool && !ev.tool.kind ? normalizeTool(ev.tool.name, ev.tool.input) : ev.tool;
    return handleEvent({ harness: this.harness, cwd: this.cwd, sessionId: this.session, role: this.role, project: this.projectKey || undefined, ...ev, tool });
  }

  // ---------- guardrails ----------
  allowed(kind, name) {
    const p = this.project();
    return runtimeDecision({ cfg: p.cfg, policy: p.policy.p }, kind, name);
  }

  assertAllowed(kind, name) {
    const d = this.allowed(kind, name);
    if (!d.ok) throw new FwError('E_POLICY', d.reason);
  }

  // ---------- what an agent SDK needs ----------
  // The framework's agents for one harness: name, description, prompt (the same
  // instructions as the generated agent files), model from the tier, skills.
  agents(harness = 'claude') {
    const cfg = this.config;
    return agentVariants(cfg).map((a) => ({
      name: a.name,
      description: a.description,
      prompt: agentBody(a),
      tier: a.tier,
      model: modelsFor(cfg, a.tier, harness)[0] || null,
      readOnly: !!a.readOnly,
      helper: !!a.helper,
      helpers: a.helpers || [],
      skills: (a.skills || []).map((s) => (typeof s === 'string' ? s : s.name)),
    }));
  }

  agent(role = this.role, harness = 'claude') {
    const a = this.agents(harness).find((x) => x.name === role);
    if (!a) throw new FwError('E_INPUT', `no agent "${role}"; agents: ${this.agents(harness).map((x) => x.name).join(', ')}`);
    return a;
  }

  // Installed skill folders (absolute), for SDKs that take skill directories.
  skillDirectories() {
    const base = engineRoot(this.root) || this.root;
    return SKILL_DIRS.map((d) => path.join(base, d)).filter((d) => exists(d));
  }

  // Harnesses whose files this hub has installed.
  installedHarnesses() {
    return readLock(this.root)?.harnesses || this.config.harnesses || [];
  }

  // The fw MCP server as a stdio command, for SDK mcpServers options.
  mcpServer() {
    const er = engineRoot(this.root);
    const own = er && path.join(er, '.framework', 'fw.mjs');
    return { command: process.execPath, args: [own && exists(own) ? own : path.join(FRAMEWORK_DIR, 'fw.mjs'), 'mcp'], cwd: this.cwd };
  }

  prompt(role = this.role, id, harness) {
    return unattendedPrompt(role, id, { harness });
  }

  // Environment for the agent process, so the fw commands it runs share this session.
  env(extra = {}) {
    return { ...process.env, FW_SESSION: this.session, FW_HARNESS: this.harness, FW_UNATTENDED: '1', ...(this.role ? { FW_ROLE: this.role } : {}), ...(this.projectKey ? { FW_PROJECT: this.projectKey } : {}), ...extra };
  }

  // ---------- one unattended run ----------
  begin({ id, role = this.role, runtime = 'sdk', harness }) {
    const p = this.project({ role });
    touchSession(p, { harness: this.harness, cwd: this.cwd }, { item: id, role, unattended: true });
    p.ledger.append({ type: 'headless.started', item: id, data: { runtime, role, harness, at: nowIso() } });
  }

  finish({ id, role = this.role, runtime = 'sdk', harness, ...data }) {
    this.project({ role }).ledger.append({ type: 'headless.finished', item: id, data: { runtime, role, harness, ...data } });
  }

  // The definition-of-done check the editor runs when an agent stops. For SDKs
  // without a stop hook, runners call it and send the agent back when it blocks.
  async stopCheck({ role = this.role, attempt = 0 } = {}) {
    const r = await this.hook({ event: 'agent.stop', role, stopHookActive: attempt > 0 });
    return { block: !!r.block, reason: r.blockReason || null, message: r.systemMessage || null };
  }

  // Context for SDKs without a session-start hook.
  async startContext({ role = this.role } = {}) {
    const r = await this.hook({ event: 'session.start', role, source: 'startup' });
    return r.context || '';
  }
}

export function openHub(opts = {}) {
  return new Hub(opts);
}

// Sets process environment variables and returns a function that restores them.
// SDKs that start a CLI child process inherit process.env.
export function setEnv(vars) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined || v === null) delete process.env[k];
    else process.env[k] = String(v);
  }
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
