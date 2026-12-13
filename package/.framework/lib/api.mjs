// One façade for every surface (CLI, MCP server, dashboard, OpenCode plugin).
// Each operation takes (project, args) and returns plain JSON.
import { buildContext } from './context.mjs';
import { traceReport } from './gates.mjs';
import { generateDeliverable, listDeliverables, writeDeliverable } from './docs.mjs';
import { runConnector, BUILTIN } from './connectors/sdk.mjs';
import { lintFiles } from '../design/lint.mjs';
import { dealDirections, buildTokens, writeDesignSystem, regenerateFromDesignMd, search as designSearch, knowledge, structureOf, compareStructure } from '../design/system.mjs';
import { renderCheck } from '../design/render.mjs';
import { listProfiles, KINDS } from './profiles.mjs';
import { bootstrapSignals } from './preferences.mjs';
import { FwError, readText, writeJsonAtomic, readJson, exists } from './util.mjs';
import path from 'node:path';

const list = (v) => (v == null ? undefined : Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean));

export const api = {
  status(p) {
    const s = p.summary();
    return {
      ...s,
      runs: p.runs.list({ state: ['running', 'escalated'] }).map((r) => ({ id: r.id, item: r.item, state: r.state, formation: r.formation, attempts: r.attempts.length })),
      locks: p.locks.list().filter((l) => !l.transient && !l.expired).map((l) => ({ id: l.id, actor: l.actor, session: l.session, expiresAt: l.expiresAt, purpose: l.purpose })),
      proposals: p.store.proposals({ state: 'open' }).map((x) => ({ id: x.id, title: x.title })),
      decisionsWaiting: p.index.all().filter((r) => r.type === 'decision' && r.state === 'proposed' && r.fields?.['human-decision'] === 'yes').map((r) => ({ id: r.id, title: r.title })),
      problems: p.index.problems,
    };
  },
  get(p, { id }) {
    const item = p.store.get(id, { snapshot: true });
    return { id: item.id, type: item.type, title: item.title, state: item.state, version: item.version, fields: item.fields, links: item.links, sections: item.sections, path: item.path, readOnly: item.readOnly };
  },
  query(p, a) {
    const rows = p.index.ensure().query({ type: list(a.type), state: list(a.state), owner: a.owner, component: a.component, text: a.text, linkedTo: a.linkedTo, rel: a.rel, missing: a.missing, where: a.where, limit: a.limit ? Number(a.limit) : 100, sort: a.sort });
    return rows.map((r) => ({ id: r.id, type: r.type, title: r.title, state: r.state, version: r.version, component: r.component, owner: r.owner, summary: r.summary }));
  },
  search(p, { q, limit = 15, federated }) {
    const local = p.index.ensure().search(q, { limit: Number(limit) });
    return federated ? [...local, ...p.federation.search(q, { limit: Number(limit) })].sort((a, b) => b.score - a.score).slice(0, Number(limit)) : local;
  },
  context(p, a) {
    const run = a.item ? p.runs.activeFor({ item: a.item }) : p.runs.activeFor({ session: a.session || p.session });
    return buildContext(p, { ids: list(a.ids) || (a.item ? [a.item] : []), query: a.query, role: a.role, files: list(a.files) || [], budget: a.budget ? Number(a.budget) : undefined, mode: a.mode, include: { run, preferences: p.prefs.resolve({ role: a.role, files: list(a.files) || [] }).preferences } });
  },
  async create(p, a) {
    return p.store.create({ type: a.type, title: a.title, area: a.area, component: a.component, owner: a.owner, fields: a.fields, sections: a.sections, links: a.links, id: a.id }, { reason: a.reason });
  },
  async update(p, a) {
    if (a.expectedVersion === undefined) throw new FwError('E_INPUT', 'expectedVersion is required: read the item first (fw_get) and pass its version, so concurrent changes are never overwritten');
    return p.store.update(a.id, { title: a.title, fields: a.fields, sections: a.sections, append: a.append, links: a.links }, { expectedVersion: Number(a.expectedVersion), merge: a.merge || 'fail', reason: a.reason });
  },
  async link(p, { from, rel, to, remove }) {
    const cur = p.store.get(from);
    return p.store.update(from, { links: { [remove ? 'remove' : 'add']: { [rel]: list(to) } } }, { expectedVersion: cur.version, merge: 'auto', reason: `${remove ? 'unlink' : 'link'} ${rel}` });
  },
  async transition(p, { id, to, comment, dryRun, expectedVersion }) {
    const r = await p.gates.transition(id, to, { comment, dryRun: !!dryRun, expectedVersion: expectedVersion !== undefined ? Number(expectedVersion) : undefined });
    return r;
  },
  check(p, { id, gate }) {
    return gate ? p.gates.evaluate(id, gate) : { item: id, next: p.gates.nextSteps(id) };
  },
  async approve(p, { id, gate, role, comment, attest, topic }) {
    return p.gates.approve(id, gate, { role, comment, kind: attest ? 'attest' : 'approval', topic: topic || (attest && typeof attest === 'string' ? attest : undefined) });
  },
  async override(p, { id, gate, check, reason, evidence, expiresDays }) {
    return p.gates.override(id, gate, check, { reason, evidence, expiresDays });
  },
  async evidence(p, { id, type, result, ref, summary }) {
    return p.gates.evidence(id, { type, result, ref, summary });
  },
  history(p, { id }) {
    return p.store.history(id);
  },
  async lock(p, { id, minutes, purpose, session }) {
    const owner = { id: session || p.session, session: session || p.session, actor: p.actor.name, ts: Date.now() };
    return p.locks.acquire(id, owner, { minutes: minutes ? Number(minutes) : undefined, purpose, waitDie: false, timeoutMs: 0 });
  },
  unlock(p, { id, force, session }) {
    return { released: p.locks.release(id, session || p.session, { force: !!force, by: p.actor.name }) };
  },
  locks(p) {
    return p.locks.list().filter((l) => !l.transient);
  },
  propose(p, { title, rationale, ops }) {
    return p.store.propose({ title, rationale, ops: typeof ops === 'string' ? JSON.parse(ops) : ops });
  },
  proposals(p, { state }) {
    return p.store.proposals({ state });
  },
  async apply(p, { proposal }) {
    if (p.policy.memoryMode() === 'propose') throw new FwError('E_POLICY', 'your role may propose but not apply changes; ask a reviewer to apply the proposal');
    return p.store.applyProposal(proposal);
  },
  reject(p, { proposal, reason }) {
    return p.store.rejectProposal(proposal, reason);
  },
  baseline(p, { action = 'list', name, types, from, to, note, state }) {
    if (action === 'create') return p.store.createBaseline(name, { types: list(types), note, state: list(state) });
    if (action === 'diff') return p.store.diffBaselines(from || name, to || 'working');
    if (action === 'show') return p.store.baseline(name);
    return p.store.baselines();
  },
  trace(p, { id, scan }) {
    if (scan) p.trace.scan({ force: true });
    if (id) return { id, ...p.trace.forItem(id), links: p.index.links(id) };
    return { ...traceReport(p), code: p.trace.problems() };
  },
  doc(p, { name, format, write, out }) {
    if (!name) return listDeliverables(p);
    return write ? writeDeliverable(p, name, { format, out }) : generateDeliverable(p, name);
  },
  // ---- autonomy ----
  contract(p, { id, set }) {
    if (set) return p.runs.setContract(id, typeof set === 'string' ? JSON.parse(set) : set);
    const c = p.runs.contract(id);
    return { ...c, plan: p.runs.formationFor(c) };
  },
  async run(p, a) {
    const action = a.action || 'status';
    if (action === 'start') return p.runs.start(a.id, { formation: a.formation, session: a.session, budget: a.budget });
    if (action === 'status') return a.id ? { run: p.runs.activeFor({ item: a.id }) || p.runs.list({ item: a.id })[0] || null } : { runs: p.runs.list({ state: list(a.state) }).slice(0, 30) };
    if (action === 'note') return p.runs.note(a.id, a.text);
    if (action === 'block') return p.runs.block(a.id, a.reason || a.text, a.decision ? { decision: typeof a.decision === 'object' ? a.decision : { title: a.decision } } : {});
    if (action === 'finish') return p.runs.finish(a.id, { accept: !a.abandon, reason: a.reason });
    if (action === 'brief') return { brief: p.runs.brief({ item: a.id, role: a.role, task: a.task, output: a.output, tools: a.tools, boundary: a.boundary, doneWhen: a.doneWhen, budget: a.budget }) };
    if (action === 'review-pack') return { pack: p.runs.reviewPack(a.id) };
    if (action === 'metrics') return p.runs.metrics();
    if (action === 'handoff') {
      const r = p.runs.activeFor({ item: a.id }) || p.runs.list({ item: a.id })[0];
      return { handoff: r ? readText(path.join(p.runs.dir, r.id, 'handoff.md'), '') : null };
    }
    throw new FwError('E_INPUT', `unknown run action ${action}`);
  },
  async verify(p, { id, timeoutSec }) {
    const r = await p.runs.verify(id, { timeoutSec: timeoutSec ? Number(timeoutSec) : undefined });
    return { verdict: r.receipt.verdict, receipt: r.file, attempt: r.receipt.attempt, results: r.receipt.results.map((x) => ({ command: x.command, exitCode: x.exitCode, timedOut: x.timedOut, tail: x.exitCode ? x.tail : undefined })), integrity: r.receipt.integrity, analysis: r.analysis };
  },
  async claim(p, { glob, release, run, minutes }) {
    if (release) {
      p.runs.release(glob);
      return { released: glob };
    }
    return p.runs.claim(glob, { run, minutes: minutes ? Number(minutes) : undefined });
  },
  leases(p) {
    return p.runs.leases();
  },
  // ---- preferences ----
  async prefer(p, a) {
    return p.prefs.record({ statement: a.statement, body: a.body, category: a.category || 'other', scope: a.scope, strength: a.strength || 'prefer', source: a.source || 'stated', applies: list(a.applies) || [], roles: list(a.roles) || [], check: a.check ? (typeof a.check === 'string' ? { kind: 'regex', pattern: a.check, message: a.checkMessage } : a.check) : undefined });
  },
  preferences(p, { role, files, all, scope }) {
    if (all || scope) return p.prefs.all({ includeRetired: !!all }).filter((e) => !scope || e.scope === scope).map(({ file, ...e }) => e);
    return p.prefs.resolve({ role, files: list(files) || [] });
  },
  async preference(p, { id, action, reason, to }) {
    if (action === 'move') return p.prefs.move(id, to);
    const map = { confirm: ['confirmed'], reject: ['rejected'], retire: ['retired'], contradict: ['contradicted'], promote: [null, 'must'], demote: [null, 'prefer'], hint: [null, 'hint'] };
    const [status, strength] = map[action] || [];
    if (!map[action]) throw new FwError('E_INPUT', `unknown action ${action}; use confirm, reject, retire, contradict, promote, demote, hint or move`);
    return p.prefs.setStatus(id, status, { strength, reason });
  },
  async learnPreferences(p, { from }) {
    if (from === 'repo') {
      const sigs = bootstrapSignals(p.spoke?.path || p.root);
      const out = [];
      for (const s of sigs) {
        try {
          out.push((await p.prefs.record({ statement: s.statement, category: s.category, scope: 'project', strength: 'prefer', source: 'bootstrap', key: s.key, evidence: s.evidence })).preference);
        } catch (e) {
          out.push({ statement: s.statement, refused: e.message });
        }
      }
      return { learned: out, note: 'Bootstrapped conventions are project-scope candidates or hints until confirmed (fw prefs confirm <id>).' };
    }
    return p.prefs.learnFromSignals();
  },
  // ---- design ----
  async design(p, a) {
    const r = await designAction(p, a);
    // Attach the result to an item as evidence (design-lint or render) when asked.
    if (a.item && (a.action === 'check' || a.action === 'render') && !r.skipped) {
      const type = a.action === 'check' ? 'design-lint' : 'render';
      const summary = a.action === 'check' ? `floor ${r.summary.floor}, reflex ${r.summary.reflex} unjustified, ${r.files} files` : `${r.results.length} widths; ${r.problems.length} problem(s)`;
      await p.gates.evidence(a.item, { type, result: r.passed ? 'pass' : 'fail', summary, ref: a.action === 'render' ? r.results.map((x) => x.screenshot).filter(Boolean)[0] : undefined });
      r.evidence = { item: a.item, type, result: r.passed ? 'pass' : 'fail' };
    }
    return r;
  },

  // ---- tools, policy, profiles ----
  async connector(p, { name, action = 'describe', ids, apply, names, item }) {
    if (!name) return { builtin: BUILTIN, configured: Object.keys(p.cfg.connectors || {}) };
    return runConnector(p, name, action, { items: list(ids) || [], names: list(names), item, dryRun: !apply });
  },
  policy(p, { tool, kind, command, paths, role }) {
    if (tool || kind || command || paths) return p.policy.decideTool({ name: tool, kind: kind || (command ? 'shell' : paths ? 'write' : 'other'), command, paths: list(paths) || [], role });
    return { explain: p.policy.explain(), layers: p.policy.p.__layers, effective: p.policy.p };
  },
  profiles(p, { kind }) {
    const kinds = kind ? [kind] : KINDS;
    return Object.fromEntries(kinds.map((k) => [k, { active: p.way[k].name, available: listProfiles(k, p.paths.profiles) }]));
  },
  way(p) {
    const w = p.way;
    return {
      documents: w.documents.name,
      methodology: w.methodology.name,
      team: w.team.name,
      topology: w.topology.name,
      types: Object.values(w.types).map((t) => ({ type: t.name, prefix: t.prefix, title: t.title, lifecycle: t.lifecycle, sections: (t.sections || []).map((s) => (typeof s === 'string' ? s : s.name)), links: Object.keys(t.links || {}) })),
      lifecycles: Object.fromEntries(Object.entries(w.lifecycles).map(([k, v]) => [k, { states: v.states, transitions: v.transitions.map((t) => `${[].concat(t.from).join('|')} → ${t.to}${t.gate ? ` [${t.gate}]` : ''}`) }])),
      gates: Object.fromEntries(Object.entries(w.gates).map(([k, v]) => [k, { title: v.title, checks: (v.checks || []).map((c) => c.id || c.kind) }])),
      deliverables: (w.deliverables || []).map((d) => d.name),
      cadence: w.methodology.cadence,
      wip: w.methodology.board?.wip,
      roles: w.team.roles,
    };
  },
  federation(p) {
    return { role: p.cfg.federation?.role || 'standalone', members: p.federation.overview() };
  },
  doctor(p) {
    const recovered = p.store.recover();
    const idx = p.index.refresh({ force: true });
    const stale = p.locks.list().filter((l) => l.expired);
    const dangling = [];
    for (const r of idx.all()) for (const [rel, ts] of Object.entries(r.links || {})) for (const t of ts) if (/^[A-Z]/.test(t) && !t.includes(':') && !idx.get(t)) dangling.push({ from: r.id, rel, to: t });
    const conflicts = idx.all().filter((r) => r.fields?.['merge-conflicts'] || /<<<<<<< ours/.test(r.text)).map((r) => r.id);
    return { recovered, problems: idx.problems, staleLocks: stale.map((l) => ({ id: l.id, actor: l.actor, expiredAt: l.expiresAt })), danglingLinks: dangling.slice(0, 100), mergeConflicts: conflicts, git: { repo: p.git.ok(), mergeDriver: p.git.ok() ? !!p.git.run(['config', '--get', 'merge.fw.driver']) : null } };
  },
};

