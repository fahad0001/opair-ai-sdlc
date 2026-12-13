// fw — the v4 engine's command line. Hooks, agents, people and git hooks all
// call these commands; every query command has a stable --json output.
import fs from 'node:fs';
import path from 'node:path';
import { openProject, tryOpenProject } from '../lib/project.mjs';
import { api } from '../lib/api.mjs';
import { VERSION, FRAMEWORK_DIR, saveConfig, findRoot } from '../lib/config.mjs';
import { mergeFiles } from '../lib/merge.mjs';
import { runHook } from '../lib/adapters.mjs';
import { FwError, readText, readJson, exists, nowIso, atomicWrite, ensureDir } from '../lib/util.mjs';
import { contextPack } from '../lib/pack.mjs';
import { subItems, contentHash } from '../lib/item.mjs';
import * as evidence from '../lib/evidence.mjs';
import { publish, pullStates, payloadsFor } from '../lib/projections.mjs';
import { AGENT_ROLES } from '../lib/gates.mjs';
import { KINDS, listProfiles, loadProfile } from '../lib/profiles.mjs';
import { stringify as yamlStringify } from '../lib/vendor/yaml.mjs';

// ---------- argument parsing ----------
export function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const val = eq > 0 ? a.slice(eq + 1) : argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      if (key.startsWith('no') && val === true && key.length > 2) {
        flags[key[2].toLowerCase() + key.slice(3)] = false;
        continue;
      }
      flags[key] = flags[key] !== undefined ? [].concat(flags[key], val) : val;
    } else if (a.startsWith('-') && a.length === 2) {
      const map = { j: 'json', h: 'help', v: 'version', f: 'force', y: 'yes' };
      flags[map[a[1]] || a[1]] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}
