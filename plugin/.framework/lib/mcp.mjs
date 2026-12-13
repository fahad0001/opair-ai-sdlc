// MCP server (on by default; capabilities.mcp or policy runtime.mcp switch it off). A thin wrapper that exposes the
// same fw commands as MCP tools, so nothing changes in the engine and the
// commands and the tools can never drift apart. Each tool runs
// `fw <command> <args...> --json` in a child process and returns its output.
import readline from 'node:readline';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { VERSION, ENGINE_DIR, findRoot, loadConfig } from './config.mjs';
import { loadPolicyLayers, composePolicy } from './policy.mjs';
import { runtimeDecision } from './runtime.mjs';

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const EXCLUDE = new Set(['hook', 'githook', 'merge-driver', 'mcp', 'dashboard', 'install', 'upgrade', 'init', 'link', 'run-agent', 'kill', 'routing', 'version']);
const READ_ONLY = new Set(['context', 'show', 'query', 'search', 'status', 'trace', 'history', 'check', 'queue', 'audit', 'pr-summary', 'preview', 'way', 'profiles', 'policy', 'doctor', 'report', 'prefs']);

export async function serveMcp({ cwd = process.cwd(), force = false } = {}) {
  const found = findRoot(cwd);
  if (found && !force) {
    const d = runtimeDecision({ cfg: loadConfig(found.root), policy: composePolicy(loadPolicyLayers({ root: found.root })) }, 'mcp');
    if (!d.ok) {
      process.stderr.write(`fw mcp: ${d.reason}\n`);
      process.exitCode = 2;
      return;
    }
  }
  const { COMMANDS } = await import('../commands/index.mjs');
  const tools = COMMANDS.filter((c) => !EXCLUDE.has(c.name)).map((c) => ({
    name: `fw_${c.name.replace(/-/g, '_')}`,
    description: `${c.summary}. Usage: fw ${c.usage}`,
    inputSchema: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' }, description: `the arguments after "fw ${c.name}", e.g. ${JSON.stringify(c.usage.split(' ').slice(1, 3))}` } }, required: [] },
    annotations: { readOnlyHint: READ_ONLY.has(c.name), destructiveHint: false },
    command: c.name,
  }));
  const fw = path.resolve(ENGINE_DIR, '..', 'fw.mjs');
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      continue;
    }
    const { id, method, params = {} } = msg;
    if (method === 'initialize') {
      const v = SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      send({ jsonrpc: '2.0', id, result: { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'fw', title: 'AI SDLC Framework engine', version: VERSION }, instructions: 'The same commands as the fw CLI. Start with fw_context { args: ["<ID>", "--for", "<role>"] }; change memory with fw_propose; check with fw_check.' } });
    } else if (method?.startsWith('notifications/')) {
      /* no reply */
    } else if (method === 'ping') send({ jsonrpc: '2.0', id, result: {} });
    else if (method === 'tools/list') send({ jsonrpc: '2.0', id, result: { tools: tools.map(({ command, ...t }) => t) } });
    else if (method === 'tools/call') {
      const t = tools.find((x) => x.name === params.name);
      if (!t) {
        send({ jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool ${params.name}` } });
        continue;
      }
      const args = [t.command, ...[].concat(params.arguments?.args || []).map(String), '--json'];
      const r = spawnSync(process.execPath, [fw, ...args], { cwd, encoding: 'utf8', env: { ...process.env, FW_HARNESS: process.env.FW_HARNESS || 'mcp' }, maxBuffer: 64 * 1024 * 1024 });
      const text = (r.stdout || '').trim() || (r.stderr || '').trim() || 'null';
      send({ jsonrpc: '2.0', id, result: { isError: r.status !== 0 && r.status !== 1, content: [{ type: 'text', text }] } });
    } else if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } });
  }
}
