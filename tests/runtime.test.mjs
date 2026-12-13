// Agent CLIs, agent SDKs and MCP registration: on by default, switchable in
// config, forbiddable in policy, and the same hooks and memory on every path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpProject, cli, base, open } from './helpers.mjs';
import { openHub, runClaudeAgent, runCopilot, runCodex, runOpencode, claudeAgentOptions, copilotSessionConfig } from '../package/.framework/sdk/index.mjs';

const ID = 'TST-CORE-AB12';
const ledgerTypes = (dir) => open(dir).ledger.read({}).map((e) => e.type);

test('run-agent builds each CLI command line from the verified flags', () => {
  const dir = tmpProject({ harnesses: ['claude', 'copilot', 'codex', 'opencode'] });
  const cmd = (h) => cli(dir, ['run-agent', 'developer', ID, '--harness', h, '--dry-run', '--json']).json().command;
  // The prompt is quoted for the platform's shell: single quotes on POSIX, double quotes on Windows.
  const Q = process.platform === 'win32' ? '"' : "'";
  const q = (s) => s.replaceAll("'", Q);
  assert.match(cmd('claude'), new RegExp(q("^claude -p '.*' --output-format json --agent developer --permission-mode acceptEdits --allowedTools Bash,Read,Edit,Write,Glob,Grep,mcp__fw$")));
  assert.match(cmd('copilot'), new RegExp(q("^copilot -p '.*' --agent developer -s --allow-all-tools$")));
  assert.match(cmd('codex'), new RegExp(q("^codex exec --json --sandbox workspace-write '.*\\.codex/agents/developer\\.toml.*'$")));
  assert.match(cmd('opencode'), new RegExp(q("^opencode run --format json --agent developer '.*'$")));
  for (const h of ['claude', 'copilot', 'codex', 'opencode']) assert.doesNotMatch(cmd(h).slice(cmd(h).indexOf(Q) + 1, cmd(h).lastIndexOf(Q)), /["'%<>]/, 'the prompt passes through any shell');
  const custom = tmpProject({ harnesses: ['claude'], runtime: { commands: { claude: 'my-wrapper --role {role} -p {prompt}' } } });
  assert.match(cli(custom, ['run-agent', 'architect', ID, '--harness', 'claude', '--dry-run', '--json']).json().command, /^my-wrapper --role architect -p ['"]/);
  const r = cli(dir, ['run-agent', 'nobody', ID, '--dry-run']);
  assert.equal(r.code, 2);
  assert.match(r.err, /no agent "nobody"/);
});

test('switches: capabilities in config, runtime in policy, enforced organisation layers', () => {
  const off = tmpProject({ harnesses: ['claude'], capabilities: { mcp: true, headless: false, sdk: true } });
  assert.match(cli(off, ['run-agent', 'developer', ID, '--harness', 'claude', '--dry-run']).err, /capabilities\.headless: false/);
  const pol = tmpProject({ harnesses: ['claude', 'copilot'] });
  fs.writeFileSync(path.join(pol, 'project', 'policy.yaml'), 'policy: 1\nruntime:\n  deny: ["sdk:copilot"]\n');
  assert.match(cli(pol, ['run-agent', 'developer', ID, '--harness', 'copilot', '--sdk', '--dry-run']).err, /policy denies sdk:copilot/);
  assert.equal(cli(pol, ['run-agent', 'developer', ID, '--harness', 'claude', '--sdk', '--dry-run', '--json']).json().runtime, 'sdk');
  assert.equal(cli(pol, ['run-agent', 'developer', ID, '--harness', 'copilot', '--dry-run', '--json']).json().runtime, 'cli');
  const org = path.join(base, 'org-runtime.yaml');
  fs.writeFileSync(org, 'policy: 1\nruntime: { cli: false }\nenforce: [runtime.cli]\n');
  const loosen = tmpProject({ harnesses: ['claude'] });
  fs.writeFileSync(path.join(loosen, 'project', 'policy.yaml'), 'policy: 1\nruntime: { cli: true }\n');
  assert.match(cli(loosen, ['run-agent', 'developer', ID, '--harness', 'claude', '--dry-run'], undefined, { FW_ORG_POLICY: org }).err, /policy forbids cli runs/);
  const mcp = cli(loosen, ['mcp'], '', { FW_ORG_POLICY: path.join(base, 'mcp-off.yaml') });
  assert.equal(mcp.code, 0);
  fs.writeFileSync(path.join(base, 'mcp-off.yaml'), 'policy: 1\nruntime: { mcp: false }\n');
  assert.match(cli(loosen, ['mcp'], '', { FW_ORG_POLICY: path.join(base, 'mcp-off.yaml') }).err, /policy forbids mcp/);
});

test('run-agent starts the CLI with the session environment and records the run', { skip: process.platform === 'win32' && 'POSIX shell script stands in for the CLI' }, () => {
  const dir = tmpProject({ harnesses: ['claude'] });
  const bin = path.join(base, 'fake-bin');
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(base, 'fake-claude.log');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\necho "role=$FW_ROLE unattended=$FW_UNATTENDED item=$FW_RUN_ITEM" >> "${log}"\necho '{"type":"result","result":"done","session_id":"s-1","is_error":false,"total_cost_usd":0.02,"num_turns":4}'\n`, { mode: 0o755 });
  const r = cli(dir, ['run-agent', 'developer', ID, '--harness', 'claude', '--json'], undefined, { PATH: `${bin}${path.delimiter}${process.env.PATH}` }).json();
  assert.equal(r.exit, 0);
  assert.equal(r.result, 'done');
  assert.equal(r.sessionId, 's-1');
  const args = fs.readFileSync(log, 'utf8');
  assert.match(args, /^-p\n/);
  assert.match(args, /--agent\ndeveloper\n/);
  assert.match(args, /role=developer unattended=1 item=TST-CORE-AB12/);
  const types = ledgerTypes(dir);
  assert.ok(types.includes('headless.started') && types.includes('headless.finished'));
});

test('hub: any fw command in-process, the agents, the MCP server', async () => {
  const dir = tmpProject();
  const hub = openHub({ cwd: dir, role: 'developer' });
  const s = await hub.run(['status']);
  assert.equal(s.project.key, 'TST');
  await assert.rejects(hub.run(['propose', 'new:feature', '--title', 'Checkout', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s']), /role developer may not change feature items/, 'role scopes apply to the SDK too');
  const created = await hub.run(['propose', 'new:feature', '--title', 'Checkout', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s'], { role: 'business-analyst' });
  assert.match(created.id, /^FEAT-CORE-/);
  const dev = hub.agent('developer');
  assert.match(dev.prompt, /## Your skills/);
  assert.ok(hub.agents('claude').some((a) => a.name === 'log-reader' && a.helper));
  assert.deepEqual(hub.mcpServer().args.slice(-1), ['mcp']);
  const deny = await hub.hook({ event: 'tool.before', tool: { name: 'Write', input: { file_path: path.join(dir, 'memory', 'ledger', 'x.jsonl') } } });
  assert.equal(deny.decision, 'deny');
});

test('Claude Agent SDK: options carry hooks, agents, the MCP server and the role; hooks are the editor hooks', async () => {
  const dir = tmpProject({ harnesses: ['claude'] });
  const hub = openHub({ cwd: dir, role: 'developer' });
  const o = claudeAgentOptions(hub);
  assert.equal(o.cwd, dir);
  assert.equal(o.permissionMode, 'acceptEdits');
  assert.ok(o.hooks.PreToolUse && o.hooks.Stop && o.hooks.SessionStart, 'callbacks, since the hub has no .claude/settings.json hooks');
  assert.ok(o.agents.developer.prompt.includes('Your skills'));
  assert.equal(o.mcpServers.fw.type, 'stdio');
  assert.match(o.systemPrompt.append, /Your skills/);
  assert.equal(o.env.FW_SESSION, hub.session);
  let decision;
  const query = async function* ({ prompt, options }) {
    assert.match(prompt, /fw context TST-CORE-AB12 --for developer/);
    const start = await options.hooks.SessionStart[0].hooks[0]({ hook_event_name: 'SessionStart', session_id: 'x', cwd: dir, source: 'startup' });
    assert.match(start.hookSpecificOutput.additionalContext, /hub "Test"/);
    decision = await options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', session_id: 'x', cwd: dir, tool_name: 'Edit', tool_input: { file_path: path.join(dir, '.framework', 'fw.mjs') } });
    yield { type: 'assistant' };
    yield { type: 'result', result: 'built', session_id: 'x', is_error: false, total_cost_usd: 0.1, num_turns: 7 };
  };
  const r = await runClaudeAgent({ query }, hub, { id: ID });
  assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(r.result, 'built');
  assert.equal(r.turns, 7);
  assert.ok(ledgerTypes(dir).includes('headless.finished'));
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node .framework/fw.mjs hook stop' }] }] } }));
  assert.equal(claudeAgentOptions(hub).hooks, undefined, 'shell hooks already registered: no callbacks, nothing runs twice');
});

test('Copilot SDK: custom agents, skills, hooks; the stop check sends the agent back', async () => {
  const dir = tmpProject({ harnesses: ['copilot'] });
  const hub = openHub({ cwd: dir, role: 'developer' });
  const c = copilotSessionConfig(hub);
  assert.equal(c.agent, 'developer');
  assert.ok(c.customAgents.some((a) => a.name === 'verifier' && a.prompt));
  assert.equal(c.mcpServers.fw.type, 'local');
  const sent = [];
  let pre;
  class CopilotClient {
    constructor(o) {
      assert.equal(o.cwd, dir);
    }
    async start() {}
    async stop() {}
    async createSession(config) {
      assert.equal(process.env.FW_SESSION, hub.session);
      return {
        sendAndWait: async ({ prompt }) => {
          sent.push(prompt);
          pre = await config.hooks.onPreToolUse({ toolName: 'edit', toolArgs: { path: path.join(dir, 'memory', 'ledger', 'a.jsonl') } });
          return { data: { content: `reply ${sent.length}` } };
        },
        disconnect: async () => {},
      };
    }
  }
  let checks = 0;
  hub.stopCheck = async () => (checks++ === 0 ? { block: true, reason: 'Not done yet: AC2 has no tagged test' } : { block: false });
  const r = await runCopilot({ CopilotClient, approveAll: async () => ({ kind: 'approved' }) }, hub, { id: ID });
  assert.equal(pre.permissionDecision, 'deny');
  assert.deepEqual(sent.slice(1), ['Not done yet: AC2 has no tagged test']);
  assert.equal(r.result, 'reply 2');
  assert.equal(r.followUps, 1);
  assert.equal(process.env.FW_SESSION, undefined, 'environment restored');
});

test('Codex SDK: thread in the working folder, context without hooks, the stop check', async () => {
  const dir = tmpProject({ harnesses: ['codex'] });
  const hub = openHub({ cwd: dir, role: 'architect' });
  const seen = {};
  class Codex {
    startThread(o) {
      seen.options = o;
      return { id: 'th-1', run: async (text) => ((seen.prompts ||= []).push(text), { finalResponse: 'designed', items: [], usage: { input_tokens: 1 } }) };
    }
  }
  const r = await runCodex({ Codex }, hub, { id: ID });
  assert.equal(seen.options.workingDirectory, dir);
  assert.equal(seen.options.sandboxMode, 'workspace-write');
  assert.match(seen.prompts[0], /<fw-context>/);
  assert.equal(r.result, 'designed');
  assert.equal(r.sessionId, 'th-1');
});

test('OpenCode SDK: prompt body names the agent and the model; the server works in the hub', async () => {
  const dir = tmpProject({ harnesses: ['opencode'], runtime: { sdk: { opencode: { model: 'anthropic/claude-sonnet-5-5' } } } });
  const hub = openHub({ cwd: dir, role: 'verifier' });
  const calls = [];
  const client = {
    session: {
      create: async (a) => (calls.push(['create', a]), { data: { id: 'ses_1' } }),
      prompt: async (a) => (calls.push(['prompt', a]), { data: { parts: [{ type: 'text', text: 'verified' }] } }),
    },
  };
  const r = await runOpencode({}, hub, { id: ID, client });
  const body = calls.find((c) => c[0] === 'prompt')[1];
  assert.equal(body.path.id, 'ses_1');
  assert.equal(body.body.agent, 'verifier');
  assert.deepEqual(body.body.model, { providerID: 'anthropic', modelID: 'claude-sonnet-5-5' });
  assert.equal(body.query.directory, dir);
  assert.equal(r.result, 'verified');
});

test('install registers the fw MCP server per tool, keeps other servers, removes it when switched off', () => {
  const dir = fs.mkdtempSync(path.join(base, 'mcp-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  fs.mkdirSync(path.join(dir, '.codex'));
  fs.writeFileSync(path.join(dir, '.codex', 'config.toml'), 'model = "x"\n');
  cli(dir, ['init', '--yes', '--key', 'M', '--name', 'M', '--harness', 'claude,opencode,codex', '--launcher', 'false']);
  const r = cli(dir, ['install', '--launcher', 'false', '--json']).json();
  assert.deepEqual(r.mcp.sort(), ['.codex/config.toml', '.mcp.json', 'opencode.json']);
  const mcpJson = JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8'));
  assert.deepEqual(mcpJson.mcpServers.fw.args, ['.framework/fw.mjs', 'mcp']);
  assert.ok(mcpJson.mcpServers.other);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'opencode.json'), 'utf8')).mcp.fw.type, 'local');
  const toml = fs.readFileSync(path.join(dir, '.codex', 'config.toml'), 'utf8');
  assert.match(toml, /^model = "x"/);
  assert.match(toml, /\[mcp_servers\.fw\]\ncommand = "node"/);
  const cfgFile = path.join(dir, 'project', 'fw.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, capabilities: { ...cfg.capabilities, mcp: false } }, null, 2));
  assert.equal(cli(dir, ['install', '--launcher', 'false', '--json']).json().mcp, 'off');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8')).mcpServers), ['other']);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, '.codex', 'config.toml'), 'utf8'), /mcp_servers\.fw/);
});