const many = (v) => (v === undefined ? [] : [].concat(v).flatMap((x) => (typeof x === 'string' ? x.split(',') : [x])).filter((x) => x !== '' && x !== true));
function kv(list) {
  const out = {};
  for (const s of [].concat(list || [])) {
    const i = String(s).indexOf('=');
    if (i < 0) throw new FwError('E_INPUT', `expected key=value, got "${s}"`);
    const k = s.slice(0, i).trim();
    let v = s.slice(i + 1);
    if (/^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
    else if (v === 'null') v = null;
    else if (v === 'true' || v === 'false') v = v === 'true';
    else if (/^[[{]/.test(v.trim())) {
      try {
        v = JSON.parse(v);
      } catch {
        if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
      }
    }
    setPath(out, k, v);
  }
  return out;
}
function setPath(o, k, v) {
  const parts = k.split('.');
  let cur = o;
  for (const p of parts.slice(0, -1)) cur = cur[p] = cur[p] && typeof cur[p] === 'object' ? cur[p] : {};
  cur[parts.at(-1)] = v;
}
function sectionsFrom(list) {
  const out = {};
  for (const s of [].concat(list || [])) {
    const i = String(s).indexOf('=');
    if (i < 0) throw new FwError('E_INPUT', `expected "Section name=text", got "${s}"`);
    let text = s.slice(i + 1);
    if (text.startsWith('@') && exists(text.slice(1))) text = readText(text.slice(1));
    out[s.slice(0, i).trim()] = text.replace(/\\n/g, '\n');
  }
  return out;
}
function linksFrom(list) {
  const out = {};
  for (const s of [].concat(list || [])) {
    const i = String(s).indexOf('=');
    if (i < 0) throw new FwError('E_INPUT', `expected rel=ID[,ID], got "${s}"`);
    out[s.slice(0, i).trim()] = s.slice(i + 1).split(',').map((x) => x.trim()).filter(Boolean);
  }
  return out;
}
function duration(v) {
  if (!v) return undefined;
  const m = String(v).match(/^(\d+)\s*([mhdw]?)$/);
  if (!m) return undefined;
  return Number(m[1]) * ({ m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3, '': 86400e3 }[m[2]] || 86400e3);
}

// ---------- output ----------
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
export const C = { b: (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s), d: (s) => (tty ? `\x1b[2m${s}\x1b[0m` : s), g: (s) => (tty ? `\x1b[32m${s}\x1b[0m` : s), r: (s) => (tty ? `\x1b[31m${s}\x1b[0m` : s), y: (s) => (tty ? `\x1b[33m${s}\x1b[0m` : s), c: (s) => (tty ? `\x1b[36m${s}\x1b[0m` : s) };
function out(v, flags) {
  if (v === undefined) return;
  if (flags.json) process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  else process.stdout.write((typeof v === 'string' ? v : toText(v)) + '\n');
}
function toText(v, ind = '') {
  if (v == null) return `${ind}-`;
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' ? `${ind}- ${toText(x, ind + '  ').trimStart()}` : `${ind}- ${x}`)).join('\n') : `${ind}(none)`;
  if (typeof v === 'object')
    return Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => (x && typeof x === 'object' ? `${ind}${C.c(k)}:\n${toText(x, ind + '  ')}` : `${ind}${C.c(k)}: ${x}`))
      .join('\n');
  return `${ind}${v}`;
}
function gateText(ev) {
  const L = [`${ev.passed ? C.g('PASS') : C.r('FAIL')} ${ev.item} ${ev.title}`];
  for (const c of ev.checks) L.push(`  ${c.passed ? C.g('✓') : c.overridden ? C.y('◐') : c.severity === 'warn' ? C.y('!') : C.r('✗')} ${c.title || c.id}: ${c.message}${c.overridden ? C.y(` (overridden by ${c.overridden.by}: ${c.overridden.reason})`) : ''}`);
  if (ev.approvals?.required?.count) L.push(`  ${ev.approvals.ok ? C.g('✓') : C.r('✗')} approval: ${ev.approvals.required.roles?.join('/') || 'any'} ${ev.approvals.have.length}/${ev.approvals.required.count}`);
  return L.join('\n');
}

// ---------- session registration (role and active item) ----------
function registerSession(p, patch) {
  const sid = process.env.FW_SESSION;
  if (!sid) return;
  const f = path.join(p.paths.sessions, `${sid.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  let s = {};
  try {
    s = readJson(f);
  } catch {
    s = { session: sid, started: nowIso() };
  }
  Object.assign(s, patch, { lastSeen: nowIso() });
  ensureDir(path.dirname(f));
  atomicWrite(f, JSON.stringify(s, null, 2));
}

// ---------- memory writes: fw propose ----------
// Agents propose field-level patches; the engine applies only the change types
// the role may make (policy roles.<role>.memoryTypes) and renders the Markdown.
async function propose(p, pos, flags) {
  const target = pos[0];
  if (!target) throw new FwError('E_INPUT', 'usage: fw propose <ID|new:type> [--title ..] [--set field=value] [--section "Name=text"] [--append "Name=text"] [--link rel=ID] [--state <state>] [--expect-version N] [--review]');
  const role = flags.role || p.actor.role;
  const rr = role ? p.policy.roleRules(role) : null;
  const fields = kv(flags.set);
  const sections = sectionsFrom(flags.section);
  const append = sectionsFrom(flags.append);
  const links = linksFrom(flags.link);
  const isNew = target.startsWith('new:') || p.way.types[target];
  const type = isNew ? target.replace(/^new:/, '') : p.index.get(target)?.type || p.store.get(target).type;
  if (rr && rr.memoryTypes && !rr.memoryTypes.includes(type)) {
    if (!flags.review) throw new FwError('E_POLICY', `role ${role} may not change ${type} items (allowed: ${rr.memoryTypes.join(', ') || 'none'}). Add --review to file a proposal for a person.`);
  }
  if (rr?.requirementFields && type === 'requirement' && !isNew) {
    const bad = [...Object.keys(fields).filter((k) => !rr.requirementFields.includes(k)), ...Object.keys(sections), ...Object.keys(append)];
    if (bad.length && !flags.review) throw new FwError('E_POLICY', `role ${role} may change only ${rr.requirementFields.join(', ')} on requirements (tried: ${bad.join(', ')})`);
  }
  if (flags.review) {
    const op = isNew ? { op: 'create', type, title: flags.title, fields, sections, links, area: flags.area } : { op: 'update', id: target, patch: { title: flags.title, fields, sections, append, links: Object.keys(links).length ? { add: links } : undefined } };
    return p.store.propose({ title: flags.reason || `${role || p.actor.name}: ${isNew ? `new ${type}` : target}`, rationale: flags.rationale, ops: [op] });
  }
  if (isNew) {
    if (!flags.title) throw new FwError('E_INPUT', 'a new item needs --title');
    return p.store.create({ type, title: flags.title, area: flags.area, component: flags.component, owner: flags.owner, fields, sections, links, id: flags.id }, { reason: flags.reason || 'fw propose' });
  }
  const cur = p.store.get(target);
  const res = await p.store.update(target, { title: flags.title, fields, sections, append, links: Object.keys(links).length ? { add: links } : undefined }, { expectedVersion: flags.expectVersion !== undefined ? Number(flags.expectVersion) : cur.version, merge: flags.expectVersion !== undefined ? 'fail' : 'auto', reason: flags.reason || 'fw propose' });
  if (flags.state) return p.gates.transition(target, flags.state, { comment: flags.reason });
  return res;
}

// ---------- queries ----------
function traceOf(p, id) {
  const idx = p.index.ensure();
  const item = p.store.get(id);
  const rec = p.gates.withRecord(item);
  const crit = [];
  for (const [section, prefix] of [['Acceptance criteria', 'AC'], ['Non-acceptance criteria', 'NAC'], ['Happy flows', 'HF'], ['Unhappy flows', 'UF'], ['Error cases', 'ERR'], ['Edge cases', 'EDGE']]) for (const s of subItems(item, section, prefix)) crit.push(s);
  const inbound = idx.inbound.get(item.id) || [];
  const tr = p.trace.forItem(item.id);
  return {
    id: item.id,
    title: item.title,
    type: item.type,
    state: item.state,
    feature: item.fields.feature,
    slices: item.fields.slices,
    criteria: crit.map((c) => ({
      id: c.id,
      text: c.text,
      testCases: inbound.filter((l) => l.rel === 'verifies' && (l.to === c.id || l.to === item.id)).map((l) => l.from),
      design: inbound.filter((l) => l.rel === 'satisfies' && (l.to === c.id || l.to === item.id)).map((l) => l.from),
      taggedTests: tr.tests.filter((t) => t.ref === c.id).map((t) => `${t.file}:${t.line}`),
    })),
    decisions: [...new Set([...(item.links['decided-by'] || []), ...[].concat(item.fields.designImpact?.decisions || [])])],
    design: inbound.filter((l) => l.rel === 'satisfies').map((l) => l.from),
    tests: inbound.filter((l) => l.rel === 'verifies').map((l) => l.from),
    code: tr.code.map((c) => `${c.file}${c.line ? `:${c.line}` : ''}`),
    evidence: (rec.fields.evidence || []).slice(-12).map((e) => ({ type: e.type, result: e.result, slice: e.slice, commit: e.commit, source: e.source, at: e.at })),
    published: rec.fields.published,
  };
}
function impactOf(p, id, depth = 3) {
  const idx = p.index.ensure();
  const seen = new Map([[idx.get(id).id, 0]]);
  let frontier = [idx.get(id).id];
  for (let d = 1; d <= depth; d++) {
    const next = [];
    for (const n of frontier) for (const l of idx.links(n)) {
      const o = (l.dir === 'out' ? l.to : l.from).replace(/\.[A-Za-z]+\d+$/, '');
      if (!seen.has(o) && idx.get(o)) {
        seen.set(o, d);
        next.push(o);
      }
    }
    frontier = next;
  }
  const code = [...seen.keys()].flatMap((x) => p.trace.forItem(x).code.map((c) => c.file));
  return { item: id, touches: [...seen.entries()].filter(([, d]) => d > 0).map(([x, d]) => ({ id: x, distance: d, type: idx.get(x).type, title: idx.get(x).title, state: idx.get(x).state })), code: [...new Set(code)] };
}
function staleTests(p) {
  const idx = p.index.ensure();
  const out = [];
  for (const t of idx.all().filter((r) => r.type === 'test')) {
    for (const target of t.links?.verifies || []) {
      const r = idx.get(target);
      if (r && String(r.updated || '') > String(t.updated || '')) out.push({ test: t.id, requirement: r.id, requirementUpdated: r.updated, testUpdated: t.updated });
    }
  }
  return out;
}

// ---------- audit: changes with no matching record ----------
function audit(p) {
  const idx = p.index.refresh();
  const findings = [];
  for (const r of idx.all()) {
    const events = p.ledger.readItem(r.id).filter((e) => e.type?.startsWith('item.'));
    const last = events.at(-1);
    if (!last) {
      findings.push({ id: r.id, problem: 'no ledger record (created outside fw)' });
      continue;
    }
    if (last.data?.hash && last.data.hash !== r.hash) findings.push({ id: r.id, problem: 'content changed after the last recorded write (edited outside fw)', recorded: last.data.hash, current: r.hash });
    const states = p.ledger.readItem(r.id).filter((e) => e.type === 'gate.passed').map((e) => e.data?.to);
    const lc = p.way.lifecycles?.[p.way.types[r.type]?.lifecycle];
    const gated = (lc?.transitions || []).filter((t) => t.gate && t.to === r.state);
    if (gated.length && !states.includes(r.state)) findings.push({ id: r.id, problem: `state "${r.state}" was reached without a passed gate in the ledger` });
  }
  for (const pr of idx.problems) findings.push({ id: pr.id || pr.path, problem: pr.problem });
  p.ledger.append({ type: 'audit.run', data: { findings: findings.length } });
  return { checked: idx.records.size, findings };
}

// ---------- pull request summary ----------
function prSummary(p, { base = 'origin/main' } = {}) {
  const repos = [{ name: 'hub', dir: p.root }, ...(p.cfg.repos || []).filter((r) => r.folder).map((r) => ({ name: r.component, dir: path.resolve(p.root, r.folder) }))];
  const ids = new Set();
  const { spawnSync } = require_cp();
  for (const r of repos) {
    if (!exists(path.join(r.dir, '.git'))) continue;
    const log = spawnSync('git', ['log', '--format=%s %b', `${base}..HEAD`], { cwd: r.dir, encoding: 'utf8' }).stdout || '';
    const diff = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: r.dir, encoding: 'utf8' }).stdout || '';
    const prefixes = Object.values(p.way.types).map((t) => t.prefix);
    const rx = new RegExp(`\\b(?:${prefixes.join('|')})-[A-Z0-9]+-[0-9A-HJKMNP-TV-Z]{4,8}`, 'g');
    for (const m of (log + '\n' + diff).match(rx) || []) ids.add(m);
  }
  const L = ['<!-- fw pr-summary -->', '### fw check summary', '', '| Item | State | Next gate | Result |', '| --- | --- | --- | --- |'];
  for (const id of ids) {
    const r = p.index.get(id);
    if (!r) continue;
    const next = (p.gates.nextSteps(r.id) || []).find((n) => n.gate);
    L.push(`| ${r.id} ${r.title} | ${r.state} | ${next?.gate || '—'} | ${next?.evaluation ? (next.evaluation.passed ? 'pass' : `fail: ${next.evaluation.blocking.join(', ')}`) : '—'} |`);
  }
  if (!ids.size) L.push('| (no requirement tags found in commits or changed files) | | | |');
  return L.join('\n');
}
let _cp;
function require_cp() {
  return _cp;
}

// ---------- sign-off pack ----------
async function signoff(p, id, flags) {
  const item = p.store.get(id);
  const ids = item.type === 'feature' ? p.index.all().filter((r) => r.type === 'requirement' && (r.fields?.feature === item.id || (r.links?.refines || []).includes(item.id))).map((r) => r.id) : [item.id];
  const L = [`# Sign-off pack: ${item.id} ${item.title}`, '', `${p.cfg.project.name} · ${nowIso().slice(0, 16).replace('T', ' ')} UTC · framework ${VERSION}`, ''];
  for (const rid of ids) {
    const r = p.store.get(rid);
    const rec = p.gates.withRecord(r);
    L.push(`## ${r.id} ${r.title}`, '', `State: ${r.state} · owner: ${typeof r.fields.owner === 'object' ? r.fields.owner?.human : r.fields.owner || '—'} · priority ${r.fields.priority || '—'}`, '');
    for (const g of ['G1', 'G2', 'G3', 'G4']) {
      if (!p.way.gates[g]) continue;
      const ev = p.gates.evaluate(r, g);
      L.push(`- ${g}: ${ev.passed ? 'pass' : `open (${ev.blocking.join(', ')})`}`);
    }
    const ov = rec.fields.overrides || [];
    if (ov.length) L.push('', '**Overrides**', '', ...ov.map((o) => `- ${o.gate}/${o.check} by ${o.by}: ${o.reason} · risk: ${o.risk || '—'} · expires ${o.expires?.slice(0, 10) || 'never'} · evidence: ${String(o.evidence || '').slice(0, 160)}`));
    const ap = rec.fields.approvals || [];
    if (ap.length) L.push('', '**Approvals**', '', ...ap.map((a) => `- ${a.gate || a.topic} by ${a.by} (${a.role}) at ${a.at?.slice(0, 10)}`));
    const ev = (rec.fields.evidence || []).slice(-10);
    if (ev.length) L.push('', '**Evidence**', '', ...ev.map((e) => `- ${e.type} ${e.result}${e.slice ? ` · ${e.slice}` : ''}${e.commit ? ` · ${e.commit.slice(0, 7)}` : ''}${e.ref ? ` · ${e.ref}` : ''}`));
    L.push('');
  }
  // A sign-off pack is a record people refer back to, so it is committed with the memory.
  const file = flags.out ? path.resolve(flags.out) : path.join(p.paths.baselines, 'signoff', `${item.id}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  ensureDir(path.dirname(file));
  atomicWrite(file, L.join('\n') + '\n');
  if (!flags.dryRun) for (const rid of new Set([item.id, ...ids])) await p.gates.evidence(rid, { type: 'signoff-pack', result: 'pass', ref: path.relative(p.root, file), summary: `sign-off pack for ${item.id}` });
  return { file, items: ids };
}

// ---------- queue: decisions waiting for a person ----------
function queue(p) {
  const idx = p.index.ensure();
  const outq = [];
  for (const r of idx.all()) {
    for (const n of p.gates.nextSteps(r.id).filter((x) => x.gate)) {
      const ev = n.evaluation;
      if (ev && ev.checks.every((c) => c.passed || c.overridden || c.severity !== 'error') && !ev.approvals.ok) outq.push({ id: r.id, title: r.title, waiting: `approval of ${n.gate} by ${ev.approvals.required.roles?.join('/') || 'someone'}`, command: `fw approve ${r.id} ${n.gate}` });
    }
  }
  for (const e of p.ledger.read({ type: 'queue.added' })) {
    const resolved = p.ledger.read({ type: 'queue.resolved' }).some((x) => x.data?.key === e.data?.key);
    if (!resolved) outq.push({ id: e.item, title: e.data?.title, waiting: e.data?.reason, due: e.data?.due, command: e.data?.command });
  }
  for (const r of p.runs.list({ state: ['escalated', 'blocked'] })) outq.push({ id: r.item, waiting: `run ${r.id} ${r.state}: ${r.reason || 'needs a decision'}`, command: `fw run status ${r.item}` });
  return outq;
}

// ---------- reports ----------
function reportModels(p) {
  const sessions = p.ledger.read({ type: 'session.started' });
  const byRole = {};
  for (const s of sessions) {
    const role = s.actor?.role || s.data?.role || 'unknown';
    const k = `${role}|${s.data?.model || 'unknown'}`;
    byRole[k] = byRole[k] || { role, model: s.data?.model || 'unknown', sessions: 0 };
    byRole[k].sessions++;
  }
  const checks = p.ledger.read({ type: ['gate.checked', 'gate.passed', 'gate.failed'] });
  const byGate = {};
  for (const c of checks) {
    const role = c.actor?.role || 'person';
    const g = (byGate[`${role}|${c.data?.gate}`] ||= { role, gate: c.data?.gate, passed: 0, failed: 0 });
    if (c.type === 'gate.passed' || c.data?.passed) g.passed++;
    else g.failed++;
  }
  const loops = {};
  for (const c of checks.filter((x) => x.type !== 'gate.passed' && !x.data?.passed)) loops[c.item] = (loops[c.item] || 0) + 1;
  const escalations = p.ledger.read({ type: 'escalation.recommended' }).length;
  return { runs: Object.values(byRole), firstPass: Object.values(byGate).map((g) => ({ ...g, rate: g.passed + g.failed ? Math.round((100 * g.passed) / (g.passed + g.failed)) : null })), loopsPerItem: loops, escalations };
}

// ---------- the command table ----------
const COMMANDS = [];
const cmd = (name, group, usage, summary, run, opts = {}) => COMMANDS.push({ name, group, usage, summary, run, ...opts });

cmd('init', 'Setup', 'init [dir] [--key K --name N --documents ieee --methodology kanban --team solo --topology single-repo|monorepo|hub-and-spokes|multi-repo|central|federated --harness copilot,claude] [--yes]', 'first-run wizard: project settings into project/fw.config.json, tokens into .env', async (_p, pos, flags) => {
  const { init } = await import('../lib/install.mjs');
  return init(pos[0] || '.', flags);
}, { noProject: true });
cmd('install', 'Setup', 'install [--target <hub>] [--harness copilot,claude,opencode,codex] [--version 4.0.0]', 'copy the managed files into a hub, write framework.lock, install git hooks and the launcher', async (_p, pos, flags) => {
  const { install } = await import('../lib/install.mjs');
  return install(flags.target || pos[0] || '.', flags);
}, { noProject: true });
cmd('upgrade', 'Setup', 'upgrade --from <framework repo or package dir> [--dry-run]', 'three-way merge of managed files against framework.lock, run migrations, fw check, leave a branch', async (_p, pos, flags) => {
  const { upgrade } = await import('../lib/install.mjs');
  return upgrade(process.cwd(), flags);
}, { noProject: true });
cmd('link', 'Setup', 'link <path to spec repo> [--project key] [--component frontend] [--test "npm test"]', 'link this code repo to its hub (.fw/repo.json) and install its git hooks; --project names the project in a central spec repo', async (_p, pos, flags) => {
  const { linkRepo } = await import('../lib/install.mjs');
  return linkRepo(process.cwd(), pos[0], flags);
}, { noProject: true });
cmd('project', 'Setup', 'project [list | new <KEY> | add <KEY> <path>] [--name text] [--documents ieee] [--methodology kanban] [--team solo] [--topology hub-and-spokes] [--repos frontend=../web] [--owner name] [--no-inherit]', 'projects of a central spec repo or a parent hub: list them, create one under projects/<key>, or add an existing hub as a child', async (p, pos, flags) => {
  const { newProject, addProject } = await import('../lib/install.mjs');
  const { isCentral, loadConfig } = await import('../lib/config.mjs');
  const parent = p.federation.parentRoot();
  const central = isCentral(p.cfg) ? p.root : parent && isCentral(loadConfig(parent)) ? parent : null;
  const action = pos[0] || 'list';
  if (action === 'new') return newProject(central || p.root, pos[1], flags);
  if (action === 'add') return addProject(p.root, pos[1], pos[2], flags);
  if (action === 'list') {
    const home = central ? openProject({ cwd: central, harness: p.harness }) : p;
    return { central: !!central, root: home.root, ...api.federation(home) };
  }
  throw new FwError('E_INPUT', 'usage: fw project [list | new <KEY> | add <KEY> <path>]');
});
cmd('agents', 'Setup', 'agents [--harness copilot,claude,opencode,codex]', 'regenerate agent files from templates and the model tiers in project/fw.config.json', async (p, pos, flags) => {
  const { writeAgents } = await import('../lib/install.mjs');
  return writeAgents(p.root, { cfg: p.cfg, harnesses: many(flags.harness).length ? many(flags.harness) : p.cfg.harnesses });
});
cmd('doctor', 'Setup', 'doctor [--fix]', 'framework and schema versions, managed-file edits, hooks, tokens, index, problems', async (p, pos, flags) => {
  const { doctor } = await import('../lib/install.mjs');
  return doctor(p, flags);
});
cmd('status', 'Setup', 'status [ID]', 'project summary, or where one item stands', (p, pos, flags) => {
  if (pos[0]) return { ...traceOf(p, pos[0]), next: p.gates.nextSteps(pos[0]).map((n) => ({ to: n.to, gate: n.gate, passed: n.evaluation?.passed, blocking: n.evaluation?.blocking })) };
  const s = api.status(p);
  if (flags.json) return s;
  return [`${C.b(s.project.name)} (${s.project.key}) · fw ${VERSION} · ${Object.values(s.way).join(' / ')} · autonomy ${p.cfg.autonomy?.level}${p.cfg.autonomy?.killSwitch ? C.r(' · KILL SWITCH ON') : ''}`, `memory: ${s.stats.items} items (${Object.entries(s.stats.byType).map(([t, n]) => `${n} ${t}`).join(', ') || 'none'}) · index ${s.stats.engine}`, s.runs.length ? `runs: ${s.runs.map((r) => `${r.id} ${r.item} ${r.state}`).join('; ')}` : '', queue(p).length ? C.y(`waiting for a person: ${queue(p).length} (fw queue)`) : '', s.problems.length ? C.r(`problems: ${s.problems.length} (fw doctor)`) : ''].filter(Boolean).join('\n');
});
cmd('version', 'Setup', 'version', 'print the engine version', () => VERSION, { noProject: true });

cmd('context', 'Memory', 'context <ID|text> --for <role> [--slice <component>] [--budget 4000] [--untested]', 'a budgeted context pack ending with the next step and the skill for it', (p, pos, flags) => {
  const role = flags.for || flags.role || p.actor.role;
  registerSession(p, { role, item: pos[0] });
  const r = contextPack(p, pos.join(' '), { role, slice: flags.slice, budget: flags.budget ? Number(flags.budget) : undefined, untestedOnly: !!flags.untested });
  return flags.json ? r : r.text;
});
cmd('show', 'Memory', 'show <ID> [--section <name>] [--full]', 'an item: digest by default, one section or the full text on request', (p, pos, flags) => {
  const it = p.store.get(pos[0]);
  const rec = p.index.get(it.id);
  if (flags.json) return flags.full || flags.section ? it : { id: it.id, type: it.type, title: it.title, state: it.state, version: it.version, digest: rec?.summary, fields: it.fields, links: it.links, sections: Object.keys(it.sections).filter(Boolean) };
  if (flags.section) {
    const want = String(flags.section).toLowerCase();
    const name = Object.keys(it.sections).find((k) => k.toLowerCase() === want || k.toLowerCase().startsWith(want) || { ac: 'acceptance criteria', err: 'error cases', edge: 'edge cases', uf: 'unhappy flows', hf: 'happy flows', nac: 'non-acceptance criteria' }[want] === k.toLowerCase());
    if (!name) throw new FwError('E_NOT_FOUND', `${it.id} has no section "${flags.section}". Sections: ${Object.keys(it.sections).filter(Boolean).join(', ')}`);
    return `## ${name}\n${it.sections[name]}`;
  }
  const L = [`${C.b(it.id)} ${it.title}`, C.d(`${it.type} · ${it.state} · v${it.version} · ${rec?.path || ''}`), rec?.summary ? `\n${rec.summary}\n` : ''];
  for (const [k, v] of Object.entries(it.fields)) if (!['created', 'updated'].includes(k)) L.push(`${C.c(k)}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  for (const [r, t] of Object.entries(it.links)) L.push(`${C.c(r)} → ${t.join(', ')}`);
  if (flags.full) for (const [k, v] of Object.entries(it.sections)) if (k) L.push(`\n## ${k}\n${v}`);
  else L.push(C.d(`sections: ${Object.keys(it.sections).filter(Boolean).join(', ')} · fw show ${it.id} --section <name> | --full`));
  return L.filter((x) => x !== '').join('\n');
});
cmd('query', 'Memory', 'query <trace|impact|stale|list|aliases|links> [ID] [--type ..] [--state ..] [--json]', 'structured queries over the graph index (stable --json)', (p, pos, flags) => {
  const kind = pos[0];
  if (kind === 'trace') return traceOf(p, pos[1]);
  if (kind === 'impact') return impactOf(p, pos[1], Number(flags.depth || 3));
  if (kind === 'stale') return staleTests(p);
  if (kind === 'links') return p.index.links(pos[1]);
  if (kind === 'aliases') return p.index.all().filter((r) => r.aliases && JSON.stringify(r.aliases).includes(pos[1] || '')).map((r) => ({ id: r.id, aliases: r.aliases }));
  if (kind === 'list' || !kind) return api.query(p, { type: flags.type, state: flags.state, owner: flags.owner, component: flags.component, text: flags.text, linkedTo: flags.linkedTo, rel: flags.rel, missing: flags.missing, limit: flags.limit, sort: flags.sort }).map((r) => ({ id: r.id, type: r.type, state: r.state, title: r.title }));
  throw new FwError('E_INPUT', 'query kinds: trace, impact, stale, list, aliases, links');
});
cmd('search', 'Memory', 'search <text> [--limit 15] [--federated] [--derived]', 'hybrid search: exact ID, full text, vectors (if on), fused; --federated adds parent and child hubs', (p, pos, flags) => {
  const hits = flags.federated ? api.search(p, { q: pos.join(' '), limit: flags.limit || 15, federated: true }) : p.index.search(pos.join(' '), { limit: Number(flags.limit || 15) });
  if (flags.derived) {
    const { searchDerived } = derivedApi(p);
    return { hits, hints: searchDerived(pos.join(' ')) };
  }
  return hits;
});
cmd('propose', 'Memory', 'propose <ID|new:type> [--title T] [--set k=v] [--section "Name=text"] [--append "Name=text"] [--link rel=ID] [--state S] [--expect-version N] [--review]', 'field-level memory change; fw renders the Markdown and checks the role scope', (p, pos, flags) => propose(p, pos, flags));
cmd('relate', 'Memory', 'relate <FROM> <rel> <TO[,TO]> [--remove]', 'add or remove a typed link', (p, pos, flags) => api.link(p, { from: pos[0], rel: pos[1], to: pos[2], remove: !!flags.remove }));
cmd('move', 'Memory', 'move <ID> <state> [--dry-run]', 'move an item through its lifecycle; the gate applies', (p, pos, flags) => api.transition(p, { id: pos[0], to: pos[1], dryRun: flags.dryRun, comment: flags.reason }));
cmd('history', 'Memory', 'history <ID>', 'versions and ledger events of an item', (p, pos) => ({ versions: api.history(p, { id: pos[0] }), ledger: p.ledger.readItem(pos[0]).slice(-40).map((e) => ({ ts: e.ts, type: e.type, by: e.actor?.name, role: e.actor?.role, data: e.data })) }));
cmd('proposals', 'Memory', 'proposals [apply|reject <P-ID>] [--reason ..]', 'change proposals waiting for review', async (p, pos, flags) => (pos[0] === 'apply' ? api.apply(p, { proposal: pos[1] }) : pos[0] === 'reject' ? api.reject(p, { proposal: pos[1], reason: flags.reason }) : api.proposals(p, { state: flags.state || 'open' })));
cmd('baseline', 'Memory', 'baseline [create <name>|list|show <name>|diff <a> [b]]', 'named snapshots for "as of" views', (p, pos, flags) => api.baseline(p, { action: pos[0] || 'list', name: pos[1], from: pos[1], to: pos[2], note: flags.note, types: many(flags.type) }));
cmd('trace', 'Memory', 'trace [ID] [--scan]', 'find trace tags in every code repo and commit message', (p, pos, flags) => {
  p.trace.scan({ force: !!flags.scan });
  return pos[0] ? p.trace.forItem(pos[0]) : { files: Object.keys(p.trace.data).length, items: Object.keys(p.trace.byItem()).length };
});
cmd('index', 'Memory', 'index [rebuild|embed|stats]', 'rebuild the local graph index, embed changed items, show counts', (p, pos) => {
  if (pos[0] === 'rebuild') p.index.refresh({ force: true });
  if (pos[0] === 'embed') return p.index.embedAll();
  return p.index.ensure().stats();
});
cmd('consolidate', 'Memory', 'consolidate <find-base|import|match|merge|report> ...', 'merge several memories into one: importers, identity matching, three-way merge, reviewed report', async (p, pos, flags) => {
  const c = await import('../lib/consolidate.mjs');
  return c.run(p, pos, flags);
});
cmd('derive', 'Memory', 'derive --from <file.json> --source <name> | derive list', 'add AI-extracted entities (L5: hints only, never gates or projections)', (p, pos, flags) => {
  const d = derivedApi(p);
  return pos[0] === 'list' ? d.list() : d.add(flags.from, flags.source);
});

cmd('check', 'Gates', 'check <gate> [ID] | check --repo <name> [--base <ref>]', 'run a gate (G1..G5, feature-ready, prototype-ready, ...) or the code-repo check', async (p, pos, flags) => {
  if (flags.repo) {
    const { repoCheck } = await import('../lib/install.mjs');
    const r = repoCheck(p, { repo: flags.repo, base: flags.base });
    if (!r.passed) process.exitCode = 1;
    return r;
  }
  let [gate, id] = pos;
  if (gate && !p.way.gates[gate] && p.index.get(gate)) [gate, id] = [id, gate];
  if (!id) throw new FwError('E_INPUT', 'usage: fw check <gate> <ID>');
  if (!gate) return api.check(p, { id });
  const ev = p.gates.evaluate(id, gate);
  p.ledger.append({ type: 'gate.checked', item: p.index.get(id)?.id || id, data: { gate, passed: ev.passed, blocking: ev.blocking } });
  const streak = ev.passed ? 0 : p.gates.failureStreak(id, gate);
  const n = p.cfg.models?.escalateAfterFailures ?? 2;
  if (!ev.passed && streak === n) {
    ev.escalation = `This gate failed ${n} times in a row: switch to the strong variant of the role (e.g. developer-strong) in the agent picker.`;
    p.ledger.append({ type: 'escalation.recommended', item: id, data: { gate, streak } });
  } else if (!ev.passed && streak > n) {
    ev.escalation = `Failed ${streak} times: queued for a person instead of another loop (fw queue).`;
    p.ledger.append({ type: 'queue.added', item: id, data: { key: `${id}:${gate}:${streak}`, title: `${id} ${gate} keeps failing`, reason: `${gate} failed ${streak} times: ${ev.blocking.join(', ')}`, command: `fw check ${gate} ${id}` } });
  }
  if (!ev.passed) process.exitCode = 1;
  return flags.json ? ev : gateText(ev) + (ev.escalation ? '\n' + C.y(ev.escalation) : '');
});
cmd('approve', 'Gates', 'approve <ID> <gate> [--role owner|architect|..] [--comment ..]', 'record an approval (a ledger record, never a field)', (p, pos, flags) => api.approve(p, { id: pos[0], gate: pos[1], role: flags.role, comment: flags.comment }));
cmd('attest', 'Gates', 'attest <ID> <topic> [--role verifier] [--comment ..]', 'record an attestation, e.g. the verifier verdict', (p, pos, flags) => api.approve(p, { id: pos[0], gate: null, topic: pos[1], attest: true, role: flags.role, comment: flags.comment }));
cmd('override', 'Gates', 'override <ID> <gate> [check|*] --reason ".." --risk ".." [--expires 14d] [--follow-up ".."] [--evidence ".."]', 'continue without a passing check, visibly: who, reason, risk, expiry, failing output', (p, pos, flags) => p.gates.override(pos[0], pos[1], pos[2] || '*', { reason: flags.reason, risk: flags.risk, evidence: flags.evidence, followUp: flags.followUp, expiresDays: flags.expires ? Math.round(duration(flags.expires) / 86400e3) : undefined }));
cmd('queue', 'Gates', 'queue [resolve <key>]', 'decisions and approvals waiting for a person', (p, pos) => {
  if (pos[0] === 'resolve') {
    p.ledger.append({ type: 'queue.resolved', data: { key: pos[1] } });
    return { resolved: pos[1] };
  }
  return queue(p);
});
cmd('audit', 'Gates', 'audit', 'find changes whose content has no matching record in the ledger', (p) => audit(p));
cmd('pr-summary', 'Gates', 'pr-summary [--base origin/main]', 'a check summary block for the pull request description', (p, pos, flags) => prSummary(p, { base: flags.base }));

cmd('evidence', 'Evidence', 'evidence <watch|show|wait|pull|add|list> ...', 'build and quality results from the code repos, as digests', async (p, pos, flags) => {
  const [sub, a] = pos;
  if (sub === 'watch') {
    if (flags.detach) return { pid: evidence.startWatchDetached(p, { repo: flags.repo, commit: a, branch: flags.branch, base: flags.base, session: flags.session }) };
    const r = await evidence.watch(p, { repo: flags.repo, commit: a, branch: flags.branch, base: flags.base, session: flags.session });
    return r.digest;
  }
  if (sub === 'show') {
    const r = evidence.show(p, { repo: flags.repo, commit: a, full: !!flags.full });
    if (!r) throw new FwError('E_NOT_FOUND', `no evidence for ${a} yet${evidence.pending(p).some((x) => x.commit.startsWith(a)) ? ' (a watcher is still waiting for the build)' : ''}`);
    return flags.json || flags.full ? r : r.digest;
  }
  if (sub === 'wait') {
    const r = await evidence.waitFor(p, { commit: a, repo: flags.repo, maxMs: duration(flags.max || '20m') });
    if (!r) throw new FwError('E_TIMEOUT', `no evidence for ${a} within ${flags.max || '20m'}`);
    return r.digest;
  }
  if (sub === 'pull') {
    const repo = evidence.repoConfig(p, flags.repo);
    if (!repo?.folder) throw new FwError('E_INPUT', 'evidence pull needs --repo <component> with a folder in "repos"');
    const { spawnSync } = await import('node:child_process');
    const commit = a || spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo.folder, encoding: 'utf8' }).stdout.trim();
    const branch = flags.branch || spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo.folder, encoding: 'utf8' }).stdout.trim();
    const res = await evidence.collect(p, { repo: flags.repo, commit, branch });
    return (await evidence.record(p, res)).digest;
  }
  if (sub === 'add') return p.gates.evidence(a, { type: flags.type, result: flags.result, ref: flags.ref, summary: flags.summary, slice: flags.slice, commit: flags.commit, source: flags.source || 'local', metrics: flags.metric ? kv(flags.metric) : undefined });
  if (sub === 'list' || !sub) return { watching: evidence.pending(p), recent: p.ledger.read({ type: 'evidence.digest', limit: 20 }).map((e) => e.data) };
  throw new FwError('E_INPUT', 'evidence: watch, show, wait, pull, add, list');
});

