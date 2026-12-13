// Repository layouts: a single repo, a monorepo, a spec repo with code repos,
// and a central spec repo holding several projects with one installation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpProject, cli, base, REQ } from './helpers.mjs';
import { openHub } from '../package/.framework/sdk/index.mjs';

const BA = { FW_ROLE: 'business-analyst' };
function requirement(dir, slices = ['web'], extra = []) {
  const feat = cli(dir, ['propose', 'new:feature', '--title', 'Cart', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s', ...extra, '--json'], null, BA).json();
  const args = ['propose', 'new:requirement', '--title', 'Empty cart', '--set', `feature=${feat.id}`, '--set', 'owner={"human":"a"}', '--set', `slices=[${slices.join(',')}]`, '--link', `refines=${feat.id}`, ...extra];
  for (const [k, v] of Object.entries(REQ)) args.push('--section', `${k}=${v}`);
  return cli(dir, [...args, '--json']).json().id;
}
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const git = (dir, args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

test('single repo: hub and code together; tags in src are found', () => {
  const dir = tmpProject({ way: { topology: 'single-repo' } }, { git: true });
  const req = requirement(dir);
  write(path.join(dir, 'src', 'cart.js'), `// implements ${req}\nexport const empty = true;\n`);
  write(path.join(dir, 'src', 'cart.test.js'), `// ${req}.AC1\ntest('empty', () => {});\n`);
  write(path.join(dir, 'memory', 'notes.test.js'), `// ${req}.AC2 is in memory/, which is never code\n`);
  const t = cli(dir, ['trace', req, '--scan', '--json']).json();
  assert.deepEqual(t.tests.map((x) => x.ref), [`${req}.AC1`]);
  assert.deepEqual(t.code.map((x) => x.file), ['src/cart.js']);
});

test('monorepo: components by path; trace and context know the component', () => {
  const dir = tmpProject({ way: { topology: 'monorepo' }, components: { web: { paths: ['apps/web/**'] }, api: { paths: ['services/api/**'] } } }, { git: true });
  const req = requirement(dir, ['web', 'api']);
  write(path.join(dir, 'apps', 'web', 'cart.test.ts'), `// ${req}.AC1\n`);
  write(path.join(dir, 'services', 'api', 'cart.test.ts'), `// ${req}.AC2\n`);
  const t = cli(dir, ['trace', req, '--scan', '--json']).json();
  assert.deepEqual(Object.fromEntries(t.tests.map((x) => [x.ref.split('.')[1], x.component])), { AC1: 'web', AC2: 'api' });
  assert.equal(cli(dir, ['check', 'G3', req, '--json']).json().checks.find((c) => c.kind === 'criteria-tagged').details.untested.length, 1, 'ERR1 has no tagged test yet');
});

test('spec repo and code repos: fw link, tags in the code repo, the hub found from there', () => {
  const dir = tmpProject({ way: { topology: 'hub-and-spokes' }, repos: [{ component: 'web', folder: '../shop-web' }] }, { git: true });
  const spoke = path.join(path.dirname(dir), 'shop-web');
  fs.mkdirSync(spoke, { recursive: true });
  git(spoke, ['init', '-q']);
  const req = requirement(dir);
  assert.equal(cli(spoke, ['link', path.relative(spoke, dir), '--component', 'web', '--json']).json().component, 'web');
  write(path.join(spoke, 'src', 'cart.spec.js'), `// ${req}.AC1\n`);
  const t = cli(dir, ['trace', req, '--scan', '--json']).json();
  assert.equal(t.tests[0].component, 'web');
  const s = cli(spoke, ['status', '--json']).json();
  assert.equal(s.project.key, 'TST');
  assert.equal(s.spoke.component, 'web');
});

test('central spec repo: one installation, a project per folder, selection by folder, flag, env and link', () => {
  const ws = fs.mkdtempSync(path.join(base, 'central-'));
  const specs = path.join(ws, 'specs');
  fs.mkdirSync(specs);
  git(specs, ['init', '-q']);
  const init = cli(specs, ['init', '--yes', '--key', 'ORG', '--name', 'Org', '--topology', 'central', '--harness', 'copilot', '--launcher', 'false', '--json']).json();
  assert.equal(init.way.topology, 'central');
  const pay = cli(specs, ['project', 'new', 'PAY', '--name', 'Payments', '--repos', 'backend=../pay-backend', '--json']).json();
  assert.equal(pay.created, 'projects/pay');
  cli(specs, ['project', 'new', 'WEB', '--json']);
  assert.equal(cli(specs, ['project', 'new', 'PAY']).code, 2, 'no duplicate project');
  const list = cli(specs, ['project', 'list', '--json']).json();
  assert.deepEqual(list.members.map((m) => m.key), ['pay', 'web']);
  assert.ok(!fs.existsSync(path.join(specs, 'projects', 'pay', '.framework')), 'the framework is installed once, at the root');
  const ws1 = JSON.parse(fs.readFileSync(path.join(specs, 'pay.code-workspace'), 'utf8'));
  assert.equal(ws1.settings['terminal.integrated.env.linux'].FW_PROJECT, 'pay');

  const key = (dir, args = [], env = {}) => cli(dir, ['status', ...args, '--json'], null, env).json().project.key;
  assert.equal(key(specs), 'ORG');
  assert.equal(key(path.join(specs, 'projects', 'pay')), 'PAY');
  assert.equal(key(specs, ['--project', 'pay']), 'PAY');
  assert.equal(key(specs, [], { FW_PROJECT: 'web' }), 'WEB');
  assert.match(cli(specs, ['status', '--project', 'nope']).err, /no project "nope"/);

  const feat = cli(specs, ['propose', 'new:feature', '--title', 'Refunds', '--set', 'owner=a', '--section', 'Objective=o', '--section', 'Scope=s', '--project', 'pay', '--json'], null, BA).json();
  assert.ok(fs.existsSync(path.join(specs, 'projects', 'pay', feat.path)), 'written into the project, not the root');

  const backend = path.join(ws, 'pay-backend');
  fs.mkdirSync(backend);
  git(backend, ['init', '-q']);
  assert.match(cli(backend, ['link', '../specs']).err, /central spec repo: name the project/);
  const link = cli(backend, ['link', '../specs', '--project', 'pay', '--component', 'backend', '--json']).json();
  assert.equal(link.project, 'PAY');
  assert.equal(JSON.parse(fs.readFileSync(path.join(backend, '.fw', 'repo.json'), 'utf8')).specRepo, '../specs');
  assert.equal(fs.realpathSync(git(backend, ['config', 'core.hooksPath']).stdout.trim()), fs.realpathSync(path.join(specs, '.githooks')));
  assert.equal(key(backend), 'PAY');

  // Hooks at the repository root find the project from the files and remember it.
  const hook = (event, input) => JSON.parse(spawnSync(process.execPath, [path.join(specs, '.framework', 'fw.mjs'), 'hook', event, '--harness', 'claude'], { cwd: specs, input: JSON.stringify({ session_id: 'c1', cwd: specs, ...input }), encoding: 'utf8' }).stdout || '{}');
  const start = hook('session-start', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.match(start.hookSpecificOutput.additionalContext, /Central spec repo with projects: pay \(projects\/pay\), web/);
  const led = hook('pre-tool', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(specs, 'projects', 'pay', 'memory', 'ledger', 'x.jsonl') } });
  assert.equal(led.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(fs.readFileSync(path.join(specs, '.fw-cache', 'sessions', 'claude-c1.project'), 'utf8'), 'pay');
  const eng = hook('pre-tool', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(specs, '.framework', 'fw.mjs') } });
  assert.match(eng.hookSpecificOutput.permissionDecisionReason, /\.framework\/fw\.mjs is read-only/, 'root files stay protected while the session works in a project');

  // Root policy and profiles apply to every project.
  fs.writeFileSync(path.join(specs, 'project', 'policy.yaml'), 'policy: 1\npaths:\n  deny: ["secrets/**"]\n');
  const sec = JSON.parse(spawnSync(process.execPath, [path.join(specs, '.framework', 'fw.mjs'), 'hook', 'pre-tool', '--harness', 'claude'], { cwd: path.join(specs, 'projects', 'web'), input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'c2', cwd: path.join(specs, 'projects', 'web'), tool_name: 'Write', tool_input: { file_path: 'secrets/k.txt' } }), encoding: 'utf8' }).stdout);
  assert.equal(sec.hookSpecificOutput.permissionDecision, 'deny');

  // fw install from a project folder updates the one installation at the root.
  const inst = cli(path.join(specs, 'projects', 'pay'), ['install', '--launcher', 'false', '--json']).json();
  assert.equal(inst.installed, specs);
  assert.match(inst.redirect, /projects\/pay is a project of this central spec repo/);
  assert.equal(cli(path.join(specs, 'projects', 'pay'), ['doctor', '--json']).json().checks.find((c) => c.check === 'framework.lock').ok, true);

  // A commit is checked in each project whose files are staged.
  git(specs, ['config', 'user.email', 'test@example.com']);
  git(specs, ['config', 'user.name', 'Test']);
  const dup = path.join(specs, 'projects', 'pay', 'memory', 'spec', 'features', 'FEAT-PAY-DUPL.md');
  fs.copyFileSync(path.join(specs, 'projects', 'pay', feat.path), dup);
  git(specs, ['add', dup]);
  const pre = spawnSync(process.execPath, [path.join(specs, '.framework', 'fw.mjs'), 'githook', 'pre-commit'], { cwd: specs, encoding: 'utf8' });
  assert.equal(pre.status, 1);
  assert.match(pre.stderr + pre.stdout, /\[PAY\] duplicate id FEAT-PAY-\w+ \(also in memory\/spec\/features\/FEAT-PAY-/, 'the project is named and the clash found, whichever file sorts first');

  // The SDK chooses a project the same way.
  const hub = openHub({ cwd: specs, project: 'web', role: 'business-analyst' });
  assert.equal(hub.root, path.join(specs, 'projects', 'web'));
  assert.ok(hub.skillDirectories().every((d) => d.startsWith(specs + path.sep) && !d.includes('projects')));
});

test('parent and child hubs in separate repos: fw project add, shared policy, cross-project reads', () => {
  const parent = tmpProject({ project: { key: 'PRG', name: 'Programme', defaultArea: 'PRG' } });
  const child = tmpProject();
  const r = cli(parent, ['project', 'add', 'TST', path.relative(parent, child), '--json']).json();
  assert.equal(r.parent, 'PRG');
  const childCfg = JSON.parse(fs.readFileSync(path.join(child, 'project', 'fw.config.json'), 'utf8'));
  assert.equal(childCfg.federation.role, 'child');
  assert.deepEqual(childCfg.federation.parent.inherit, ['policy', 'profiles']);
  const k = cli(parent, ['propose', 'new:knowledge', '--title', 'Glossary', '--section', 'Content=terms', '--json'], null, BA).json();
  assert.ok(k.id, JSON.stringify(k));
  const shown = cli(child, ['show', `prg:${k.id}`, '--json']).json();
  assert.equal(shown.title, 'Glossary');
  const members = cli(parent, ['project', 'list', '--json']).json().members;
  assert.equal(members[0].key, 'tst');
});
