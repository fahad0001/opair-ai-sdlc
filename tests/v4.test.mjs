import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpProject, open, cli, REQ, FRAMEWORK, base } from './helpers.mjs';
import { listProfiles, composeWay, KINDS } from '../package/.framework/lib/profiles.mjs';

const owner = { FW_ACTOR: 'alice' };
function hubWithReq(over = {}) {
  const dir = tmpProject(over, { git: true });
  const feat = cli(dir, ['propose', 'new:feature', '--title', 'Cart page', '--set', 'owner=alice', '--section', 'Objective=Show the cart', '--section', 'Scope=In scope: cart page', '--json']).json();
  const args = ['propose', 'new:requirement', '--title', 'Empty state', '--set', `feature=${feat.id}`, '--set', 'owner={"human":"alice"}', '--set', 'priority=P1', '--set', 'verification=test', '--set', 'slices=[frontend]', '--link', `refines=${feat.id}`];
  for (const [k, v] of Object.entries(REQ)) args.push('--section', `${k}=${v}`);
  const req = cli(dir, [...args, '--json']).json();
  return { dir, feat: feat.id, req: req.id };
}

test('G1 to G5: gates refuse with reasons, approvals and evidence are ledger records', () => {
  const { dir, req } = hubWithReq();
  assert.equal(cli(dir, ['move', req, 'specified'], null, owner).code, 2, 'G1 needs the owner approval');
  assert.equal(cli(dir, ['approve', req, 'G1'], null, { FW_ACTOR: 'mallory' }).code, 2, 'only the named owner approves as owner');
  assert.equal(cli(dir, ['approve', req, 'G1'], null, owner).code, 0);
  assert.equal(cli(dir, ['move', req, 'specified', '--json'], null, owner).json().item.state, 'specified');
  const g2 = cli(dir, ['check', 'G2', req, '--json']).json();
  assert.equal(g2.passed, false);
  assert.ok(g2.checks.find((c) => c.kind === 'design-impact' && !c.passed));
  cli(dir, ['propose', req, '--set', 'designImpact={"required":false,"reason":"existing component"}']);
  for (const c of ['AC1', 'AC2', 'ERR1']) cli(dir, ['propose', 'new:test', '--title', `t ${c}`, '--set', 'slice=frontend', '--link', `verifies=${req}.${c}`, '--section', 'Objective=x', '--section', 'Steps=Given when then', '--section', 'Expected results=ok']);
  cli(dir, ['approve', req, 'G2', '--role', 'architect'], null, owner);
  assert.equal(cli(dir, ['move', req, 'designed'], null, owner).code, 0);
  const g3 = cli(dir, ['check', 'G3', req, '--json']).json();
  assert.match(g3.checks.find((c) => c.kind === 'criteria-tagged').message, /AC1, AC2, ERR1/);
  // the item file never carries approvals or evidence
  const file = fs.readFileSync(path.join(dir, 'memory', 'spec', 'requirements', `${req}.md`), 'utf8');
  assert.doesNotMatch(file, /approvals|evidence/);
  const events = fs.readdirSync(path.join(dir, 'memory', 'ledger', req)).flatMap((f) => fs.readFileSync(path.join(dir, 'memory', 'ledger', req, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l).type));
  assert.ok(events.includes('gate.approved') && events.includes('gate.passed'));
});

test('overrides record reason, risk and failing output; expiry reopens; escalation after two failures', () => {
  const { dir, req } = hubWithReq();
  cli(dir, ['approve', req, 'G1'], null, owner);
  cli(dir, ['move', req, 'specified'], null, owner);
  assert.equal(cli(dir, ['check', 'G2', req]).code, 1);
  const second = cli(dir, ['check', 'G2', req, '--json']).json();
  assert.match(second.escalation, /strong variant/);
  const third = cli(dir, ['check', 'G2', req, '--json']).json();
  assert.match(third.escalation, /queued for a person/);
  assert.ok(cli(dir, ['queue', '--json']).json().some((q) => q.id === req));
  assert.equal(cli(dir, ['override', req, 'G2', '*']).code, 2, 'a reason is required');
  const o = cli(dir, ['override', req, 'G2', '*', '--reason', 'design later', '--risk', 'rework', '--expires', '1d', '--json'], null, owner).json();
  assert.ok(o.overrides.length >= 2 && o.overrides.every((x) => x.evidence && x.risk === 'rework'));
  const ev = cli(dir, ['check', 'G2', req, '--json']).json();
  assert.ok(ev.checks.filter((c) => !c.passed).every((c) => c.overridden));
  assert.equal(cli(dir, ['override', req, 'G2', '*', '--reason', 'x'], null, { ...owner, FW_UNATTENDED: '1' }).code, 2, 'unattended runs never override');
});