cmd('generate', 'Deliverables', 'generate <deliverable> [--format md|html|json] [--out file]', 'render a document set deliverable from memory (SRS, SDD, STD, or any deliverable of your document set)', (p, pos, flags) => api.doc(p, { name: pos[0], format: flags.format, write: true, out: flags.out }));
cmd('publish', 'Deliverables', 'publish <deliverable> [--dry-run | --apply] [--id ID]', 'project items through a mapping; dry run by default, --apply publishes drafts via the connector', async (p, pos, flags) => {
  return publish(p, pos[0], { ids: many(flags.id), dryRun: !flags.apply });
}, { alias: 'project' });
cmd('pull', 'Deliverables', 'pull <deliverable>', 'pull back remote IDs, review states and drift for a published deliverable', (p, pos) => pullStates(p, pos[0]));
cmd('preview', 'Deliverables', 'preview <ID> [--deliverable name]', 'show the payloads an item projects to', (p, pos, flags) => payloadsFor(p, p.store.get(pos[0]), { only: flags.deliverable }).map((x) => ({ deliverable: x.deliverable, ...x.payload })));
cmd('signoff', 'Deliverables', 'signoff <FEAT-|REQ-ID> [--dry-run] [--out file]', 'generate the sign-off pack (gates, approvals, overrides, evidence)', (p, pos, flags) => signoff(p, pos[0], flags));