export const WRITE_OPS = new Set(['create', 'update', 'link', 'transition', 'approve', 'override', 'evidence', 'lock', 'unlock', 'propose', 'apply', 'reject', 'baseline', 'contract', 'run', 'verify', 'claim', 'prefer', 'preference', 'learnPreferences', 'design', 'connector']);

async function designAction(p, a) {
  const root = p.spoke?.path || p.root;
  const action = a.action || 'check';
  if (action === 'deal') {
    const designPrefs = p.prefs.all().filter((e) => e.category === 'ui-design' && e.effective !== 'candidate');
    const prefer = knowledge().directions.filter((d) => designPrefs.some((e) => e.statement.toLowerCase().includes(d.name.toLowerCase()) || e.statement.toLowerCase().includes(d.id))).map((d) => d.id);
    return dealDirections({ product: a.product, brief: a.brief, avoid: list(a.avoid) || [], prefer });
  }
  if (action === 'system') return writeDesignSystem(root, buildTokens({ direction: a.direction, brandHue: a.hue !== undefined ? Number(a.hue) : undefined, product: a.product }), { productName: a.name || p.cfg.project.name, audience: a.audience, job: a.job, force: !!a.force, file: p.cfg.design?.system });
  if (action === 'tokens') return regenerateFromDesignMd(root, p.cfg.design?.system || 'DESIGN.md');
  if (action === 'check') return lintFiles(p, list(a.files) || null, { tiers: list(a.tiers) || ['floor', 'reflex', 'finish'] });
  if (action === 'search') return designSearch(a.query || a.q || '', { domain: a.domain, limit: a.limit ? Number(a.limit) : 8 });
  if (action === 'directions') return knowledge().directions.map((d) => ({ id: d.id, name: d.name, mood: d.mood, fits: d.fits }));
  if (action === 'pairings') return knowledge().pairings;
  if (action === 'rules') return knowledge().rules.filter((r) => !a.tier || r.tier === a.tier);
  if (action === 'render') return renderCheck(a.target || a.url, { widths: list(a.widths)?.map(Number) || p.cfg.design?.widths, outDir: path.join(p.paths.evidence, 'render'), root });
  if (action === 'snapshot') {
    const s = structureOf(readText(path.resolve(root, a.file)));
    writeJsonAtomic(path.join(p.paths.cache, 'design', `${a.file.replace(/[^\w.-]/g, '_')}.structure.json`), s);
    return { saved: true, counts: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.length])) };
  }
  if (action === 'compare') {
    const f = path.join(p.paths.cache, 'design', `${a.file.replace(/[^\w.-]/g, '_')}.structure.json`);
    if (!exists(f)) throw new FwError('E_NOT_FOUND', `no snapshot for ${a.file}; run fw design snapshot ${a.file} before the redesign`);
    return compareStructure(readJson(f), structureOf(readText(path.resolve(root, a.file))));
  }
  throw new FwError('E_INPUT', `unknown design action ${action}`);
}