test('evidence from a connector reaches gates per slice; digest is small', () => {
  const { dir, req } = hubWithReq();
  const cfgFile = path.join(dir, 'project', 'fw.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const fe = path.join(path.dirname(dir), `${path.basename(dir)}-fe`);
  fs.mkdirSync(fe, { recursive: true });
  for (const a of [['init', '-q'], ['config', 'user.email', 'a@b'], ['config', 'user.name', 'a']]) spawnSync('git', a, { cwd: fe });
  fs.writeFileSync(path.join(fe, 'a.test.js'), `test('x [${req}.AC1]')\n`);
  spawnSync('git', ['add', '.'], { cwd: fe });
  spawnSync('git', ['commit', '-qm', `${req}: tests`], { cwd: fe });
  cfg.repos = [{ component: 'frontend', folder: path.relative(dir, fe) }];
  cfg.connectors = { stubci: {} };
  cfg.evidence.sources = [{ connector: 'stubci' }];
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  fs.mkdirSync(path.join(dir, 'project', 'connectors'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project', 'connectors', 'stubci.mjs'), `export default { name: 'stubci', checkConfig: () => [], async commitEvidence() { return [{ kind: 'build', system: 'stub', result: 'fail', tests: { passed: 3, failed: 1 }, failedTests: [{ name: 'empty state [${req}.AC1]', error: 'expected empty' }], logExcerpt: 'Error: boom' }, { kind: 'quality', system: 'stub', result: 'pass', newCoverage: 90, conditions: [] }]; } };`);
  const digest = cli(dir, ['evidence', 'pull', '--repo', 'frontend']).out;
  assert.match(digest, /FAIL/);
  assert.match(digest, new RegExp(`${req}\\.AC1`));
  assert.ok(Buffer.byteLength(digest) <= 2048);
  const p = open(dir);
  const rec = p.gates.withRecord(p.store.get(req));
  assert.ok(rec.fields.evidence.some((e) => e.type === 'build' && e.slice === 'frontend' && e.result === 'fail' && e.source === 'server'));
  assert.ok(rec.fields.evidence.some((e) => e.type === 'tests' && e.result === 'fail'));
});

test('context pack follows the v4 shape and ends with the next step and skill', () => {
  const { dir, req } = hubWithReq();
  const t = cli(dir, ['context', req, '--for', 'requirements-engineer']).out;
  assert.match(t, new RegExp(`^${req}  Empty state  \\[P1 · draft · owner alice\\]`));
  assert.match(t, /Criteria:  AC1 /);
  assert.match(t, /Next step: .* · skill re-write-requirement/);
  assert.match(t, /~\d+ tokens · more: fw show/);
  const dev = cli(dir, ['context', req, '--for', 'developer', '--untested']).out;
  assert.match(dev, /Untested:  AC1 .*ERR1/);
});

test('fw propose enforces role memory types; --review files a proposal', () => {
  const { dir, req } = hubWithReq();
  const r = cli(dir, ['propose', req, '--section', 'Statement=changed by dev'], null, { FW_ROLE: 'developer', FW_ACTOR_KIND: 'agent' });
  assert.equal(r.code, 2);
  assert.match(r.err, /may not change requirement/);
  const a = cli(dir, ['propose', req, '--section', 'Statement=x'], null, { FW_ROLE: 'architect', FW_ACTOR_KIND: 'agent' });
  assert.match(a.err, /may change only designImpact/);
  const rv = cli(dir, ['propose', req, '--section', 'Statement=please change', '--review', '--json'], null, { FW_ROLE: 'developer', FW_ACTOR_KIND: 'agent' });
  assert.equal(rv.code, 0);
  assert.match(rv.json().id, /^P-/);
});

test('hooks: guards, role registration from fw context, definition-of-done stop check', () => {
  const { dir, req } = hubWithReq();
  const hook = (ev, payload) => {
    const r = spawnSync(process.execPath, [path.join(FRAMEWORK, 'fw.mjs'), 'hook', ev, '--harness', 'copilot'], { cwd: dir, input: JSON.stringify({ sessionId: 'h1', cwd: dir, ...payload }), encoding: 'utf8' });
    return r.stdout.trim() ? JSON.parse(r.stdout) : {};
  };
  assert.equal(hook('pre-tool', { toolName: 'runInTerminal', toolArgs: { command: 'cat .env' } }).permissionDecision, 'deny');
  assert.equal(hook('pre-tool', { toolName: 'runInTerminal', toolArgs: { command: 'fw publish stories --apply' } }).permissionDecision, 'ask');
  hook('pre-tool', { toolName: 'runInTerminal', toolArgs: { command: `fw context ${req} --for developer` } });
  assert.equal(hook('pre-tool', { toolName: 'editFiles', toolArgs: { filePath: path.join(dir, 'memory', 'spec', 'requirements', `${req}.md`) } }).permissionDecision, 'deny', 'developer may not edit memory');
  const p = open(dir);
  // put the requirement in designed so the developer DoD applies
  const item = p.store.get(req);
  fs.writeFileSync(path.join(dir, item.__path || `memory/spec/requirements/${req}.md`), fs.readFileSync(path.join(dir, `memory/spec/requirements/${req}.md`), 'utf8').replace('state: draft', 'state: designed'));
  const s1 = hook('stop', {});
  assert.equal(s1.decision, 'block');
  assert.match(s1.reason, /AC1, AC2, ERR1 have no tagged test/);
  const s2 = hook('stop', {});
  assert.equal(s2.decision, undefined, 'a second refusal in a row is let through');
  const prompt = hook('prompt', { prompt: `see ${req} token=ghp_abcdefghijklmnopqrstuvwxyz0123`, transformedPrompt: `see ${req} token=ghp_abcdefghijklmnopqrstuvwxyz0123` });
  assert.doesNotMatch(prompt.modifiedTransformedPrompt, /ghp_/);
  assert.match(prompt.modifiedTransformedPrompt, /Next step:/);
});

test('projections: payloads per slice, required-field check in G1, dry-run publish diff', () => {
  const { dir, req } = hubWithReq();
  const cfgFile = path.join(dir, 'project', 'fw.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.connectors = { jira: { baseUrl: 'https://jira.invalid', projectKey: 'TST', tokenEnv: 'JIRA_TOKEN' } };
  cfg.deliverables = { stories: { connector: 'jira', mapping: 'jira/story', per: 'slice', types: ['requirement'] } };
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  fs.writeFileSync(path.join(dir, '.env'), 'JIRA_TOKEN=x\n');
  const pv = cli(dir, ['preview', req, '--json']).json();
  assert.equal(pv[0].key, `${req}#frontend`);
  assert.equal(pv[0].subtasks.length, 3);
  const dr = cli(dir, ['publish', 'stories', '--json']).json();
  assert.equal(dr.dryRun, true);
  assert.deepEqual(dr.diff.map((d) => d.op), ['create']);
  fs.mkdirSync(path.join(dir, 'project', 'mappings', 'jira'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project', 'mappings', 'jira', 'story.yaml'), 'fields:\n  customfield_1: "requirement.fields.source"\nrequired: [summary, customfield_1]\n');
  const g1 = cli(dir, ['check', 'G1', req, '--json']).json();
  assert.match(g1.checks.find((c) => c.kind === 'projection').message, /missing customfield_1/);
});

test('graph index: SQLite FTS search, graph expansion, JSON fallback gives the same answers', () => {
  const { dir, req, feat } = hubWithReq();
  const p = open(dir);
  assert.equal(p.index.ensure().stats().engine, 'sqlite');
  assert.equal(p.index.search('empty state')[0].id, req);
  assert.ok(p.index.expand([req]).some((x) => x.id === feat));
  const j = spawnSync(process.execPath, ['-e', `import('${new URL('../package/.framework/lib/project.mjs', import.meta.url).href}').then(m=>{const p=m.openProject({cwd:${JSON.stringify(dir)}});console.log(JSON.stringify([p.index.ensure().stats().engine,p.index.search('empty state')[0].id]))})`], { encoding: 'utf8', env: { ...process.env, FW_INDEX: 'json' } });
  assert.deepEqual(JSON.parse(j.stdout), ['json', req]);
});

test('consolidation: import two sources, match by alias, merge conflicts, resolve, apply', () => {
  const dir = tmpProject();
  const mk = (name, rows) => {
    const d = path.join(base, `src-${name}-${Date.now()}`);
    fs.mkdirSync(d, { recursive: true });
    for (const [file, fm, body] of rows) fs.writeFileSync(path.join(d, file), `---\n${fm}\n---\n${body}\n`);
    return d;
  };
  const a = mk('a', [['r1.md', 'id: R-1\ntype: requirement\ntitle: Export CSV\npriority: P1\naliases: { doc: "0076-1" }', '## Statement\nThe system shall export CSV.']]);
  const b = mk('b', [['x.md', 'id: B-9\ntype: requirement\ntitle: Export CSV files\npriority: P2\naliases: { doc: "0076-1" }', '## Statement\nThe system shall export CSV.']]);
  assert.equal(cli(dir, ['consolidate', 'import', a, '--as', 'A', '--importer', 'frontmatter', '--json']).json().imported, 1);
  cli(dir, ['consolidate', 'import', b, '--as', 'B', '--importer', 'frontmatter']);
  const m = cli(dir, ['consolidate', 'match', 'A', 'B', '--json']).json();
  assert.equal(m.matched, 1);
  const mg = cli(dir, ['consolidate', 'merge', 'A', 'B', '--json']).json();
  assert.ok(mg.conflicts >= 1, 'no base: differences are conflicts');
  assert.equal(cli(dir, ['consolidate', 'apply', '--yes']).code, 2, 'unresolved conflicts block apply');
  const rep = JSON.parse(fs.readFileSync(path.join(dir, '.fw-cache', 'consolidate', 'merged.json'), 'utf8'));
  for (const c of rep.conflicts) cli(dir, ['consolidate', 'resolve', c.key, '--take', 'a']);
  cli(dir, ['consolidate', 'merge', 'A', 'B']);
  const ap = cli(dir, ['consolidate', 'apply', '--yes', '--json']).json();
  assert.equal(ap.created, 1);
  assert.match(fs.readFileSync(path.join(dir, 'memory', 'aliases.csv'), 'utf8'), /R-1/);
});

test('every way-of-working combination composes', () => {
  const p = open(tmpProject());
  let n = 0;
  for (const d of listProfiles('documents')) for (const m of listProfiles('methodology')) for (const t of listProfiles('team')) for (const tp of listProfiles('topology')) {
    const way = composeWay({ ...p.cfg, way: { documents: d, methodology: m, team: t, topology: tp } }, p.paths.profiles);
    assert.ok(way.types.requirement && way.gates.G1, `${d}/${m}/${t}/${tp}`);
    n++;
  }
  assert.ok(n >= 6 * 6 * 3 * 5);
  assert.ok(listProfiles('documents').includes('ieee'), 'IEEE is the shipped default document set');
});

test('policy presets: extends chain, enforced keys only tighten, guarded makes unknown sessions read-only', () => {
  const dir = tmpProject();
  fs.writeFileSync(path.join(dir, 'project', 'policy.yaml'), 'extends: strict\noverrides: { requireEvidence: false }\n');
  const p = open(dir);
  assert.equal(p.policy.get('overrides.requireEvidence'), true, 'strict enforces it');
  assert.equal(p.policy.decideTool({ kind: 'write', name: 'edit', paths: [path.join(dir, 'src/a.ts')], role: 'unknown' }).decision, 'deny');
  assert.equal(p.policy.decideTool({ kind: 'shell', name: 'bash', command: 'git push --force origin main' }).decision, 'deny');
  const open2 = open(tmpProject());
  assert.equal(open2.policy.decideTool({ kind: 'write', name: 'edit', paths: [path.join(open2.root, 'src/a.ts')], role: 'unknown' }).decision, 'allow', 'open by default');
});