cmd('run', 'Automation', 'run <start|status|note|block|finish|brief|handoff|metrics> [ID] ...', 'autonomous runs: contracts, receipts, budgets, hand-offs', async (p, pos, flags) => {
  if (p.cfg.autonomy?.killSwitch && pos[0] === 'start') throw new FwError('E_POLICY', 'the automation kill switch is on (autonomy.killSwitch in project/fw.config.json)');
  return api.run(p, { action: pos[0], id: pos[1], text: pos.slice(2).join(' ') || flags.text, reason: flags.reason, decision: flags.decision, role: flags.role, task: flags.task, formation: flags.formation, abandon: flags.abandon });
});
cmd('contract', 'Automation', 'contract <ID> [--goal text] [--scope glob]... [--protected glob]... [--input-domain text] [--acceptance text]... [--verify cmd]... [--attempts n] [--minutes n] [--decision text]... [--done-when receipt:pass|attest:review]... [--formation solo|pair|squad|swarm] [--set JSON]', 'the task contract for a run: acceptance, verify commands, scope, budget, human decisions', (p, pos, flags) => {
  // Readable flags build the same patch as --set; repeat a flag for a list.
  const patch = flags.set ? (typeof flags.set === 'string' ? JSON.parse(flags.set) : flags.set) : {};
  const listOf = (v) => (v === undefined ? undefined : [].concat(v).map(String));
  for (const [flag, key] of [['scope', 'scope'], ['protected', 'protected'], ['acceptance', 'acceptance'], ['verify', 'verify'], ['decision', 'decisions'], ['doneWhen', 'doneWhen']]) if (flags[flag] !== undefined) patch[key] = listOf(flags[flag]);
  if (flags.goal !== undefined) patch.goal = String(flags.goal);
  if (flags.inputDomain !== undefined) patch.inputDomain = String(flags.inputDomain);
  if (flags.formation !== undefined) patch.formation = String(flags.formation);
  if (flags.attempts !== undefined || flags.minutes !== undefined) patch.budget = { ...(patch.budget || {}), ...(flags.attempts !== undefined ? { attempts: Number(flags.attempts) } : {}), ...(flags.minutes !== undefined ? { minutes: Number(flags.minutes) } : {}) };
  return api.contract(p, { id: pos[0], set: Object.keys(patch).length ? patch : undefined });
});
cmd('verify', 'Automation', 'verify <ID>', 'run the contract verify commands and write a signed receipt (prove it)', (p, pos, flags) => api.verify(p, { id: pos[0], timeoutSec: flags.timeout }));
cmd('lease', 'Automation', 'lease <glob> [--release] [--minutes 60]', 'claim an area (or a requirement) so two runs never collide', (p, pos, flags) => (pos[0] ? api.claim(p, { glob: pos[0], release: !!flags.release, minutes: flags.minutes }) : api.leases(p)));
cmd('kill', 'Automation', 'kill <on|off>', 'the one switch that stops all automation', (p, pos) => {
  p.cfg.autonomy = { ...(p.cfg.autonomy || {}), killSwitch: pos[0] !== 'off' };
  const raw = JSON.parse(readText(p.paths.config));
  raw.autonomy = { ...(raw.autonomy || {}), killSwitch: pos[0] !== 'off' };
  saveConfig(p.root, raw);
  p.ledger.append({ type: 'automation.kill-switch', data: { on: pos[0] !== 'off' } });
  return { killSwitch: pos[0] !== 'off' };
});
cmd('retro', 'Automation', 'retro [--since 2026-01-01]', 'the scheduled retro job: failures by cause, loops, overrides, escalations; learning candidates', async (p, pos, flags) => {
  const { retro } = await import('../lib/retro.mjs');
  return retro(p, { since: flags.since, apply: !flags.dryRun });
});
cmd('report', 'Automation', 'report <models|loops>', 'runs per role and model tier, first-pass gate rate, escalations, loops', (p, pos) => {
  const r = reportModels(p);
  return pos[0] === 'loops' ? r.loopsPerItem : r;
});
cmd('upstream', 'Automation', 'upstream', 'bundle framework-scoped learnings and overlay patches for the framework maintainers', async (p) => {
  const { upstream } = await import('../lib/retro.mjs');
  return upstream(p);
});
cmd('incubate', 'UX', 'incubate <PROTO-ID> --repo <component> [--branch name] [--dry-run]', 'move kept and refactored prototype components into a code repo on a generated branch', async (p, pos, flags) => {
  const { incubate } = await import('../lib/incubate.mjs');
  return incubate(p, pos[0], flags);
});
cmd('design', 'UX', 'design <check [files]|system|tokens|deal [ID]|directions|pairings|rules|render <url|file>|search <words>|snapshot <file>|compare <file>> ...', 'the design kit: lint, tokens and DESIGN.md, directions, render checks', (p, pos, flags) => {
  const [action, ...rest] = pos;
  if (action === 'search') return api.design(p, { action, ...flags, query: flags.query || rest.join(' ') });
  if (action === 'render') return api.design(p, { action, ...flags, target: flags.target || flags.url || rest[0] });
  if (action === 'snapshot' || action === 'compare') return api.design(p, { action, ...flags, file: flags.file || rest[0] });
  if (action === 'deal') {
    // deal <ID>: the brief comes from the item's own words unless --brief is given.
    let brief = flags.brief;
    if (rest[0] && !brief) {
      const it = p.store.get(rest[0]);
      brief = [it.title, it.sections.Objective, it.sections.Statement, it.sections.Scope, it.sections.Screens].filter(Boolean).join(' ');
    }
    return api.design(p, { action, ...flags, brief, product: flags.product || p.cfg.design?.product });
  }
  return api.design(p, { action, files: rest.length ? rest : undefined, ...flags });
});
cmd('prefer', 'Preferences', 'prefer "<statement>" [--category ..] [--scope user|project|team] [--strength must|should]', 'record a preference (guardrails may refuse it)', (p, pos, flags) => api.prefer(p, { statement: pos.join(' '), category: flags.category, scope: flags.scope, strength: flags.strength, check: flags.check }));
cmd('prefs', 'Preferences', 'prefs [list|show|promote|retire|learn] [ID]', 'preferences in effect, candidates, learning', async (p, pos, flags) => {
  if (!pos[0] || pos[0] === 'list') return api.preferences(p, { role: flags.role, all: !!flags.all, scope: flags.scope });
  if (pos[0] === 'learn') return api.learnPreferences(p, { from: flags.from });
  return api.preference(p, { id: pos[1], action: pos[0], reason: flags.reason, to: flags.to });
});
cmd('policy', 'Guardrails', 'policy [explain|check --kind shell --command ".." --role developer]', 'the effective guardrails and why something is allowed or refused', (p, pos, flags) => (pos[0] === 'check' ? api.policy(p, { tool: flags.tool, kind: flags.kind, command: flags.command, paths: many(flags.path), role: flags.role }) : p.policy.explain()));
cmd('profiles', 'Guardrails', 'profiles [documents|methodology|team|topology]', 'available way-of-working profiles', (p, pos) => api.profiles(p, { kind: pos[0] }));
cmd('way', 'Guardrails', 'way', 'the composed way of working: types, lifecycles, gates, deliverables', (p) => api.way(p));
cmd('profile', 'Guardrails', 'profile <list [kind] | new <documents|methodology|team|topology> <name> [--from base] [--title ".."] [--use]>', 'list profiles, or start your own profile from a shipped one (your document set, methodology, team shape or topology)', (p, pos, flags) => {
  const kindOf = (k) => ({ document: 'documents', documents: 'documents', methodology: 'methodology', methodologies: 'methodology', team: 'team', teams: 'team', topology: 'topology', topologies: 'topology' })[String(k || '').toLowerCase()];
  const dirs = { documents: 'documents', methodology: 'methodologies', team: 'teams', topology: 'topologies' };
  const projDir = path.join(p.root, 'project', 'profiles');
  if (!pos[0] || pos[0] === 'list') {
    const kinds = pos[1] ? [kindOf(pos[1])] : KINDS;
    return Object.fromEntries(kinds.map((k) => [k, { inUse: p.cfg.way?.[k], available: listProfiles(k, projDir) }]));
  }
  if (pos[0] !== 'new') throw new FwError('E_INPUT', 'fw profile list [kind] | fw profile new <kind> <name> [--from base] [--use]');
  const kind = kindOf(pos[1]);
  const name = pos[2];
  if (!kind || !name || !/^[a-z][a-z0-9-]*$/.test(name)) throw new FwError('E_INPUT', 'fw profile new <documents|methodology|team|topology> <name: lowercase letters, digits, dashes> [--from base]');
  const from = flags.from || p.cfg.way?.[kind] || (kind === 'documents' ? 'ieee' : undefined);
  const base = loadProfile(kind, from, projDir);
  const file = path.join(projDir, dirs[kind], `${name}.yaml`);
  if (exists(file) && !flags.force) throw new FwError('E_EXISTS', `${path.relative(p.root, file)} exists; use --force to overwrite`);
  const head = [
    `# Your own ${kind} profile, started from "${from}". The project owns this file; upgrades never touch it.`,
    `# It inherits everything from "${from}" (extends) and overrides what you write here: lists such as`,
    '# deliverables are replaced as a whole, maps (types, gates, lifecycles, board, cadence) are merged key by key,',
    '# and `remove: { types: [risk] }` drops inherited keys. Check the result with `fw way`.',
  ];
  let body;
  if (kind === 'documents') {
    head.push(
      '#',
      '# Deliverables are the documents `fw generate <name>` renders from memory. Each section is one of:',
      '#   { title, text }                                       fixed text; {{project.name}} is replaced',
      '#   { title, items: { type, state: [..], groupBy, fields: [..], include: [section names] } }',
      '#   { title, matrix: { rows: requirement, cols: test, rel: verifies } }',
      '# Rename documents and sections to your organisation\'s pattern; the memory model stays the same.',
    );
    body = { name, title: flags.title || `${name} document set`, extends: from, deliverables: structuredClone(base.deliverables || []) };
  } else {
    body = { name, title: flags.title || `${name} (${kind})`, extends: from };
  }
  ensureDir(path.dirname(file));
  atomicWrite(file, `${head.join('\n')}\n${yamlStringify(body)}`);
  if (flags.use) {
    const cfg = { ...p.cfg, way: { ...p.cfg.way, [kind]: name } };
    saveConfig(p.root, cfg);
  }
  return { created: path.relative(p.root, file), kind, name, from, inUse: !!flags.use, next: flags.use ? 'fw way' : `set "way": { "${kind}": "${name}" } in project/fw.config.json (or rerun with --use), then fw way` };
});
cmd('connector', 'Integration', 'connector [<name> [describe|check|publish --names a,b [--apply]]]', 'list connectors; describe or check one; publish generated documents through a document connector (confluence, markdown)', async (p, pos, flags) => {
  if (pos[1] === 'check') {
    const d = await api.connector(p, { name: pos[0], action: 'describe' });
    return { connector: pos[0], ok: !d.problems?.length, problems: d.problems || [] };
  }
  return api.connector(p, { name: pos[0], action: pos[1] || 'describe', ids: flags.ids, names: flags.names, item: flags.item, apply: !!flags.apply });
});
cmd('dashboard', 'Integration', 'dashboard [--port 4870] [--export file.html] [--open]', 'the realtime memory dashboard (localhost, live over server-sent events)', async (_p, pos, flags) => {
  const { serveDashboard, exportDashboard } = await import('../dashboard/server.mjs');
  if (flags.export) return exportDashboard({ cwd: process.cwd(), file: flags.export });
  return serveDashboard({ cwd: process.cwd(), port: Number(flags.port || 0) || undefined, host: flags.host, open: !!flags.open });
}, { noProject: true });
cmd('mcp', 'Integration', 'mcp', 'serve the same commands as MCP tools (switch: capabilities.mcp)', async (_p, pos, flags) => {
  const { serveMcp } = await import('../lib/mcp.mjs');
  return serveMcp({ cwd: flags.dir || process.cwd() });
}, { noProject: true });
cmd('hook', 'Integration', 'hook <event> [--harness copilot|claude|opencode|codex] [--role developer]', 'called by agent hooks: reads the event JSON on stdin, writes one JSON answer', async (_p, pos, flags) => {
  const r = await runHook(flags.harness || process.env.FW_HARNESS || 'copilot', pos[0], { role: flags.role });
  if (r.stdout) process.stdout.write(r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr + '\n');
  process.exitCode = r.exitCode;
}, { noProject: true });
cmd('githook', 'Integration', 'githook <pre-commit|commit-msg|pre-push> [args]', 'called by the managed git hooks', async (_p, pos) => {
  const { gitHook } = await import('../lib/githooks.mjs');
  const r = await gitHook(pos[0], pos.slice(1));
  if (r.message) process.stderr.write(r.message + '\n');
  process.exitCode = r.exitCode;
}, { noProject: true });
cmd('merge-driver', 'Integration', 'merge-driver <base> <ours> <theirs> [path]', 'git merge driver for memory files (field, section and link merge)', (_p, pos) => {
  process.exitCode = mergeFiles(fs, pos[0], pos[1], pos[2], pos[3]);
}, { noProject: true });
cmd('routing', 'Integration', 'routing [--check results.json] [--skill name]', 'skill-routing tests: list the test prompts, or score results', async (_p, pos, flags) => {
  const { routingTests } = await import('../lib/routing-test.mjs');
  return routingTests(flags);
}, { noProject: true });
cmd('run-agent', 'Integration', 'run-agent <role> <ID> [--harness claude|copilot|codex|opencode] [--sdk] [--prompt text] [--model m] [--budget minutes] [--dry-run]', 'one unattended agent run through an agent CLI, or through its SDK with --sdk; same agents, skills, hooks and memory', async (p, pos, flags) => {
  const [role, id] = pos;
  if (!role || !id) throw new FwError('E_INPUT', 'usage: fw run-agent <role> <ID> [--harness claude|copilot|codex|opencode] [--sdk]');
  const { readLock, agentVariants } = await import('../lib/install.mjs');
  const installed = readLock(p.root)?.harnesses || p.cfg.harnesses || [];
  if (flags.sdk) {
    const { CLIS } = await import('../lib/runtime.mjs');
    const sdk = flags.harness || p.cfg.runtime?.defaultCli || installed.find((x) => CLIS.includes(x)) || 'claude';
    const { openHub, runAgent, unattendedPrompt } = await import('../sdk/index.mjs');
    const hub = openHub({ cwd: p.spoke?.path || p.root, role, harness: sdk });
    hub.assertAllowed('sdk', sdk);
    if (p.cfg.autonomy?.killSwitch) throw new FwError('E_POLICY', 'the automation kill switch is on (fw kill off)');
    hub.agent(role, sdk);
    if (flags.dryRun) return { runtime: 'sdk', harness: sdk, role, id, prompt: flags.prompt || unattendedPrompt(role, id, { harness: sdk }), dryRun: true };
    return runAgent(hub, { sdk, id, role, prompt: flags.prompt, model: flags.model });
  }
  const { runCli } = await import('../lib/runtime.mjs');
  return runCli(p, { role, id, harness: flags.harness, budget: flags.budget, dryRun: !!flags.dryRun, prompt: flags.prompt, model: flags.model, agentNames: agentVariants(p.cfg).map((a) => a.name), installed });
});

