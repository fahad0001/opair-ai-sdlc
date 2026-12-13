import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse as yamlParse } from '../package/.framework/lib/vendor/yaml.mjs';
import { tmpProject, cli, base, FRAMEWORK } from './helpers.mjs';

const PKG = path.resolve(FRAMEWORK, '..');
const ROOT = path.resolve(PKG, '..');
const fm = (file) => yamlParse(fs.readFileSync(file, 'utf8').match(/^---\n([\s\S]*?)\n---/)[1]);
const skills = fs.readdirSync(path.join(PKG, '.github', 'skills'));

test('skills: v4 pack names, "Use when" descriptions, five routing prompts, slash-only flags', () => {
  const packs = ['shared', 'cond', 'ba', 're', 'arch', 'dev', 'ver', 'ux'];
  for (const s of skills) {
    const meta = fm(path.join(PKG, '.github', 'skills', s, 'SKILL.md'));
    assert.equal(meta.name, s);
    assert.ok(packs.includes(s.split('-')[0]), `${s} is in a role pack`);
    assert.match(meta.description, /^Use (when|before|only|for|in) /, `${s} description starts with Use when`);
    const r = yamlParse(fs.readFileSync(path.join(ROOT, 'tests', 'skill-routing', `${s}.yaml`), 'utf8'));
    assert.equal(r.prompts.length, 5, `${s} has five routing prompts`);
  }
  for (const s of ['shared-publish', 'shared-override', 'shared-consolidate']) assert.equal(fm(path.join(PKG, '.github', 'skills', s, 'SKILL.md'))['disable-model-invocation'], true);
});

test('agents and routing point only at skills that exist; every role has a strong variant or is strong', () => {
  for (const f of fs.readdirSync(path.join(FRAMEWORK, 'templates', 'agents'))) {
    const a = fm(path.join(FRAMEWORK, 'templates', 'agents', f));
    for (const s of a.skills || []) assert.ok(skills.includes(typeof s === 'string' ? s : s.name), `${a.name} → ${typeof s === 'string' ? s : s.name}`);
  }
  const routing = yamlParse(fs.readFileSync(path.join(FRAMEWORK, 'workflows', 'routing.yaml'), 'utf8'));
  for (const r of routing.rules) assert.ok(skills.includes(r.skill), `routing → ${r.skill}`);
  const gen = fs.readdirSync(path.join(PKG, '.github', 'agents')).map((f) => f.replace('.agent.md', ''));
  for (const role of ['conductor', 'business-analyst', 'requirements-engineer', 'architect', 'developer', 'verifier', 'ux-prototyper', 'developer-strong', 'requirements-engineer-strong', 'business-analyst-strong', 'ux-prototyper-strong', 'log-reader', 'lint-fixer', 'test-tagger', 'tracker-writer', 'learning-extractor', 'researcher', 'design-critic']) assert.ok(gen.includes(role), role);
  const dev = fm(path.join(PKG, '.github', 'agents', 'developer.agent.md'));
  assert.equal(dev['model-policy'], 'required');
  assert.deepEqual(dev.agents, ['log-reader', 'lint-fixer', 'test-tagger']);
  assert.match(dev.hooks.preToolUse[0].command, /--role developer/);
  assert.equal(fm(path.join(PKG, '.github', 'agents', 'log-reader.agent.md'))['user-invocable'], false);
});

test('hook file: the 8 v4 events, each a fw hook call', () => {
  const h = JSON.parse(fs.readFileSync(path.join(PKG, '.github', 'hooks', 'fw.json'), 'utf8'));
  assert.deepEqual(Object.keys(h.hooks), ['sessionStart', 'userPromptTransformed', 'preToolUse', 'postToolUse', 'preCompact', 'subagentStart', 'subagentStop', 'agentStop']);
  for (const [, [e]] of Object.entries(h.hooks)) assert.match(e.command, /^node \.framework\/fw\.mjs hook [a-z-]+ --harness copilot$/);
});

