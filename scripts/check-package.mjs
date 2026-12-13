#!/usr/bin/env node
// Static checks on the framework repo, fast enough for every commit (npm run check):
//   1. versions agree (package.json, engine, plugin, marketplaces)
//   2. every skill: folder name = name, a "Use when" description, five routing prompts
//   3. agents and workflows/routing.yaml only name skills that exist
//   4. every JSON and YAML file in the engine parses
//   5. generated files are present (npm run build was run)
//   6. privacy sweep: no personal paths, private e-mail addresses, private hosts or IPs,
//      and none of the terms listed in FW_PRIVATE_TERMS or in .private-terms
//      (one term per line; keep that file out of git, it is in .gitignore)
// Exit code 1 when anything fails. CI also runs `npm run build && git diff --exit-code`
// so a stale generated file fails the build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, 'package');
const FW = path.join(PKG, '.framework');
const { parse: yaml } = await import(pathToFileURL(path.join(FW, 'lib', 'vendor', 'yaml.mjs')).href);
const { VERSION } = await import(pathToFileURL(path.join(FW, 'lib', 'config.mjs')).href);
const problems = [];
const bad = (area, msg) => problems.push(`${area}: ${msg}`);
const read = (f) => fs.readFileSync(f, 'utf8');
const json = (f) => JSON.parse(read(f));
const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.fw-cache'].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else out.push(f);
  }
  return out;
};
const frontMatter = (f) => {
  const m = read(f).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? yaml(m[1]) : null;
};

// 1. Versions
const pkg = json(path.join(ROOT, 'package.json'));
if (pkg.version !== VERSION) bad('version', `package.json ${pkg.version} but the engine says ${VERSION}`);
for (const f of ['plugin/plugin.json', 'plugin/.claude-plugin/plugin.json', 'plugin/.codex-plugin/plugin.json']) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) bad('build', `${f} is missing; run npm run build`);
  else if (json(p).version !== VERSION) bad('version', `${f} has ${json(p).version}; run npm run build`);
}

// 2. Skills
const skillDir = path.join(PKG, '.github', 'skills');
const skills = fs.readdirSync(skillDir).filter((s) => fs.existsSync(path.join(skillDir, s, 'SKILL.md')));
for (const s of skills) {
  const meta = frontMatter(path.join(skillDir, s, 'SKILL.md'));
  if (!meta) {
    bad('skill', `${s}: no front-matter`);
    continue;
  }
  if (meta.name !== s) bad('skill', `${s}: name is "${meta.name}"`);
  if (!/^Use (when|before|only|for|in) /.test(meta.description || '')) bad('skill', `${s}: the description must start with "Use when ..." so agents route to it`);
  if ((meta.description || '').length > 1024) bad('skill', `${s}: description over 1024 characters`);
  const rt = path.join(ROOT, 'tests', 'skill-routing', `${s}.yaml`);
  if (!fs.existsSync(rt)) bad('routing', `${s}: no tests/skill-routing/${s}.yaml`);
  else if ((yaml(read(rt)).prompts || []).length !== 5) bad('routing', `${s}: needs five routing prompts`);
}

// 3. Agents and routing name real skills
for (const f of fs.readdirSync(path.join(FW, 'templates', 'agents'))) {
  const a = frontMatter(path.join(FW, 'templates', 'agents', f)) || {};
  for (const s of a.skills || []) {
    const n = typeof s === 'string' ? s : s.name;
    if (!skills.includes(n)) bad('agent', `${a.name || f} names skill ${n}, which does not exist`);
  }
}
const routing = yaml(read(path.join(FW, 'workflows', 'routing.yaml')));
for (const r of routing.rules || []) if (r.skill && !skills.includes(r.skill)) bad('routing', `workflows/routing.yaml names skill ${r.skill}, which does not exist`);

// 4. Parse every JSON and YAML file shipped
for (const f of walk(PKG)) {
  try {
    if (f.endsWith('.json')) json(f);
    else if (/\.ya?ml$/.test(f)) yaml(read(f));
  } catch (e) {
    bad('parse', `${path.relative(ROOT, f)}: ${e.message.split('\n')[0]}`);
  }
}

// 5. Generated files
for (const f of ['package/.github/agents/conductor.agent.md', 'package/.github/hooks/fw.json', 'package/.claude/agents/conductor.md', 'package/.opencode/agents/conductor.md', 'package/.codex/agents/conductor.toml', '.claude-plugin/marketplace.json', '.github/plugin/marketplace.json', '.agents/plugins/marketplace.json']) {
  if (!fs.existsSync(path.join(ROOT, f))) bad('build', `${f} is missing; run npm run build`);
}