function derivedApi(p) {
  const dir = path.join(p.paths.cache, 'derived');
  const all = () => (exists(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => readText(path.join(dir, f)).split('\n').filter(Boolean).map((l) => JSON.parse(l))) : []);
  return {
    list: () => all().map((e) => ({ id: e.id, title: e.title, source: e.source, confidence: e.confidence, mentions: e.mentions })),
    add(file, source) {
      if (!file || !exists(file)) throw new FwError('E_INPUT', 'derive --from <file.json> with [{ title, text, confidence, mentions: [IDs], url }]');
      const rows = JSON.parse(readText(file));
      ensureDir(dir);
      const lines = rows.map((r, i) => JSON.stringify({ id: `DRV-${(source || 'src').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)}-${i + 1}`, derived: true, source: source || 'unknown', ...r }));
      atomicWrite(path.join(dir, `${(source || 'derived').replace(/[^A-Za-z0-9_-]/g, '_')}.jsonl`), lines.join('\n') + '\n');
      p.ledger.append({ type: 'derive.added', data: { source, count: rows.length } });
      return { added: rows.length, note: 'derived entities are hints: they never feed gates or projections' };
    },
    searchDerived(q) {
      const terms = String(q).toLowerCase().split(/\s+/).filter(Boolean);
      return all()
        .map((e) => ({ e, s: terms.filter((t) => `${e.title} ${e.text}`.toLowerCase().includes(t)).length }))
        .filter((x) => x.s)
        .sort((a, b) => b.s - a.s)
        .slice(0, 8)
        .map((x) => ({ id: x.e.id, title: x.e.title, hint: true, source: x.e.source, confidence: x.e.confidence }));
    },
  };
}