test('install for each harness: managed files, lock, skill folders, git hooks; drift and upgrade plan', () => {
  for (const [harness, dirs] of [['copilot', ['.github/skills']], ['claude', ['.claude/skills']], ['opencode', ['.agents/skills']], ['codex', ['.agents/skills']], ['claude,codex', ['.claude/skills', '.agents/skills']]]) {
    const dir = fs.mkdtempSync(path.join(base, 'inst-'));
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const r = cli(dir, ['install', '--harness', harness, '--launcher', 'false', '--json']).json();
    assert.deepEqual(r.skillDirs, dirs, harness);
    assert.ok(fs.existsSync(path.join(dir, '.framework', 'framework.lock')));
    for (const d of dirs) assert.ok(fs.existsSync(path.join(dir, d, 'dev-implement-slice', 'SKILL.md')));
    if (harness === 'claude') assert.ok(JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')).hooks.Stop);
    if (harness === 'codex') assert.ok(fs.existsSync(path.join(dir, '.codex', 'agents', 'verifier.toml')));
    if (harness === 'opencode') assert.ok(fs.readFileSync(path.join(dir, '.opencode', 'plugins', 'fw.js'), 'utf8').includes('../../.framework/lib'));
    assert.equal(spawnSync('git', ['config', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' }).stdout.trim(), '.githooks');
  }
  const dir = fs.mkdtempSync(path.join(base, 'up-'));
  cli(dir, ['init', '--yes', '--key', 'UP', '--name', 'Up', '--launcher', 'false']);
  // Pin the installed version to one that has no release tag, so the plan takes
  // the no-tag path even when this checkout carries the tag of the version under
  // test (the release workflow runs on the v<version> tag). The tagged path, a
  // three-way merge, is covered by the upgrade test further down.
  const lockFile = path.join(dir, '.framework', 'framework.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(lockFile, 'utf8')), version: '0.0.0-untagged' }, null, 2));
  const lib = path.join(dir, '.framework', 'lib', 'util.mjs');
  fs.appendFileSync(lib, '\n// local patch\n');
  const doc = cli(dir, ['doctor', '--json']).json();
  assert.equal(doc.checks.find((c) => c.check === 'managed files').ok, false);
  const plan = cli(dir, ['upgrade', '--from', ROOT, '--dry-run', '--json']).json();
  assert.ok(plan.plan.some((s) => s.file === '.framework/lib/util.mjs' && s.action === 'conflict'), 'a local edit without a release tag is reported, never overwritten');
});

test('init lays down the owned memory skeleton and a workspace file', () => {
  const dir = fs.mkdtempSync(path.join(base, 'init-'));
  const r = cli(dir, ['init', '--yes', '--key', 'SHOP', '--name', 'Shop', '--topology', 'hub-and-spokes', '--repos', 'frontend=../shop-frontend,backend=../shop-backend', '--launcher', 'false', '--json']).json();
  assert.equal(r.way.topology, 'hub-and-spokes');
  for (const f of ['project/fw.config.json', 'project/policy.yaml', 'memory/spec/requirements/README.md', 'memory/knowledge/rules/README.md', 'memory/ledger/README.md', 'prototypes/README.md', 'shop.code-workspace', '.env.example']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  const ws = JSON.parse(fs.readFileSync(path.join(dir, 'shop.code-workspace'), 'utf8'));
  assert.deepEqual(ws.folders.map((f) => f.name), ['Shop (hub)', 'frontend', 'backend']);
});

test('git merge driver merges concurrent field edits on two branches', () => {
  const dir = tmpProject({}, { git: true });
  spawnSync('git', ['config', 'merge.fw.driver', `node "${path.join(FRAMEWORK, 'fw.mjs').split(path.sep).join('/')}" merge-driver %O %A %B %P`], { cwd: dir });
  fs.writeFileSync(path.join(dir, '.gitattributes'), 'memory/spec/**/*.md merge=fw\nmemory/ledger/**/*.jsonl merge=union\n.fw-cache/** -diff\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.fw-cache/\n');
  const r = cli(dir, ['propose', 'new:feature', '--title', 'F', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s', '--json']).json();
  const g = (a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  g(['add', '-A']);
  g(['commit', '-qm', 'base']);
  g(['checkout', '-qb', 'other']);
  cli(dir, ['propose', r.id, '--set', 'priority=P0']);
  g(['commit', '-qam', 'other']);
  g(['checkout', '-q', '-']);
  cli(dir, ['propose', r.id, '--section', 'Stakeholders=ops']);
  g(['commit', '-qam', 'main']);
  const m = g(['merge', '-q', 'other', '-m', 'merge']);
  assert.equal(m.status, 0, m.stderr);
  const txt = fs.readFileSync(path.join(dir, r.path), 'utf8');
  assert.match(txt, /priority: P0/);
  assert.match(txt, /ops/);
});

test('MCP server: on by default, lists the same commands as tools; capabilities.mcp false switches it off', async () => {
  const dir = tmpProject();
  const r = spawnSync(process.execPath, [path.join(FRAMEWORK, 'fw.mjs'), 'mcp'], { cwd: dir, input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"fw_status","arguments":{"args":[]}}}\n', encoding: 'utf8' });
  const lines = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines[1].result.tools.some((t) => t.name === 'fw_context'));
  assert.ok(!lines[1].result.tools.some((t) => t.name === 'fw_run_agent'), 'agents do not start agents through MCP');
  assert.match(lines[2].result.content[0].text, /"project"/);
  const cfgFile = path.join(dir, 'project', 'fw.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.capabilities.mcp = false;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  const off = spawnSync(process.execPath, [path.join(FRAMEWORK, 'fw.mjs'), 'mcp'], { cwd: dir, input: '', encoding: 'utf8' });
  assert.match(off.stderr, /switched off in project\/fw.config.json/);
});

test('dashboard serves the v4 views live and exports a snapshot', async () => {
  const dir = tmpProject();
  cli(dir, ['propose', 'new:feature', '--title', 'F', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s']);
  const { serveDashboard, exportDashboard } = await import('../package/.framework/dashboard/server.mjs');
  const s = await serveDashboard({ cwd: dir, port: 0, quiet: true });
  for (const e of ['matrix', 'slices', 'gates', 'quality', 'sync', 'map', 'structure', 'health', 'models', 'consolidation', 'timeline']) {
    const r = await fetch(new URL(`api/v4/${e}`, s.url));
    assert.equal(r.status, 200, e);
  }
  const html = await (await fetch(s.url)).text();
  assert.match(html, /Traceability flow/);
  const rd = (await fetch(new URL('api/events', s.url))).body.getReader();
  const live = /"type":"changed","areas":\[[^\]]*"memory"/;
  let got = '';
  try {
    got = new TextDecoder().decode((await rd.read()).value);
    const made = cli(dir, ['propose', 'new:feature', '--title', 'Live', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s']);
    assert.equal(made.code, 0, `propose while the dashboard runs: ${made.err || made.out}`);
    // Lock files and the memory file can arrive as separate change events (they
    // do on Windows), so read until the memory change or the time runs out.
    // One read at a time: a read abandoned after a timeout would swallow the
    // chunk it later receives.
    const t0 = Date.now();
    let next = rd.read();
    while (Date.now() - t0 < 15000 && !live.test(got)) {
      const r = await Promise.race([next, new Promise((res) => setTimeout(() => res(null), 1000))]);
      if (!r) continue;
      if (r.value) got += new TextDecoder().decode(r.value);
      if (r.done) break;
      next = rd.read();
    }
  } finally {
    rd.cancel().catch(() => {});
    s.close();
  }
  assert.match(got, live, 'a memory edit reaches open dashboards as a live event');
  const out = await exportDashboard({ cwd: dir, file: path.join(dir, 'd.html') });
  assert.ok(fs.readFileSync(out.file, 'utf8').includes('FW_SNAPSHOT'));
});

test('the worked example hub loads cleanly; its accepted requirement still passes G5', () => {
  const tmp = fs.mkdtempSync(path.join(base, 'example-'));
  fs.cpSync(path.join(ROOT, 'examples'), tmp, { recursive: true });
  const hub = path.join(tmp, 'hub');
  const ids = JSON.parse(fs.readFileSync(path.join(tmp, 'example-ids.json'), 'utf8'));
  const doctor = cli(hub, ['doctor', '--json']).json();
  assert.equal(doctor.checks.find((c) => c.check === 'memory').ok, true, JSON.stringify(doctor.checks.find((c) => c.check === 'memory')));
  const accepted = ids.requirements[0];
  assert.equal(cli(hub, ['show', accepted, '--json']).json().state, 'accepted');
  assert.equal(cli(hub, ['check', 'G5', accepted, '--json']).json().passed, true);
  const g3 = cli(hub, ['check', 'G3', ids.requirements[1], '--json']).json();
  assert.equal(g3.passed, false);
  assert.match(JSON.stringify(g3.checks), /backend: build fail/);
});

test('init with outside tools writes connectors, evidence sources and deliverables; doctor names missing settings', () => {
  const dir = fs.mkdtempSync(path.join(base, 'tools-'));
  cli(dir, ['init', '--yes', '--key', 'SHOP', '--name', 'Shop', '--tools', 'bamboo,sonarqube,bitbucket-server,jira,polarion', '--jira-base-url', 'https://jira.example.com/', '--jira-project-key', 'SHOP', '--launcher', 'false']);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'project', 'fw.config.json'), 'utf8'));
  assert.deepEqual(cfg.connectors.jira, { tokenEnv: 'JIRA_TOKEN', baseUrl: 'https://jira.example.com', projectKey: 'SHOP' });
  assert.deepEqual(cfg.evidence.sources, [{ connector: 'bamboo' }, { connector: 'sonarqube' }]);
  assert.equal(cfg.evidence.status, 'bitbucket-server');
  assert.equal(cfg.way.documents, 'ieee', 'IEEE is the default document set');
  assert.deepEqual(Object.keys(cfg.deliverables).sort(), ['polarion-design', 'polarion-features', 'polarion-requirements', 'polarion-tests', 'stories']);
  assert.match(fs.readFileSync(path.join(dir, '.env.example'), 'utf8'), /POLARION_TOKEN=/);
  const doc = cli(dir, ['doctor', '--json']).json();
  assert.match(doc.checks.find((c) => c.check === 'connector bamboo').detail, /missing baseUrl/);
  assert.equal(doc.checks.find((c) => c.check === 'connector jira').ok, true);
});

test('merge driver: an ID clash keeps ours and renumbers theirs into a new file', () => {
  const dir = tmpProject({}, { git: true });
  const g = (a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  g(['config', 'merge.fw.driver', `node "${path.join(FRAMEWORK, 'fw.mjs').split(path.sep).join('/')}" merge-driver %O %A %B %P`]);
  fs.writeFileSync(path.join(dir, '.gitattributes'), 'memory/spec/**/*.md merge=fw\nmemory/ledger/**/*.jsonl merge=union\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.fw-cache/\n');
  g(['add', '-A']);
  g(['commit', '-qm', 'base']);
  const file = path.join(dir, 'memory', 'spec', 'risks', 'RSK-TEST-AAAA.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const item = (title, created) => `---\nid: RSK-TEST-AAAA\ntype: risk\ntitle: ${title}\nstate: open\nversion: 1\ncreated: ${created}\n---\n\n## Description\n\n${title}.\n`;
  g(['checkout', '-qb', 'other']);
  fs.writeFileSync(file, item('Supplier outage', '2026-12-12T10:00:00.000Z'));
  g(['add', '-A']);
  g(['commit', '-qm', 'other']);
  g(['checkout', '-q', '-']);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, item('Card fraud spike', '2026-12-12T11:00:00.000Z'));
  g(['add', '-A']);
  g(['commit', '-qm', 'main']);
  const m = g(['merge', 'other', '-m', 'merge']);
  assert.notEqual(m.status, 0, 'the merge stops so a person adds the renumbered file');
  assert.match(m.stderr + m.stdout, /ID clash on RSK-TEST-AAAA/);
  assert.match(fs.readFileSync(file, 'utf8'), /title: Card fraud spike/);
  const fresh = fs.readdirSync(path.dirname(file)).find((f) => f.startsWith('RSK-TEST-') && f !== 'RSK-TEST-AAAA.md');
  const txt = fs.readFileSync(path.join(path.dirname(file), fresh), 'utf8');
  assert.match(txt, /title: Supplier outage/);
  assert.match(txt, /renumbered-from: RSK-TEST-AAAA/);
});

test('upgrade: merges local edits three-way against the release tag, keeps overlays, relocks; a hub regenerates with its own engine', () => {
  const work = fs.mkdtempSync(path.join(base, 'upgrade-'));
  const g = (cwd, a, env = {}) => {
    const r = spawnSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  const gitInit = (d) => {
    g(d, ['init', '-q']);
    g(d, ['config', 'user.email', 't@example.com']);
    g(d, ['config', 'user.name', 't']);
  };
  // A release repository with tag v4.0.0 and a later commit with version 4.0.1.
  const rel = path.join(work, 'rel');
  fs.cpSync(PKG, path.join(rel, 'package'), { recursive: true });
  gitInit(rel);
  g(rel, ['add', '-A']);
  g(rel, ['commit', '-qm', 'v4.0.0']);
  g(rel, ['tag', 'v4.0.0']);
  const old = path.join(work, 'old');
  fs.cpSync(rel, old, { recursive: true });
  // A hub installed from 4.0.0 with a local engine patch, a skill edit and an overlay.
  const hub = path.join(work, 'hub');
  fs.mkdirSync(hub);
  gitInit(hub);
  const oldFw = (args) => spawnSync(process.execPath, [path.join(old, 'package', '.framework', 'fw.mjs'), ...args], { cwd: hub, encoding: 'utf8' });
  assert.equal(oldFw(['init', '--yes', '--key', 'UP', '--name', 'Up', '--harness', 'copilot', '--launcher', 'false']).status, 0);
  fs.appendFileSync(path.join(hub, '.framework', 'lib', 'util.mjs'), '// local patch\n');
  const skill = path.join(hub, '.github', 'skills', 'dev-implement-slice', 'SKILL.md');
  fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/^# (.*)$/m, '# $1 (team)'));
  fs.mkdirSync(path.join(hub, 'project', 'overlays', '.github', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(hub, 'project', 'overlays', '.github', 'agents', 'developer.agent.md'), 'Team rule: run npm run typecheck before every push.\n');
  g(hub, ['add', '-A']);
  g(hub, ['commit', '-qm', 'edits'], { FW_ALLOW_MANAGED: '1' });
  // Release 4.0.1 changes the same two files elsewhere.
  const cfgFile = path.join(rel, 'package', '.framework', 'lib', 'config.mjs');
  fs.writeFileSync(cfgFile, fs.readFileSync(cfgFile, 'utf8').replace("VERSION = '4.0.0'", "VERSION = '4.0.1'"));
  const utilFile = path.join(rel, 'package', '.framework', 'lib', 'util.mjs');
  fs.writeFileSync(utilFile, '// release header\n' + fs.readFileSync(utilFile, 'utf8'));
  fs.appendFileSync(path.join(rel, 'package', '.github', 'skills', 'dev-implement-slice', 'SKILL.md'), '\nNew in 4.0.1.\n');
  g(rel, ['commit', '-qam', 'v4.0.1']);
  // Upgrade with the hub's own (old) engine: it hands over to the new engine.
  const up = spawnSync(process.execPath, [path.join(hub, '.framework', 'fw.mjs'), 'upgrade', '--from', rel, '--json'], { cwd: hub, encoding: 'utf8' });
  assert.equal(up.status, 0, up.stderr);
  const r = JSON.parse(up.stdout);
  assert.deepEqual([r.from, r.to, r.conflicts], ['4.0.0', '4.0.1', []]);
  const util = fs.readFileSync(path.join(hub, '.framework', 'lib', 'util.mjs'), 'utf8');
  assert.ok(util.startsWith('// release header') && util.includes('// local patch'), 'both sides of the engine change survive');
  const sk = fs.readFileSync(skill, 'utf8');
  assert.ok(sk.includes('(team)') && sk.includes('New in 4.0.1.'), 'both sides of the skill change survive');
  const dev = fs.readFileSync(path.join(hub, '.github', 'agents', 'developer.agent.md'), 'utf8');
  assert.equal(dev.match(/fw:overlay begin/g)?.length, 1);
  assert.match(dev, /Team rule: run npm run typecheck/);
  const lock = JSON.parse(fs.readFileSync(path.join(hub, '.framework', 'framework.lock'), 'utf8'));
  assert.equal(lock.version, '4.0.1');
  const fw = (args) => spawnSync(process.execPath, [path.join(hub, '.framework', 'fw.mjs'), ...args], { cwd: hub, encoding: 'utf8' });
  assert.equal(JSON.parse(fw(['doctor', '--json']).stdout).checks.find((c) => c.check === 'managed files').ok, true);
  // Regenerate with the hub's own engine: overlays stay single, the lock stays clean.
  assert.equal(fw(['install', '--launcher', 'false', '--json']).status, 0);
  assert.equal(fs.readFileSync(path.join(hub, '.github', 'agents', 'developer.agent.md'), 'utf8').match(/fw:overlay begin/g)?.length, 1);
  assert.equal(JSON.parse(fw(['doctor', '--json']).stdout).checks.find((c) => c.check === 'managed files').ok, true);
});
