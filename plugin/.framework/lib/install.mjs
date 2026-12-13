// Distribution: install, upgrade, init, link, agent generation, doctor.
//
// The framework repo's package/ folder is exactly what `fw install` copies into
// a hub. Managed files are listed with their hashes in .framework/framework.lock;
// Copilot hooks and the pre-commit git hook refuse edits to them, and upgrades
// three-way merge them (installed release = base, new release = theirs, any
// local edit = ours). Project customisation lives in project/overlays.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { parse as yamlParse, stringify as yamlStringify } from './vendor/yaml.mjs';
import { FRAMEWORK_DIR, VERSION, SCHEMA, DEFAULT_CONFIG, isHub, loadConfig, paths as mkPaths, readEnv, findRoot, engineRoot, isCentral, childRoot, centralProjects } from './config.mjs';
import { FwError, exists, readText, readJson, atomicWrite, ensureDir, listFiles, sha256, nowIso, isObj, toPosix, deepMerge } from './util.mjs';
import { listProfiles, KINDS, composeWay } from './profiles.mjs';
import { findIds } from './ids.mjs';
import { loadPolicyLayers, composePolicy } from './policy.mjs';

export const PACKAGE_DIR = path.resolve(FRAMEWORK_DIR, '..');
// Two paths name the same folder (macOS /var is /private/var, Windows letter case).
const samePath = (a, b) => {
  const real = (p) => {
    try {
      return fs.realpathSync.native(path.resolve(p));
    } catch {
      return path.resolve(p);
    }
  };
  const [x, y] = [real(a), real(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};
export const HARNESSES = ['copilot', 'claude', 'opencode', 'codex', 'cursor', 'gemini'];
const ENGINE = 'node .framework/fw.mjs';

// ---------- templates ----------
function parseTemplate(file) {
  const t = readText(file);
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new FwError('E_TEMPLATE', `${file} has no front-matter`);
  return { ...(yamlParse(m[1]) || {}), body: m[2].trim(), file };
}
export function agentTemplates() {
  const dir = path.join(FRAMEWORK_DIR, 'templates', 'agents');
  return listFiles(dir, { recursive: false, filter: (f) => f.endsWith('.md') }).map(parseTemplate).sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
}
export function promptTemplates() {
  const dir = path.join(FRAMEWORK_DIR, 'templates', 'prompts');
  return listFiles(dir, { recursive: false, filter: (f) => f.endsWith('.md') }).map(parseTemplate);
}
const fm = (obj) => {
  const clean = Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)));
  return `---\n${yamlStringify(clean, { lineWidth: 0 }).trim()}\n---\n\n`;
};

export function modelsFor(cfg, tier, harness) {
  const t = cfg?.models?.tiers?.[tier] || DEFAULT_CONFIG.models.tiers[tier] || {};
  const allow = cfg?.__policy?.models?.allow || [];
  const deny = cfg?.__policy?.models?.deny || [];
  return [].concat(t[harness] || []).filter((m) => (!allow.length || allow.includes(m)) && !deny.includes(m));
}

// One agent template gives the role, its strong variant (when it escalates) and
// the files for each harness, so instructions never drift between variants.
export function agentVariants(cfg) {
  const out = [];
  for (const a of agentTemplates()) {
    const tier = cfg?.models?.roles?.[a.name] || cfg?.models?.roles?.[a.helper ? 'helpers' : a.name] || a.tier || 'standard';
    out.push({ ...a, tier });
    if (a.escalates && tier !== 'strong') out.push({ ...a, name: `${a.name}-strong`, tier: 'strong', strongOf: a.name, description: `${a.description} Strong-tier variant: pick it after a gate fails twice.`, userInvocable: true });
  }
  return out;
}