export function help() {
  const groups = [...new Set(COMMANDS.map((c) => c.group))];
  const L = [`fw ${VERSION} — AI SDLC Framework engine`, '', 'Usage: fw <command> [args] [--json]', ''];
  for (const g of groups) {
    L.push(C.b(g));
    for (const c of COMMANDS.filter((x) => x.group === g)) L.push(`  ${c.name.padEnd(13)} ${c.summary}`);
    L.push('');
  }
  L.push('fw help <command> for usage. Docs: docs/cli.md');
  return L.join('\n');
}

export async function main(argv) {
  _cp = await import('node:child_process');
  const { pos, flags } = parseArgs(argv);
  let name = pos.shift();
  if (!name || name === 'help' || flags.help) {
    if (name === 'help' && pos[0]) {
      const c = COMMANDS.find((x) => x.name === pos[0]);
      if (c) return out(`fw ${c.usage}\n\n${c.summary}`, {});
    }
    return out(help(), {});
  }
  if (flags.version) return out(VERSION, flags);
  const c = COMMANDS.find((x) => x.name === name || x.alias === name);
  if (!c) throw new FwError('E_INPUT', `unknown command "${name}". Run fw help.`);
  // --project selects a project of a central spec repo (like FW_PROJECT).
  const p = c.noProject ? null : openProject({ harness: process.env.FW_HARNESS || 'cli', role: process.env.FW_ROLE || flags.role, project: c.name === 'project' ? undefined : flags.project });
  const result = await c.run(p, pos, flags);
  out(result, flags);
}