// 5b. Every `fw <command>` in skills, agents, prompts, instructions and docs exists, with real flags
const { COMMANDS } = await import(pathToFileURL(path.join(FW, 'commands', 'index.mjs')).href);
const byName = Object.fromEntries(COMMANDS.map((c) => [c.name, c]));
const GLOBAL = new Set(['json', 'help', 'role', 'dir', 'yes', 'force', 'harness', 'dryRun', 'apply', 'repo', 'session', 'for', 'slice', 'budget']);
const camel = (x) => x.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const docFiles = [
  ...walk(path.join(PKG, '.github')).filter((f) => f.endsWith('.md')),
  ...walk(path.join(FW, 'templates')).filter((f) => f.endsWith('.md')),
  ...walk(path.join(FW, 'workflows')),
  path.join(PKG, 'AGENTS.md'),
  path.join(ROOT, 'README.md'),
  ...walk(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md') && !f.endsWith('cli.md')),
  path.join(ROOT, 'examples', 'README.md'),
];
for (const f of docFiles) {
  const text = read(f).replace(/\\\r?\n\s*/g, ' ');
  // Only commands: inline code that starts with fw, fenced lines that start with fw (or
  // follow && or ;), and quoted YAML values in workflow files.
  const spans = [...text.matchAll(/`(fw [^`\n]+)`/g)].map((m) => m[1]);
  for (const b of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) for (const line of b[1].split('\n')) for (const m of line.matchAll(/(?:^\s*(?:\$\s*)?|(?:&&|;)\s*)(fw [^#\n;&]*)/g)) spans.push(m[1]);
  if (f.endsWith('.yaml')) for (const m of text.matchAll(/"[^"\n]*?(fw [a-z][^"\n]*)"/g)) spans.push(m[1]);
  for (const m of spans.join('\n').matchAll(/(?<![\w.\/-])fw ([a-z][a-z-]*)([^\n|]*)/g)) {
    const c = byName[m[1]];
    if (!c) {
      if (!['help', 'mjs'].includes(m[1])) bad('commands', `${path.relative(ROOT, f)}: unknown command "fw ${m[1]}"`);
      continue;
    }
    const body = c.run.toString().replace(/^[^=]*?=>/, ''); // without the (p, pos, flags) parameters
    if (/\.\.\.flags\b|[(,]\s*flags\s*\)/.test(body)) continue; // passes every flag on
    for (const fl of [...m[2].matchAll(/--([a-z][a-z0-9-]*)/g)].map((x) => x[1])) {
      const k = camel(fl);
      if (!c.usage.includes('--' + fl) && !GLOBAL.has(k) && !new RegExp(`flags\\.${k}\\b`).test(body)) bad('commands', `${path.relative(ROOT, f)}: "fw ${m[1]}" has no --${fl}`);
    }
  }
}

// 6. Privacy sweep
const terms = [
  ...String(process.env.FW_PRIVATE_TERMS || '').split(/[,\n]/),
  ...(fs.existsSync(path.join(ROOT, '.private-terms')) ? read(path.join(ROOT, '.private-terms')).split('\n') : []),
]
  .map((t) => t.trim())
  .filter((t) => t && !t.startsWith('#'));
const allowedHosts = /^(localhost|127\.0\.0\.1|example\.(com|org|net)|[\w.-]+\.example(\.com)?|[\w.-]+\.invalid|[\w.-]+\.test|github\.com|api\.github\.com|gitlab\.com|dev\.azure\.com|json-schema\.org|json\.schemastore\.org|agent-plugins\.org|www\.apache\.org|www\.w3\.org|www\.contributor-covenant\.org|keepachangelog\.com|semver\.org|nodejs\.org|registry\.npmjs\.org|www\.npmjs\.com|code\.visualstudio\.com|docs\.github\.com|docs\.claude\.com|opencode\.ai|developers\.openai\.com|modelcontextprotocol\.io|cdn\.jsdelivr\.net|js\.cytoscape\.org|fonts\.googleapis\.com|fonts\.gstatic\.com|your-[\w.-]+|[\w.-]*your-org[\w.-]*)$/i;
const textFile = /\.(m?js|cjs|json|ya?ml|md|txt|html|css|toml|sh|cmd|ps1|csv|py)$|(^|\/)(fw|pre-commit|commit-msg|pre-push|LICENSE|NOTICE)$/;
for (const f of walk(ROOT)) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  if (!textFile.test(rel) || rel.includes('/vendor/') || rel === '.private-terms' || rel.startsWith('examples/hub/.fw-cache')) continue;
  // The example dashboard snapshot inlines the vendored Cytoscape.js: check it for paths only.
  const snapshot = rel === 'examples/hub/dashboard.html';
  const txt = read(f);
  const lines = txt.split('\n');
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    if (/[A-Za-z]:\\(Users|dev|home)\\|\/(Users|home)\/(?!runner\b|user\b|me\b|you\b|alice\b|bob\b|dev\b)[a-z][\w.-]+\//.test(line) && !rel.startsWith('tests/')) bad('privacy', `${at}: a personal path`);
    for (const m of line.matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/gi)) {
      if (!/@(example\.(com|org)|users\.noreply\.github\.com|[\w.-]+\.invalid|[\w.-]+\.test)$/i.test(m[0])) bad('privacy', `${at}: e-mail address ${m[0]}`);
    }
    for (const m of snapshot ? [] : line.matchAll(/https?:\/\/([\w.-]+)/g)) if (!allowedHosts.test(m[1])) bad('privacy', `${at}: host ${m[1]} is not on the allow list (add it in scripts/check-package.mjs if it is public)`);
    for (const m of line.matchAll(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g)) {
      const ip = m.slice(1).map(Number);
      const priv = ip[0] === 10 || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31) || (ip[0] === 192 && ip[1] === 168);
      if (priv && !/version|semver/i.test(line)) bad('privacy', `${at}: private IP ${m[0]}`);
    }
    for (const t of terms) if (line.toLowerCase().includes(t.toLowerCase())) bad('privacy', `${at}: private term "${t}"`);
  });
}

if (problems.length) {
  console.error(`check: ${problems.length} problem(s)\n` + problems.map((p) => '  - ' + p).join('\n'));
  process.exit(1);
}
console.log(`check: ok (${skills.length} skills, version ${VERSION}${terms.length ? `, ${terms.length} private terms swept` : ''})`);