export function agentBody(a) {
  const skills = (a.skills || []).map((s) => (typeof s === 'string' ? `- \`${s}\`` : `- \`${s.name}\`: ${s.when}`)).join('\n');
  const helpers = (a.helpers || []).length ? `\n\n## Helpers you may call as subagents\n\n${a.helpers.map((h) => `- \`${h}\``).join('\n')}` : '';
  return `${a.body}${skills ? `\n\n## Your skills\n\nUse only the skill that \`fw context\` names as the next step; these are yours:\n\n${skills}` : ''}${helpers}\n`;
}

export function renderAgent(harness, a, cfg) {
  const models = modelsFor(cfg, a.tier, harness);
  const policy = cfg?.models?.policy?.[a.tier] || DEFAULT_CONFIG.models.policy[a.tier];
  const role = a.strongOf || a.name;
  if (harness === 'copilot') {
    return {
      file: `.github/agents/${a.name}.agent.md`,
      text:
        fm({
          name: a.name,
          description: a.description,
          model: models.length ? models : undefined,
          'model-policy': models.length && policy ? policy : undefined,
          // Subagents need the agent tool in VS Code; add it whenever helpers are listed.
          tools: (() => {
            const t = [].concat(a.tools?.copilot || a.tools || []);
            if (a.helpers?.length && t.length && !t.includes('agent')) t.splice(t.includes('execute') ? t.indexOf('execute') + 1 : t.length, 0, 'agent');
            return t.length ? t : undefined;
          })(),
          agents: a.helpers?.length ? a.helpers : undefined,
          'user-invocable': a.helper ? false : undefined,
          hooks: { preToolUse: [{ type: 'command', command: `${ENGINE} hook pre-tool --harness copilot --role ${role}`, timeoutSec: 10 }] },
        }) + agentBody(a),
    };
  }
  if (harness === 'claude') {
    const m = models[0];
    return { file: `.claude/agents/${a.name}.md`, text: fm({ name: a.name, description: a.description, model: m || undefined, tools: a.readOnly ? 'Read, Grep, Glob, Bash' : undefined }) + agentBody(a) };
  }
  if (harness === 'opencode') {
    return { file: `.opencode/agents/${a.name}.md`, text: fm({ description: a.description, mode: a.helper ? 'subagent' : a.name === 'conductor' ? 'primary' : 'all', model: models[0] || undefined, permission: a.readOnly ? { edit: 'deny' } : undefined }) + agentBody(a) };
  }
  if (harness === 'codex') {
    const effort = { light: 'low', standard: 'medium', strong: 'high' }[a.tier] || 'medium';
    const text = [`name = ${JSON.stringify(a.name)}`, `description = ${JSON.stringify(a.description)}`, models[0] ? `model = ${JSON.stringify(models[0])}` : null, `model_reasoning_effort = "${effort}"`, a.readOnly ? 'sandbox_mode = "read-only"' : null, `developer_instructions = """\n${agentBody(a).replace(/"""/g, '\\"\\"\\"')}\n"""`, ''].filter((l) => l !== null).join('\n');
    return { file: `.codex/agents/${a.name}.toml`, text };
  }
  return null;
}

export function renderPrompt(harness, pr) {
  if (harness === 'copilot') return { file: `.github/prompts/fw-${pr.name}.prompt.md`, text: fm({ description: pr.description, agent: pr.agent || 'agent', 'argument-hint': pr.args }) + pr.body.replace(/\$ARGUMENTS/g, '${input:args}') + '\n' };
  if (harness === 'claude') return { file: `.claude/commands/fw-${pr.name}.md`, text: fm({ description: pr.description, 'argument-hint': pr.args }) + pr.body + '\n' };
  if (harness === 'opencode') return { file: `.opencode/commands/fw-${pr.name}.md`, text: fm({ description: pr.description, agent: pr.agent && pr.agent !== 'agent' ? pr.agent : undefined }) + pr.body + '\n' };
  return null;
}

// ---------- hook files ----------
const V4_HOOKS = [
  ['sessionStart', 'session-start', 20],
  ['userPromptTransformed', 'prompt', 5],
  ['preToolUse', 'pre-tool', 10],
  ['postToolUse', 'post-tool', 15],
  ['preCompact', 'pre-compact', 20],
  ['subagentStart', 'subagent-start', 10],
  ['subagentStop', 'subagent-stop', 10],
  ['agentStop', 'stop', 20],
];
export function copilotHookFile(engine = ENGINE) {
  const hooks = {};
  for (const [ev, short, t] of V4_HOOKS) {
    const c = `${engine} hook ${short} --harness copilot`;
    hooks[ev] = [{ type: 'command', command: c, bash: c, powershell: c, cwd: '.', timeoutSec: t }];
  }
  return { version: 1, hooks };
}
export function claudeHooks(engine = 'node "${CLAUDE_PROJECT_DIR}/.framework/fw.mjs"') {
  const h = (ev, short, matcher, timeout) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: `${engine} hook ${short} --harness claude`, timeout }] });
  return { SessionStart: [h('SessionStart', 'session-start', null, 20)], UserPromptSubmit: [h('UserPromptSubmit', 'prompt', null, 5)], PreToolUse: [h('PreToolUse', 'pre-tool', '.*', 10)], PostToolUse: [h('PostToolUse', 'post-tool', '.*', 15)], PreCompact: [h('PreCompact', 'pre-compact', null, 20)], SubagentStop: [h('SubagentStop', 'subagent-stop', null, 10)], Stop: [h('Stop', 'stop', null, 20)], SessionEnd: [h('SessionEnd', 'session-end', null, 10)] };
}
export function codexHooks(engine = ENGINE) {
  const h = (short, matcher) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: `${engine} hook ${short} --harness codex`, timeout: 30 }] }];
  return { hooks: { SessionStart: h('session-start'), UserPromptSubmit: h('prompt'), PreToolUse: h('pre-tool', '.*'), PostToolUse: h('post-tool', '.*'), Stop: h('stop'), SessionEnd: h('session-end') } };
}
export function cursorHooks(engine = ENGINE) {
  const e = (ev) => [{ command: `${engine} hook ${ev} --harness cursor` }];
  return { version: 1, hooks: { sessionStart: e('sessionStart'), beforeSubmitPrompt: e('beforeSubmitPrompt'), beforeShellExecution: e('beforeShellExecution'), beforeMCPExecution: e('beforeMCPExecution'), beforeReadFile: e('beforeReadFile'), afterFileEdit: e('afterFileEdit'), stop: e('stop') } };
}
export function geminiHooks(engine = ENGINE) {
  const e = (ev, matcher) => [{ ...(matcher ? { matcher } : {}), hooks: [{ name: `fw-${ev}`, type: 'command', command: `${engine} hook ${ev} --harness gemini`, timeout: 30000 }] }];
  return { hooks: { SessionStart: e('SessionStart'), BeforeAgent: e('BeforeAgent'), BeforeTool: e('BeforeTool', '.*'), AfterTool: e('AfterTool', '.*'), AfterAgent: e('AfterAgent'), SessionEnd: e('SessionEnd') } };
}

function mergeJsonFile(file, patch) {
  let cur = {};
  if (exists(file)) {
    try {
      cur = JSON.parse(readText(file));
    } catch {
      throw new FwError('E_CONFIG', `${file} is not valid JSON; fix it before installing`);
    }
  }
  const merge = (a, b) => {
    const o = { ...a };
    for (const [k, v] of Object.entries(b)) {
      if (isObj(v) && isObj(a[k])) o[k] = merge(a[k], v);
      else if (Array.isArray(v) && Array.isArray(a[k])) o[k] = [...a[k].filter((x) => !JSON.stringify(x).includes('fw.mjs') && !JSON.stringify(x).includes('fw hook')), ...v];
      else o[k] = v;
    }
    return o;
  };
  atomicWrite(file, JSON.stringify(merge(cur, patch), null, 2) + '\n');
}

const MARK_START = '<!-- fw:start (managed by fw install; edit outside these markers) -->';
const MARK_END = '<!-- fw:end -->';
export function managedBlock(file, content) {
  const cur = exists(file) ? readText(file) : '';
  const block = `${MARK_START}\n${content.trim()}\n${MARK_END}`;
  const rx = new RegExp(`${MARK_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${MARK_END}`);
  atomicWrite(file, cur.includes(MARK_START) ? cur.replace(rx, block) : `${cur.trim() ? cur.trimEnd() + '\n\n' : ''}${block}\n`);
}

// Skills: one copy per harness set, chosen to avoid duplicates where possible.
// Copilot reads .github/skills, .claude/skills and .agents/skills; Claude Code
// reads .claude/skills; OpenCode reads .opencode/skills, .claude/skills and
// .agents/skills; Codex reads .agents/skills.
export function skillDirsFor(harnesses) {
  const h = new Set(harnesses);
  const dirs = [];
  if (h.has('claude')) dirs.push('.claude/skills');
  if (h.has('codex')) dirs.push('.agents/skills');
  if (!dirs.length && (h.has('opencode') || h.has('gemini') || h.has('cursor'))) dirs.push('.agents/skills');
  if (!dirs.length) dirs.push('.github/skills');
  if (h.has('cursor')) dirs.push('.cursor/skills');
  return [...new Set(dirs)];
}

// ---------- generation (also used by scripts/build.mjs for package/) ----------
export function generateHarnessFiles(root, { cfg, harnesses }) {
  const written = [];
  const put = (rel, text) => {
    atomicWrite(path.join(root, rel), text);
    written.push(rel);
  };
  const agents = agentVariants(cfg);
  const prompts = promptTemplates();
  for (const h of harnesses) {
    for (const a of agents) {
      const r = renderAgent(h, a, cfg);
      if (r) put(r.file, r.text);
    }
    for (const pr of prompts) {
      const r = renderPrompt(h, pr);
      if (r) put(r.file, r.text);
    }
    if (h === 'copilot') put('.github/hooks/fw.json', JSON.stringify(copilotHookFile(), null, 2) + '\n');
    if (h === 'claude') {
      mergeJsonFile(path.join(root, '.claude', 'settings.json'), { hooks: claudeHooks() });
      written.push('.claude/settings.json');
    }
    if (h === 'codex') {
      mergeJsonFile(path.join(root, '.codex', 'hooks.json'), codexHooks());
      written.push('.codex/hooks.json');
    }
    if (h === 'opencode') put('.opencode/plugins/fw.js', readText(path.join(FRAMEWORK_DIR, 'adapters', 'opencode-plugin.mjs')).replace('__FW_ENGINE__', '../../.framework/lib'));
    if (h === 'cursor') {
      mergeJsonFile(path.join(root, '.cursor', 'hooks.json'), cursorHooks());
      written.push('.cursor/hooks.json');
    }
    if (h === 'gemini') {
      const ext = '.gemini/extensions/fw';
      put(`${ext}/gemini-extension.json`, JSON.stringify({ name: 'fw', version: VERSION, description: 'AI SDLC Framework v4 hub', contextFileName: 'GEMINI.md' }, null, 2) + '\n');
      put(`${ext}/GEMINI.md`, '@../../../AGENTS.md\n');
      put(`${ext}/hooks/hooks.json`, JSON.stringify(geminiHooks(), null, 2) + '\n');
    }
  }
  return written;
}

// ---------- MCP registration (capabilities.mcp and policy runtime.mcp) ----------
// Each tool reads its own file; fw adds or removes only its "fw" entry and leaves
// every other server alone. The server is `node .framework/fw.mjs mcp`, started
// from the hub root (the folder you open in the tool).
const MCP_ARGS = ['.framework/fw.mjs', 'mcp'];
const TOML_START = '# fw:start (managed by fw install; edit outside these markers)';
const TOML_END = '# fw:end';
function editJson(file, fn) {
  let cur = {};
  if (exists(file)) {
    try {
      cur = JSON.parse(readText(file));
    } catch {
      throw new FwError('E_CONFIG', `${file} is not valid JSON; fix it before installing`);
    }
  } else if (fn.skipMissing) return false;
  const next = fn(cur);
  if (next === null) return false;
  atomicWrite(file, JSON.stringify(next, null, 2) + '\n');
  return true;
}
function setServer(file, key, entry) {
  const f = (cur) => {
    const servers = { ...(cur[key] || {}) };
    if (entry) servers.fw = entry;
    else if ('fw' in servers) delete servers.fw;
    else return null;
    const out = { ...cur, [key]: servers };
    if (!Object.keys(servers).length) delete out[key];
    return out;
  };
  f.skipMissing = !entry;
  return editJson(file, f);
}
export function mcpTargets(harnesses) {
  const h = new Set(harnesses);
  const t = [];
  // Portable format: Claude Code and VS Code read .mcp.json at the workspace root.
  if (h.has('claude') || h.has('copilot')) t.push({ file: '.mcp.json', kind: 'json', key: 'mcpServers', entry: { type: 'stdio', command: 'node', args: MCP_ARGS } });
  if (h.has('cursor')) t.push({ file: '.cursor/mcp.json', kind: 'json', key: 'mcpServers', entry: { command: 'node', args: MCP_ARGS } });
  if (h.has('gemini')) t.push({ file: '.gemini/settings.json', kind: 'json', key: 'mcpServers', entry: { command: 'node', args: MCP_ARGS } });
  if (h.has('opencode')) t.push({ file: 'opencode.json', kind: 'json', key: 'mcp', entry: { type: 'local', command: ['node', ...MCP_ARGS], enabled: true } });
  // Codex reads project MCP servers from .codex/config.toml in trusted projects.
  if (h.has('codex')) t.push({ file: '.codex/config.toml', kind: 'toml', text: `[mcp_servers.fw]\ncommand = "node"\nargs = [${MCP_ARGS.map((a) => JSON.stringify(a)).join(', ')}]` });
  return t;
}
export function registerMcp(root, harnesses, on) {
  const changed = [];
  const all = mcpTargets(HARNESSES);
  const wanted = new Set(on ? mcpTargets(harnesses).map((t) => t.file) : []);
  for (const t of all) {
    const file = path.join(root, t.file);
    const want = wanted.has(t.file);
    if (t.kind === 'json') {
      if (setServer(file, t.key, want ? t.entry : null)) changed.push(`${want ? '+' : '-'}${t.file}`);
    } else {
      const cur = exists(file) ? readText(file) : '';
      const rx = new RegExp(`\\n?${TOML_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_END}\\n?`);
      const stripped = cur.replace(rx, '\n').replace(/^\n+/, '');
      const next = want ? `${stripped.trimEnd() ? stripped.trimEnd() + '\n\n' : ''}${TOML_START}\n${t.text}\n${TOML_END}\n` : stripped;
      if (next !== cur && (want || exists(file))) {
        atomicWrite(file, next);
        changed.push(`${want ? '+' : '-'}${t.file}`);
      }
    }
  }
  return { on, files: [...wanted], changed };
}

export function writeAgents(root, { cfg, harnesses }) {
  const list = (harnesses?.length ? harnesses : cfg?.harnesses || ['copilot']).filter((h) => HARNESSES.includes(h));
  return { harnesses: list, written: generateHarnessFiles(root, { cfg, harnesses: list }).filter((f) => f.includes('agents')) };
}

// ---------- managed files and the lock ----------
function managedSources(harnesses, base = PACKAGE_DIR) {
  const files = [];
  const add = (rel) => {
    const abs = path.join(base, rel);
    if (!exists(abs)) return;
    if (fs.statSync(abs).isDirectory()) for (const f of listFiles(abs, { filter: (x) => !x.includes(`${path.sep}node_modules${path.sep}`) && !x.endsWith('framework.lock') })) files.push(toPosix(path.relative(base, f)));
    else files.push(rel);
  };
  add('.framework');
  add('.githooks');
  add('AGENTS.md');
  if (harnesses.includes('copilot')) add('.github/copilot-instructions.md'), add('.github/instructions');
  if (harnesses.includes('claude')) add('CLAUDE.md');
  return files;
}

function lockFile(root) {
  return path.join(root, '.framework', 'framework.lock');
}
// Where a hub's managed files are installed: the hub, or the central spec repo
// above it for a project under projects/<key>/.
export function installRoot(root) {
  return exists(lockFile(root)) ? root : engineRoot(root) || root;
}
export function readLock(root) {
  try {
    return readJson(lockFile(installRoot(root)));
  } catch {
    return null;
  }
}
export function managedDrift(root) {
  root = installRoot(root);
  const lock = readLock(root);
  if (!lock) throw new FwError('E_NO_LOCK', 'no framework.lock');
  const changed = [];
  const missing = [];
  for (const [rel, h] of Object.entries(lock.files || {})) {
    const abs = path.join(root, rel);
    if (!exists(abs)) missing.push(rel);
    else if (sha256(readText(abs)) !== h) changed.push(rel);
  }
  return { version: lock.version, changed, missing };
}

function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function writeLauncher() {
  const home = os.homedir();
  const dir = path.join(home, '.fw', 'bin');
  ensureDir(dir);
  const js = readText(path.join(FRAMEWORK_DIR, 'launcher', 'fw.cjs')).replace("path.resolve(__dirname, '..', 'fw.mjs')", JSON.stringify(path.join(FRAMEWORK_DIR, 'fw.mjs')));
  atomicWrite(path.join(dir, 'fw.cjs'), js);
  atomicWrite(path.join(dir, 'fw'), `#!/bin/sh\nexec node "$(dirname "$0")/fw.cjs" "$@"\n`);
  try {
    fs.chmodSync(path.join(dir, 'fw'), 0o755);
  } catch {
    /* windows */
  }
  atomicWrite(path.join(dir, 'fw.cmd'), `@echo off\r\nnode "%~dp0fw.cjs" %*\r\n`);
  const onPath = (process.env.PATH || '').split(path.delimiter).some((p) => path.resolve(p) === path.resolve(dir));
  return { dir, onPath, hint: onPath ? null : process.platform === 'win32' ? `add ${dir} to your user PATH (Settings > Environment variables), then open a new terminal` : `add 'export PATH="$HOME/.fw/bin:$PATH"' to your shell profile` };
}

// ---------- overlays ----------
// project/overlays/<path of a managed Markdown file> is appended to that file in a
// marked block on every install and upgrade, so a project can add to an agent, a
// skill, an instruction file or AGENTS.md without editing the managed copy.
const OVERLAY_RE = /\n*<!-- fw:overlay begin [^\n]*-->\n[\s\S]*?<!-- fw:overlay end -->\n?/g;
export function stripOverlays(text) {
  return text.replace(OVERLAY_RE, '\n');
}
function applyOverlays(root, files) {
  const dir = path.join(root, 'project', 'overlays');
  const out = [];
  if (!exists(dir)) return out;
  for (const f of listFiles(dir, { hidden: true })) {
    const rel = toPosix(path.relative(dir, f));
    if (rel === 'README.md') continue;
    const target = path.join(root, rel);
    if (!files[rel] || !exists(target) || !rel.endsWith('.md')) {
      out.push({ overlay: `project/overlays/${rel}`, skipped: 'no managed Markdown file at that path' });
      continue;
    }
    const base = stripOverlays(readText(target)).replace(/\s+$/, '');
    atomicWrite(target, `${base}\n\n<!-- fw:overlay begin project/overlays/${rel} -->\n${readText(f).trim()}\n<!-- fw:overlay end -->\n`);
    files[rel] = sha256(readText(target));
    out.push({ overlay: `project/overlays/${rel}`, file: rel });
  }
  return out;
}

export function install(target = '.', flags = {}) {
  let root = path.resolve(target);
  // A project of a central spec repo shares the installation at the repo root.
  let redirected;
  if (isHub(root) && !exists(path.join(root, '.framework'))) {
    const fed = loadConfig(root).federation || {};
    const er = engineRoot(path.dirname(root));
    if (fed.role === 'child' && er && fed.parent?.path && path.resolve(root, fed.parent.path) === er) {
      redirected = root;
      root = er;
    }
  }
  ensureDir(root);
  const harnesses = String(flags.harness || '').split(',').map((s) => s.trim()).filter(Boolean);
  const cfg = isHub(root) ? loadConfig(root) : DEFAULT_CONFIG;
  const list = (harnesses.length ? harnesses : cfg.harnesses?.length ? cfg.harnesses : ['copilot']).filter(Boolean);
  for (const h of list) if (!HARNESSES.includes(h)) throw new FwError('E_INPUT', `unknown harness "${h}"; use ${HARNESSES.join(', ')}`);
  // Run from the hub's own engine, install regenerates: agents, prompts and hooks
  // from this hub's settings, overlays and the lock. Managed files stay as they are.
  const self = samePath(root, PACKAGE_DIR);
  if (self && !isHub(root)) throw new FwError('E_INPUT', 'that is the framework package itself; install into a spec repo (hub) folder');
  const files = {};
  const previous = self ? readLock(root) : null;
  // Files an upgrade merged (or kept because of a conflict) are not overwritten.
  const keep = flags.keep instanceof Set ? flags.keep : new Set();
  const removed = [];
  const obsoleteSkills = [];
  if (self) {
    const generated = new Set(generateHarnessFilesList(list));
    const wanted = skillDirsFor(list);
    const skillDirOf = (rel) => ['.github/skills', '.claude/skills', '.agents/skills', '.opencode/skills'].find((d) => rel.startsWith(d + '/'));
    for (const [rel, h] of Object.entries(previous?.files || {})) {
      const abs = path.join(root, rel);
      if (generated.has(rel) || !exists(abs)) continue;
      const sd = skillDirOf(rel);
      if (sd && !wanted.includes(sd) && sha256(readText(abs)) === h) obsoleteSkills.push(rel);
      else files[rel] = sha256(readText(abs));
    }
  }
  // 1. Managed files from the package.
  for (const rel of self ? [] : managedSources(list)) {
    const from = path.join(PACKAGE_DIR, rel);
    const to = path.join(root, rel);
    ensureDir(path.dirname(to));
    if (!(keep.has(rel) && exists(to))) fs.copyFileSync(from, to);
    files[rel] = sha256(readText(to));
  }
  // 2. Skills, once per harness set.
  // From the hub's own engine, a newly added harness gets its skills from a skill
  // folder already installed here.
  const installedSkills = self ? ['.github/skills', '.claude/skills', '.agents/skills', '.opencode/skills'].find((d) => exists(path.join(root, d, 'dev-implement-slice', 'SKILL.md'))) : null;
  const skillSrc = self ? (installedSkills ? path.join(root, installedSkills) : null) : path.join(PACKAGE_DIR, '.github', 'skills');
  for (const dest of skillSrc ? skillDirsFor(list).filter((d) => !self || d !== installedSkills) : []) {
    for (const f of listFiles(skillSrc)) {
      const rel = toPosix(path.join(dest, path.relative(skillSrc, f)));
      const to = path.join(root, rel);
      ensureDir(path.dirname(to));
      if (!(keep.has(rel) && exists(to))) fs.copyFileSync(f, to);
      files[rel] = sha256(readText(to));
    }
  }
  // 2b. A skill folder the new harness set no longer needs is removed when unchanged,
  // after the new folders are filled, so no harness sees a skill twice.
  for (const rel of obsoleteSkills) {
    fs.unlinkSync(path.join(root, rel));
    removed.push(rel);
    let d = path.dirname(path.join(root, rel));
    while (d.startsWith(root) && d !== root && fs.readdirSync(d).length === 0) {
      fs.rmdirSync(d);
      d = path.dirname(d);
    }
  }
  // 3. Agents, prompts and hooks per harness, from templates and this hub's tiers.
  for (const rel of generateHarnessFiles(root, { cfg, harnesses: list })) if (!/settings\.json$|hooks\.json$/.test(rel) || rel.includes('.gemini')) files[rel] = sha256(readText(path.join(root, rel)));
  // 3b. Project overlays on top of managed Markdown files.
  const overlays = applyOverlays(root, files);
  // 3c. MCP registration for the tools in use, unless switched off or forbidden.
  const mcpOn = cfg.capabilities?.mcp !== false && composePolicy(loadPolicyLayers({ root: isHub(root) ? root : null })).runtime?.mcp !== false;
  const mcp = registerMcp(root, list, mcpOn);
  // 4. Lock, git settings, ignore and attributes.
  const lock = { framework: 'ai-sdlc-framework', version: VERSION, schema: SCHEMA, installedAt: nowIso(), source: flags.source || toPosix(PACKAGE_DIR), harnesses: list, files };
  // A harness list given on the command line becomes the hub's list.
  if (harnesses.length && isHub(root)) {
    const cfgFile = path.join(root, 'project', 'fw.config.json');
    const raw = readJson(cfgFile);
    if (JSON.stringify(raw.harnesses) !== JSON.stringify(list)) atomicWrite(cfgFile, JSON.stringify({ ...raw, harnesses: list }, null, 2) + '\n');
  }
  atomicWrite(lockFile(root), JSON.stringify(lock, null, 2) + '\n');
  ensureLines(path.join(root, '.gitignore'), ['.fw-cache/', '.env', 'project/policy.local.yaml']);
  ensureLines(path.join(root, '.gitattributes'), ['memory/spec/**/*.md merge=fw', 'memory/knowledge/**/*.md merge=fw', 'memory/ledger/**/*.jsonl merge=union', '.framework/** linguist-vendored']);
  const out = { installed: root, version: VERSION, harnesses: list, managedFiles: Object.keys(files).length, skillDirs: skillDirsFor(list), overlays, mcp: mcp.on ? mcp.files : 'off', ...(removed.length ? { removed: removed.length } : {}), ...(redirected ? { redirect: `${toPosix(path.relative(root, redirected))} is a project of this central spec repo; the framework is installed once, here` } : {}) };
  if (exists(path.join(root, '.git'))) {
    git(root, ['config', 'core.hooksPath', '.githooks']);
    git(root, ['config', 'merge.fw.name', 'fw memory merge']);
    git(root, ['config', 'merge.fw.driver', 'node .framework/fw.mjs merge-driver %O %A %B %P']);
    out.git = 'core.hooksPath=.githooks, merge driver fw';
  } else out.git = 'not a git repository yet: run git init, then fw install again to set hooks and the merge driver';
  if (flags.launcher !== false && flags.launcher !== 'false') out.launcher = writeLauncher();
  if (flags.userHooks) {
    const f = path.join(os.homedir(), '.copilot', 'hooks', 'fw.json');
    atomicWrite(f, JSON.stringify(copilotHookFile('fw'), null, 2) + '\n');
    out.userHooks = f;
  }
  if (list.includes('claude') && list.includes('codex')) out.note = 'Claude Code and Codex read different skill folders, so skills are in both .claude/skills and .agents/skills; Copilot and OpenCode list both copies.';
  return out;
}

function ensureLines(file, lines) {
  const cur = exists(file) ? readText(file) : '';
  const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()));
  const add = lines.filter((l) => !have.has(l));
  if (add.length) atomicWrite(file, `${cur.trimEnd()}${cur.trim() ? '\n' : ''}${add.join('\n')}\n`);
}

// ---------- upgrade ----------
// fw upgrade --from <framework repo or package dir> [--dry-run]
export function upgrade(cwd, flags = {}) {
  const found = findRoot(cwd);
  if (!found) throw new FwError('E_NO_PROJECT', 'run fw upgrade inside a hub');
  const root = installRoot(found.root);
  const lock = readLock(root);
  if (!lock) throw new FwError('E_NO_LOCK', 'no .framework/framework.lock: install first (fw install)');
  if (!flags.from) throw new FwError('E_INPUT', 'fw upgrade --from <path to the new framework release (repo or its package/ folder)>');
  const fromRoot = path.resolve(flags.from);
  const pkg = exists(path.join(fromRoot, 'package', '.framework')) ? path.join(fromRoot, 'package') : fromRoot;
  if (!exists(path.join(pkg, '.framework', 'fw.mjs'))) throw new FwError('E_INPUT', `${flags.from} is not a framework release (no package/.framework/fw.mjs)`);
  // The new release's own engine performs the upgrade, so its templates generate
  // the agents, prompts and hooks.
  // FW_UPGRADE_HANDOVER stops a second hand-over whatever the paths look like.
  if (!samePath(PACKAGE_DIR, pkg) && !process.env.FW_UPGRADE_HANDOVER) {
    const args = [path.join(pkg, '.framework', 'fw.mjs'), 'upgrade', '--from', fromRoot, '--json', ...(flags.dryRun ? ['--dry-run'] : [])];
    const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env: { ...process.env, FW_UPGRADE_HANDOVER: '1' } });
    if (r.status !== 0) throw new FwError('E_UPGRADE', `the new engine refused the upgrade: ${(r.stderr || r.stdout).trim().slice(0, 600)}`);
    return JSON.parse(r.stdout);
  }
  const repoRoot = path.basename(pkg) === 'package' ? path.dirname(pkg) : null;
  const harnesses = lock.harnesses?.length ? lock.harnesses : ['copilot'];
  // Every managed source file in the new release, by its path in the hub.
  const sources = new Map();
  for (const rel of managedSources(harnesses, pkg)) sources.set(rel, rel);
  const skillSrc = path.join(pkg, '.github', 'skills');
  for (const dest of skillDirsFor(harnesses)) for (const f of listFiles(skillSrc)) sources.set(toPosix(path.join(dest, path.relative(skillSrc, f))), toPosix(path.relative(pkg, f)));
  const plan = [];
  for (const [rel, pkgRel] of sources) {
    const local = path.join(root, rel);
    const newText = readText(path.join(pkg, pkgRel));
    if (!exists(local)) {
      plan.push({ file: rel, action: 'add', src: pkgRel });
      continue;
    }
    const raw = readText(local);
    const cur = stripOverlays(raw);
    if (cur === newText || cur.replace(/\s+$/, '') === newText.replace(/\s+$/, '')) continue;
    const edited = lock.files?.[rel] && sha256(raw) !== lock.files[rel];
    if (!edited) {
      plan.push({ file: rel, action: 'replace', src: pkgRel });
      continue;
    }
    let base = null;
    if (repoRoot) {
      const g = git(repoRoot, ['show', `v${lock.version}:package/${pkgRel}`]);
      if (g.ok) base = g.out + '\n';
    }
    plan.push(base ? { file: rel, action: 'merge', src: pkgRel, base, ours: cur, note: 'local edit merged three-way' } : { file: rel, action: 'conflict', src: pkgRel, note: `local edit and no v${lock.version} tag to merge against: kept yours, wrote the new version beside it as .fw-new` });
  }
  // Files the old release managed: removed when the new one dropped them
  // (kept when edited); generated files edited in place are saved before regeneration.
  const generated = new Set(generateHarnessFilesList(harnesses));
  for (const rel of Object.keys(lock.files || {})) {
    if (sources.has(rel) || !exists(path.join(root, rel))) continue;
    const edited = sha256(readText(path.join(root, rel))) !== lock.files[rel];
    if (generated.has(rel)) {
      if (edited) plan.push({ file: rel, action: 'regenerate', note: `edited in place: your version is saved as ${rel}.fw-old; move the change into project/overlays/${rel}` });
    } else plan.push(edited ? { file: rel, action: 'keep', note: 'no longer part of the framework, but edited here: kept' } : { file: rel, action: 'remove' });
  }
  const newVersion = (readText(path.join(pkg, '.framework', 'lib', 'config.mjs')).match(/VERSION = '([^']+)'/) || [])[1] || 'unknown';
  const report = { from: lock.version, to: newVersion, plan: plan.map(({ base, ours, src, ...x }) => x) };
  if (flags.dryRun) return report;
  if (exists(path.join(root, '.git'))) {
    const br = `fw-upgrade-${newVersion}`;
    const g = git(root, ['checkout', '-b', br]);
    report.branch = g.ok ? br : `could not create branch (${g.err})`;
  }
  const keep = new Set();
  for (const s of plan) {
    const local = path.join(root, s.file);
    if (s.action === 'add' || s.action === 'replace') {
      ensureDir(path.dirname(local));
      fs.copyFileSync(path.join(pkg, s.src), local);
    } else if (s.action === 'remove') fs.unlinkSync(local);
    else if (s.action === 'regenerate') fs.copyFileSync(local, `${local}.fw-old`);
    else if (s.action === 'merge') {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-upgrade-'));
      atomicWrite(path.join(tmp, 'base'), s.base);
      atomicWrite(path.join(tmp, 'ours'), s.ours);
      const r = spawnSync('git', ['merge-file', '-p', path.join(tmp, 'ours'), path.join(tmp, 'base'), path.join(pkg, s.src)], { encoding: 'utf8' });
      atomicWrite(local, r.stdout);
      if (r.status > 0) s.conflicts = r.status;
      fs.rmSync(tmp, { recursive: true, force: true });
      keep.add(s.file);
    } else if (s.action === 'conflict') {
      fs.copyFileSync(path.join(pkg, s.src), `${local}.fw-new`);
      keep.add(s.file);
    } else if (s.action === 'keep') keep.add(s.file);
  }
  // Migrations: each module under .framework/migrations exports { from, to, up(root, { dryRun }) }.
  const migDir = path.join(root, '.framework', 'migrations');
  report.migrations = [];
  for (const f of exists(migDir) ? listFiles(migDir, { recursive: false, filter: (x) => x.endsWith('.mjs') }).sort() : []) report.migrations.push(path.basename(f));
  const relock = install(root, { harness: harnesses.join(','), launcher: false, source: toPosix(pkg), keep });
  report.relocked = relock.managedFiles;
  report.overlays = relock.overlays;
  report.conflicts = plan.filter((s) => s.conflicts || s.action === 'conflict').map((s) => s.file);
  const rep = path.join(root, '.fw-cache', 'out', `upgrade-${newVersion}.md`);
  atomicWrite(rep, `# Framework upgrade ${lock.version} → ${newVersion}\n\n${plan.map((s) => `- ${s.action} ${s.file}${s.note ? ` — ${s.note}` : ''}${s.conflicts ? ' (conflict markers left)' : ''}`).join('\n')}\n`);
  report.report = rep;
  return report;
}

// The paths generateHarnessFiles writes, without writing them.
function generateHarnessFilesList(harnesses) {
  const out = [];
  const cfg = DEFAULT_CONFIG;
  for (const h of harnesses) {
    for (const a of agentVariants(cfg)) {
      const r = renderAgent(h, a, cfg);
      if (r) out.push(r.file);
    }
    for (const pr of promptTemplates()) {
      const r = renderPrompt(h, pr);
      if (r) out.push(r.file);
    }
  }
  return out.concat(['.github/hooks/fw.json', '.opencode/plugins/fw.js']);
}

// ---------- init ----------
const WIZARD = [
  ['key', 'Project key (short, upper case, e.g. SHOP)', 'PROJ'],
  ['name', 'Project name', null],
  ['documents', 'Document set (ieee, frs-srs-sdd-sts, iso-29148, v-model, lean, canonical, or your own from project/profiles/documents)', 'ieee'],
  ['methodology', 'Methodology (kanban, scrum, scrumban, xp, waterfall, shape-up)', 'kanban'],
  ['team', 'Team shape (solo, single-team, multi-team)', 'solo'],
  ['topology', 'Topology (single-repo, monorepo, hub-and-spokes, multi-repo, central for several projects in one spec repo, federated)', 'single-repo'],
  ['repos', 'Code repos as component=folder, comma separated (e.g. frontend=../shop-frontend,backend=../shop-backend); empty for none', ''],
  ['harness', 'Agent harnesses (copilot, claude, opencode, codex, cursor, gemini)', 'copilot'],
  ['owner', 'Your name as owner and approver', os.userInfo().username],
  ['tools', 'Outside tools to connect, comma separated (bamboo, jenkins, github, gitlab, azure-devops, bitbucket-server, sonarqube, jira, polarion, confluence); empty for none', ''],
];

// Settings the wizard asks for each chosen tool, and the deliverable it adds.
// Token names are never asked: they follow <TOOL>_TOKEN and their values go to .env.
const TOOL_QUESTIONS = {
  bamboo: [['baseUrl', 'Bamboo server URL']],
  jenkins: [['baseUrl', 'Jenkins URL']],
  github: [['repo', 'GitHub repository (owner/name)'], ['apiUrl', 'GitHub API URL (Enter for github.com; GitHub Enterprise: https://<host>/api/v3)']],
  gitlab: [['baseUrl', 'GitLab URL'], ['projectId', 'GitLab project ID or path']],
  'azure-devops': [['org', 'Azure DevOps organisation'], ['project', 'Azure DevOps project']],
  'bitbucket-server': [['baseUrl', 'Bitbucket Server / Data Center URL']],
  sonarqube: [['baseUrl', 'SonarQube URL']],
  jira: [['baseUrl', 'Jira URL'], ['projectKey', 'Jira project key']],
  polarion: [['baseUrl', 'Polarion URL (ending in /polarion)'], ['projectId', 'Polarion project ID']],
  confluence: [['baseUrl', 'Confluence URL'], ['space', 'Confluence space key']],
};
const TOOL_ENVS = { jenkins: ['userEnv', 'tokenEnv'] };
const EVIDENCE_TOOLS = ['bamboo', 'jenkins', 'github', 'gitlab', 'azure-devops', 'sonarqube'];
const STATUS_TOOLS = ['bitbucket-server', 'github', 'gitlab'];
const TOOL_DELIVERABLES = {
  jira: { stories: { connector: 'jira', mapping: 'jira/story', types: ['requirement'], per: 'slice', states: ['specified', 'designed', 'built'] } },
  github: { issues: { connector: 'github', mapping: 'github/issue', types: ['requirement'] } },
  gitlab: { issues: { connector: 'gitlab', mapping: 'gitlab/issue', types: ['requirement'] } },
  'azure-devops': { 'user-stories': { connector: 'azure-devops', mapping: 'azure-devops/user-story', types: ['requirement'] } },
};
const POLARION_DELIVERABLES = {
  'polarion-features': { connector: 'polarion', mapping: 'polarion/feature', types: ['feature'], draftState: 'draft' },
  'polarion-requirements': { connector: 'polarion', mapping: 'polarion/requirement', types: ['requirement'], draftState: 'draft' },
  'polarion-design': { connector: 'polarion', mapping: 'polarion/design', types: ['design', 'decision'], when: 'designImpact', draftState: 'draft' },
  'polarion-tests': { connector: 'polarion', mapping: 'polarion/test-case', types: ['test'], draftState: 'draft' },
};

// Connector settings for the chosen tools: asked when interactive, else taken from
// flags such as --jira-base-url, and left out when not given (fw doctor reports them).
async function toolSettings(tools, { interactive, rl, flags, way }) {
  const connectors = {};
  const deliverables = {};
  const evidence = { sources: [] };
  for (const tool of tools) {
    if (!TOOL_QUESTIONS[tool]) throw new FwError('E_INPUT', `unknown tool "${tool}". Known: ${Object.keys(TOOL_QUESTIONS).join(', ')}; add your own later as project/connectors/<name>.mjs`);
    const up = tool.toUpperCase().replace(/-/g, '_');
    const c = {};
    for (const env of TOOL_ENVS[tool] || ['tokenEnv']) c[env] = `${up}_${env.replace(/Env$/, '').toUpperCase()}`;
    for (const [key, q] of TOOL_QUESTIONS[tool]) {
      const flag = flags[(tool + '-' + key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())).replace(/-([a-z])/g, (_, x) => x.toUpperCase())];
      const v = interactive ? (await rl.question(`${q}${flag ? ` [${flag}]` : ''}: `)).trim() || flag : flag;
      if (v) c[key] = String(v).replace(/\/+$/, '');
    }
    connectors[tool] = c;
    if (EVIDENCE_TOOLS.includes(tool)) evidence.sources.push({ connector: tool });
    if (STATUS_TOOLS.includes(tool) && !evidence.status) evidence.status = tool;
    Object.assign(deliverables, TOOL_DELIVERABLES[tool] || {});
    if (tool === 'polarion') Object.assign(deliverables, POLARION_DELIVERABLES);
  }
  return { connectors, deliverables, evidence };
}

export async function init(dir = '.', flags = {}) {
  const root = path.resolve(dir);
  ensureDir(root);
  const P = mkPaths(root);
  if (exists(P.config) && !flags.force) throw new FwError('E_EXISTS', `${P.config} exists (use --force to rewrite it)`);
  const answers = {};
  const interactive = process.stdin.isTTY && !flags.yes;
  let rl;
  if (interactive) rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for (const [k, q, d] of WIZARD) {
    const def = flags[k] ?? (k === 'name' ? path.basename(root).replace(/-specs?$/, '') : d);
    answers[k] = interactive ? (await rl.question(`${q}${def ? ` [${def}]` : ''}: `)).trim() || def : def;
  }
  for (const k of KINDS) if (answers[k] && !listProfiles(k, P.profiles).includes(answers[k])) throw new FwError('E_PROFILE', `unknown ${k} profile "${answers[k]}". Available: ${listProfiles(k, P.profiles).join(', ')}`);
  const repos = String(answers.repos || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [component, folder] = s.split('=');
      return { component: component.trim(), folder: (folder || `../${component}`).trim(), evidence: {} };
    });
  const tools = String(answers.tools || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const integ = await toolSettings(tools, { interactive, rl, flags, way: { documents: answers.documents } });
  const template = JSON.parse(readText(path.join(FRAMEWORK_DIR, 'templates', 'hub', 'fw.config.json')));
  const cfg = deepMerge(template, {
    connectors: integ.connectors,
    deliverables: integ.deliverables,
    ...(integ.evidence.sources.length || integ.evidence.status ? { evidence: integ.evidence } : {}),
    schema: SCHEMA,
    project: { key: String(answers.key).toUpperCase().replace(/[^A-Z0-9]/g, ''), name: answers.name, defaultArea: String(answers.key).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) },
    way: { documents: answers.documents, methodology: answers.methodology, team: answers.team, topology: answers.topology },
    repos,
    people: answers.owner ? { [answers.owner]: { roles: ['owner', 'architect', 'product-owner'] } } : {},
    harnesses: String(answers.harness).split(',').map((s) => s.trim()).filter(Boolean),
  });
  cfg.repos = repos;
  if (cfg.way.topology === 'central') {
    cfg.federation = { role: 'parent', children: [] };
    cfg.central = { projectsDir: 'projects' };
  }
  atomicWrite(P.config, JSON.stringify(cfg, null, 2) + '\n');
  if (cfg.way.topology === 'central' && !exists(path.join(root, 'projects', 'README.md'))) atomicWrite(path.join(root, 'projects', 'README.md'), `# Projects\n\nOne folder per project, created with \`fw project new <KEY>\`. Each has its own \`project/\` settings and \`memory/\`; all share the framework installed at the repository root, its policy and its profiles. The root's own \`memory/\` holds knowledge, rules and the glossary shared by every project.\n`);
  // Owned skeleton: memory folders with a README each, project folders, prototypes.
  const sk = path.join(FRAMEWORK_DIR, 'templates', 'hub', 'skeleton');
  for (const f of listFiles(sk)) {
    const rel = path.relative(sk, f);
    const to = path.join(root, rel);
    if (!exists(to)) {
      ensureDir(path.dirname(to));
      fs.copyFileSync(f, to);
    }
  }
  if (!exists(P.policy)) fs.copyFileSync(path.join(FRAMEWORK_DIR, 'templates', 'hub', 'policy.yaml'), P.policy);
  // Workspace file: hub first, then every code repo.
  const ws = path.join(root, `${cfg.project.key.toLowerCase()}.code-workspace`);
  if (!exists(ws)) atomicWrite(ws, JSON.stringify({ folders: [{ path: '.', name: `${cfg.project.name} (hub)` }, ...repos.map((r) => ({ path: r.folder, name: r.component }))], settings: { 'chat.useHooks': true } }, null, 2) + '\n');
  // Tokens: names into .env.example; each person's values into their own .env.
  const tokenNames = new Set(['EMBEDDINGS_TOKEN']);
  for (const c of Object.values(cfg.connectors || {})) for (const [k, v] of Object.entries(c)) if (k.endsWith('Env') && typeof v === 'string') tokenNames.add(v);
  atomicWrite(path.join(root, '.env.example'), `# Personal tokens, read only by fw. Copy to .env (gitignored) and fill in.\n${[...tokenNames].map((t) => `${t}=`).join('\n')}\n`);
  if (interactive) {
    const env = readEnv(root);
    const lines = [];
    for (const t of tokenNames) {
      if (env[t]) continue;
      const v = (await rl.question(`${t} (Enter to skip): `)).trim();
      if (v) lines.push(`${t}=${v}`);
    }
    if (lines.length) {
      const cur = exists(P.env) ? readText(P.env) : '';
      atomicWrite(P.env, `${cur.trimEnd()}${cur.trim() ? '\n' : ''}${lines.join('\n')}\n`);
    }
    rl.close();
  }
  const inst = exists(path.join(root, '.framework', 'framework.lock')) ? { skipped: 'managed files already installed' } : install(root, { harness: cfg.harnesses.join(','), launcher: flags.launcher });
  if (cfg.way.topology === 'central') return { initialised: root, config: path.relative(root, P.config), way: cfg.way, install: inst, next: ['fw project new <KEY> --name "<project name>" --repos frontend=../<repo>', 'fw project list', 'fw doctor'] };
  return { initialised: root, config: path.relative(root, P.config), way: cfg.way, repos: repos.map((r) => `${r.component} → ${r.folder}`), install: inst, next: ['fw doctor', `fw link ${toPosix(path.relative(path.resolve(root, repos[0]?.folder || '..'), root)) || '<hub>'} --component <name>   (in each code repo)`, 'fw propose new:feature --title "..."', 'fw dashboard'] };
}

// ---------- projects of a central spec repo, children of a parent hub ----------
const keyOf = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function writeRawConfig(root, fn) {
  const f = path.join(root, 'project', 'fw.config.json');
  const raw = readJson(f);
  atomicWrite(f, JSON.stringify(fn(raw), null, 2) + '\n');
}
function addChild(parentRoot, key, childPath) {
  writeRawConfig(parentRoot, (raw) => {
    const fed = { ...(raw.federation || {}), role: 'parent' };
    const children = (fed.children || []).filter((c) => String(c.key).toLowerCase() !== key.toLowerCase());
    children.push({ key: key.toLowerCase(), path: toPosix(childPath) });
    return { ...raw, federation: { ...fed, children } };
  });
}

// fw project new <KEY>: a project folder in a central spec repo.
export function newProject(central, key, flags = {}) {
  const K = keyOf(key);
  if (!K) throw new FwError('E_INPUT', 'usage: fw project new <KEY> [--name "Payments"]');
  const ccfg = loadConfig(central);
  if (!isCentral(ccfg)) throw new FwError('E_INPUT', `${central} is not a central spec repo (way.topology: central). Create one with fw init --topology central, or add an existing hub as a child with fw project add <KEY> <path>`);
  if (centralProjects(central, ccfg).some((c) => String(c.key).toLowerCase() === K.toLowerCase())) throw new FwError('E_EXISTS', `project ${K} already exists`);
  const rel = path.join(ccfg.central?.projectsDir || 'projects', K.toLowerCase());
  const root = path.join(central, rel);
  if (exists(path.join(root, 'project', 'fw.config.json'))) throw new FwError('E_EXISTS', `${root} is already a hub`);
  const sharedProfiles = path.join(central, 'project', 'profiles');
  const way = { documents: flags.documents || ccfg.way.documents, methodology: flags.methodology || ccfg.way.methodology, team: flags.team || ccfg.way.team, topology: flags.topology || 'hub-and-spokes' };
  for (const k of KINDS) if (!listProfiles(k, sharedProfiles).includes(way[k])) throw new FwError('E_PROFILE', `unknown ${k} profile "${way[k]}". Available: ${listProfiles(k, sharedProfiles).join(', ')}`);
  if (way.topology === 'central') throw new FwError('E_INPUT', 'a project inside a central spec repo cannot itself be central');
  // Code repos are given relative to the spec repo (they are usually its siblings).
  const repos = String(flags.repos || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [component, folder] = x.split('=');
      const abs = path.resolve(central, (folder || `../${component}`).trim());
      return { component: component.trim(), folder: toPosix(path.relative(root, abs)), evidence: {}, fromCentral: toPosix(path.relative(central, abs)) };
    });
  const template = JSON.parse(readText(path.join(FRAMEWORK_DIR, 'templates', 'hub', 'fw.config.json')));
  const cfg = deepMerge(template, {
    schema: SCHEMA,
    project: { key: K, name: flags.name || K, defaultArea: K.slice(0, 8) },
    way,
    people: flags.owner ? { [flags.owner]: { roles: ['owner', 'architect', 'product-owner'] } } : {},
    harnesses: ccfg.harnesses,
    federation: { role: 'child', parent: { key: ccfg.project.key.toLowerCase(), path: toPosix(path.relative(root, central)), inherit: flags.inherit === false ? [] : ['policy', 'profiles'] } },
  });
  cfg.repos = repos.map(({ fromCentral, ...r }) => r);
  atomicWrite(path.join(root, 'project', 'fw.config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const sk = path.join(FRAMEWORK_DIR, 'templates', 'hub', 'skeleton');
  for (const f of listFiles(sk)) {
    const r = toPosix(path.relative(sk, f));
    if (r.startsWith('project/overlays/')) continue; // overlays apply to the installation at the root
    const to = path.join(root, r);
    if (!exists(to)) {
      ensureDir(path.dirname(to));
      fs.copyFileSync(f, to);
    }
  }
  const pol = path.join(root, 'project', 'policy.yaml');
  if (!exists(pol)) atomicWrite(pol, `# ${K}: limits for this project only. The central spec repo's project/policy.yaml\n# applies first${flags.inherit === false ? ' only if you add policy to federation.parent.inherit' : ''}; this file can add limits on top.\npolicy: 1\n`);
  addChild(central, K, rel);
  // A workspace file at the root: the spec repo first (its agents, skills and hooks
  // apply), then the project's code repos; terminals get FW_PROJECT.
  const ws = path.join(central, `${K.toLowerCase()}.code-workspace`);
  const env = { FW_PROJECT: K.toLowerCase() };
  if (!exists(ws)) atomicWrite(ws, JSON.stringify({ folders: [{ path: '.', name: `${flags.name || K} (central spec repo)` }, ...repos.map((r) => ({ path: r.fromCentral, name: r.component }))], settings: { 'chat.useHooks': true, 'terminal.integrated.env.linux': env, 'terminal.integrated.env.osx': env, 'terminal.integrated.env.windows': env } }, null, 2) + '\n');
  return { created: toPosix(rel), key: K, way, repos: cfg.repos.map((r) => `${r.component} → ${r.folder}`), workspace: path.basename(ws), next: [`fw link ${toPosix(path.relative(path.resolve(central, repos[0]?.fromCentral || '..'), central)) || '<spec repo>'} --project ${K.toLowerCase()} --component <name>   (in each code repo)`, `cd ${toPosix(rel)} && fw status`, `fw status --project ${K.toLowerCase()}`] };
}

// fw project add <KEY> <path>: an existing hub becomes a child of this hub.
export function addProject(parentRoot, key, childPath, flags = {}) {
  const K = keyOf(key);
  const root = path.resolve(parentRoot, childPath || '');
  if (!K || !childPath) throw new FwError('E_INPUT', 'usage: fw project add <KEY> <path to the hub>');
  if (!isHub(root)) throw new FwError('E_HUB_MISSING', `${root} has no project/fw.config.json (run fw init there first)`);
  if (root === parentRoot) throw new FwError('E_INPUT', 'a hub cannot be its own child');
  const pcfg = loadConfig(parentRoot);
  addChild(parentRoot, K, path.relative(parentRoot, root));
  writeRawConfig(root, (raw) => ({ ...raw, federation: { ...(raw.federation || {}), role: 'child', parent: { key: pcfg.project.key.toLowerCase(), path: toPosix(path.relative(root, parentRoot)), inherit: flags.inherit === false ? [] : ['policy', 'profiles'] } } }));
  return { added: K, path: toPosix(path.relative(parentRoot, root)), parent: pcfg.project.key, inherit: flags.inherit === false ? [] : ['policy', 'profiles'] };
}

// ---------- link a code repo ----------
export function linkRepo(cwd, hubPath, flags = {}) {
  if (!hubPath) throw new FwError('E_INPUT', 'usage: fw link <path to the spec repo> --component <name>');
  const dir = path.resolve(cwd);
  const hub = path.resolve(dir, hubPath);
  if (!isHub(hub)) throw new FwError('E_HUB_MISSING', `${hub} has no project/fw.config.json`);
  // In a central spec repo the link names the project; the hub path stays the repository.
  const hubCfg = loadConfig(hub);
  let target = hub;
  if (isCentral(hubCfg)) {
    const keys = centralProjects(hub, hubCfg).map((c) => c.key);
    if (!flags.project) throw new FwError('E_INPUT', `${hub} is a central spec repo: name the project with --project <key> (${keys.join(', ') || 'none yet: fw project new <KEY>'})`);
    target = childRoot(hub, flags.project, hubCfg);
    if (!target) throw new FwError('E_NO_PROJECT', `no project "${flags.project}" in ${hub} (${keys.join(', ')})`);
  }
  const cfg = target === hub ? hubCfg : loadConfig(target);
  const component = flags.component || (cfg.repos || []).find((r) => path.resolve(target, r.folder || '') === dir)?.component || path.basename(dir);
  const link = { project: cfg.project.key, component, specRepo: toPosix(path.relative(dir, hub)) || '.', commands: { test: flags.test, lint: flags.lint, typecheck: flags.typecheck }, evidence: {} };
  for (const k of Object.keys(link.commands)) if (!link.commands[k]) delete link.commands[k];
  const file = path.join(dir, '.fw', 'repo.json');
  if (exists(file)) Object.assign(link, readJson(file), { specRepo: link.specRepo, component });
  atomicWrite(file, JSON.stringify(link, null, 2) + '\n');
  managedBlock(path.join(dir, 'AGENTS.md'), `This repo is the "${component}" slice of ${cfg.project.name}. Open the project workspace (${toPosix(path.relative(dir, hub))}/${cfg.project.key.toLowerCase()}.code-workspace) so the hub's agents, skills and hooks apply. Tag code and tests with requirement IDs (e.g. REQ-AREA-XXXX.AC2); never copy the framework here.`);
  const out = { linked: dir, component, hub: target, ...(target !== hub ? { specRepo: hub, project: cfg.project.key } : {}) };
  const hooksDir = path.join(installRoot(target), '.githooks');
  if (exists(path.join(dir, '.git'))) {
    git(dir, ['config', 'core.hooksPath', hooksDir]);
    out.hooks = `core.hooksPath → ${hooksDir}`;
  }
  return out;
}

// ---------- doctor ----------
export function doctor(p, flags = {}) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ check: name, ok, detail });
  const [maj, min] = process.versions.node.split('.').map(Number);
  add('node', maj > 22 || (maj === 22 && min >= 13), process.versions.node);
  add('graph index', p.index.graph != null, p.index.graph ? 'sqlite (.fw-cache/index.sqlite)' : 'JSON fallback (Node without node:sqlite)');
  const lock = readLock(p.root);
  add('framework.lock', !!lock, lock ? `framework ${lock.version}, schema ${lock.schema}, harnesses ${lock.harnesses?.join(', ')}` : 'missing: run fw install');
  if (lock) {
    const d = managedDrift(p.root);
    add('managed files', !d.changed.length && !d.missing.length, d.changed.length || d.missing.length ? `edited: ${d.changed.slice(0, 5).join(', ') || '-'}; missing: ${d.missing.slice(0, 5).join(', ') || '-'} (move edits into project/overlays)` : 'unchanged');
    add('engine version', lock.version === VERSION, `lock ${lock.version}, engine ${VERSION}`);
  }
  const hp = git(p.root, ['config', 'core.hooksPath']);
  add('git hooks', hp.out === '.githooks' || hp.out.endsWith('.githooks'), hp.out || 'core.hooksPath not set (fw install sets it)');
  const env = readEnv(p.root);
  for (const [name, c] of Object.entries(p.cfg.connectors || {})) {
    const need = (TOOL_QUESTIONS[name] || []).map(([k]) => k).filter((k) => !(name === 'github' && k === 'apiUrl'));
    const missing = need.filter((k) => c[k] === undefined || c[k] === '');
    if (need.length) add(`connector ${name}`, !missing.length, missing.length ? `missing ${missing.join(', ')} in project/fw.config.json connectors.${name}` : 'settings complete');
  }
  for (const [name, c] of Object.entries(p.cfg.connectors || {})) for (const [k, v] of Object.entries(c)) if (k.endsWith('Env') && typeof v === 'string') add(`token ${v}`, !!(env[v] || process.env[v]), env[v] || process.env[v] ? `set (for ${name})` : `missing in .env (for ${name})`);
  for (const r of p.cfg.repos || []) {
    const dir = r.folder ? path.resolve(p.root, r.folder) : null;
    add(`repo ${r.component}`, !!dir && exists(dir) && exists(path.join(dir, '.fw', 'repo.json')), !dir ? 'no folder' : !exists(dir) ? `${dir} not cloned` : exists(path.join(dir, '.fw', 'repo.json')) ? 'linked' : `not linked: run fw link ${toPosix(path.relative(dir, p.root))} --component ${r.component} in it`);
  }
  const idx = p.index.refresh();
  add('memory', !idx.problems.length, idx.problems.length ? idx.problems.slice(0, 5).map((x) => `${x.path}: ${x.problem}`).join('; ') : `${idx.records.size} items, no problems`);
  add('capabilities', true, Object.entries(p.cfg.capabilities || {}).map(([k, v]) => `${k}=${v}`).join(', '));
  add('kill switch', !p.cfg.autonomy?.killSwitch, p.cfg.autonomy?.killSwitch ? 'ON: automation stopped' : 'off');
  const ok = checks.every((c) => c.ok);
  return { ok, schema: SCHEMA, framework: VERSION, checks };
}

// ---------- the code-repo check (CI task or pre-push in a spoke) ----------
// Every commit since the base carries a requirement tag, and every tag points
// at a known requirement that is at least specified.
export function repoCheck(p, { repo, base } = {}) {
  const r = (p.cfg.repos || []).find((x) => x.component === repo || x.name === repo);
  const dir = r?.folder ? path.resolve(p.root, r.folder) : p.spoke?.path;
  if (!dir || !exists(dir)) throw new FwError('E_INPUT', `repo ${repo} has no folder here`);
  const range = base ? `${base}..HEAD` : 'HEAD~20..HEAD';
  const log = git(dir, ['log', '--format=%h%x09%s %b%x1e', range]);
  const prefixes = Object.values(p.way.types).map((t) => t.prefix);
  const problems = [];
  const required = p.cfg.trace?.requireTagInCommits !== false;
  const okStates = ['specified', 'designed', 'built', 'verified', 'accepted'];
  for (const rec of log.out.split('\x1e').map((s) => s.trim()).filter(Boolean)) {
    const [sha, msg] = rec.split('\t');
    if (/^(Merge|Revert|chore\(release\))/.test(msg || '')) continue;
    const ids = findIds(msg || '', prefixes);
    if (!ids.length && required) problems.push(`${sha}: no requirement tag in "${(msg || '').slice(0, 60)}"`);
    for (const id of ids) {
      const it = p.index.get(id);
      if (!it) problems.push(`${sha}: ${id} is not a known item`);
      else if (it.type === 'requirement' && !okStates.includes(it.state)) problems.push(`${sha}: ${id} is ${it.state}, not yet specified`);
    }
  }
  p.ledger.append({ type: 'repo.checked', data: { repo, base, problems: problems.length } });
  return { repo, range, passed: !problems.length, problems };
}