// The same commands in-process, for the SDK: returns the result instead of printing it.
export async function execute(argv, { cwd = process.cwd(), harness = 'sdk', role, session, project } = {}) {
  _cp ||= await import('node:child_process');
  const { pos, flags } = parseArgs(argv.map(String));
  const name = pos.shift();
  const c = COMMANDS.find((x) => x.name === name || x.alias === name);
  if (!c) throw new FwError('E_INPUT', `unknown command "${name}". Run fw help.`);
  const p = c.noProject ? null : openProject({ cwd, harness, role: role || flags.role, session, project: project || (c.name === 'project' ? undefined : flags.project) });
  return c.run(p, pos, flags);
}

export async function run(argv = process.argv.slice(2)) {
  try {
    await main(argv);
  } catch (e) {
    if (e instanceof FwError || e.code?.startsWith?.('E_')) {
      process.stderr.write(`fw: ${e.message}\n`);
      if (process.argv.includes('--json')) process.stdout.write(JSON.stringify({ error: e.code, message: e.message, details: e.details }) + '\n');
      process.exitCode = process.exitCode || 2;
    } else {
      process.stderr.write(`fw: unexpected error: ${e.stack || e}\n`);
      process.exitCode = 3;
    }
  }
}

export { COMMANDS, AGENT_ROLES, findRoot, tryOpenProject, contentHash };
