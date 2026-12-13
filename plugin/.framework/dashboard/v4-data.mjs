// Data for the v4 dashboard views. Every view is a projection of the local
// graph index, the ledger and the evidence cache, so anyone with the same
// commit sees the same picture.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { subItems } from '../lib/item.mjs';
import { exists, readJson, readText } from '../lib/util.mjs';
import { readLock, managedDrift, doctor } from '../lib/install.mjs';
import { VERSION } from '../lib/config.mjs';
import { payloadsFor, deliverablesConfig } from '../lib/projections.mjs';

const CRIT = [['Acceptance criteria', 'AC'], ['Error cases', 'ERR'], ['Edge cases', 'EDGE'], ['Unhappy flows', 'UF']];
const safe = (f, d = null) => {
  try {
    return f();
  } catch {
    return d;
  }
};

function trace(p, id) {
  const idx = p.index.ensure();
  const item = p.store.get(id);
  const rec = p.gates.withRecord(item);
  const inbound = idx.inbound.get(item.id) || [];
  const tr = safe(() => p.trace.forItem(item.id), { code: [], tests: [] });
  const crit = CRIT.flatMap(([s, pre]) => subItems(item, s, pre));
  return {
    id: item.id,
    title: item.title,
    state: item.state,
    type: item.type,
    feature: item.fields.feature,
    slices: [].concat(item.fields.slices || []),
    criteria: crit.map((c) => ({ id: c.id, key: c.key, text: c.text, tests: inbound.filter((l) => l.rel === 'verifies' && (l.to === c.id || l.to === item.id)).map((l) => l.from), design: inbound.filter((l) => l.rel === 'satisfies' && (l.to === c.id || l.to === item.id)).map((l) => l.from), tagged: tr.tests.filter((t) => t.ref === c.id).map((t) => `${t.file}:${t.line}`) })),
    decisions: [...new Set([...(item.links['decided-by'] || []), ...[].concat(item.fields.designImpact?.decisions || [])])],
    code: tr.code.map((c) => ({ file: c.file, line: c.line })),
    evidence: (rec.fields.evidence || []).slice(-20),
    overrides: rec.fields.overrides || [],
    approvals: rec.fields.approvals || [],
    published: rec.fields.published || {},
    designImpact: item.fields.designImpact,
  };
}

export function v4Routes(P) {
  return {
    'GET /api/v4/trace': (q) => trace(P(), q.id),
    // Matrix: requirement × (criteria with tests, design, tags)
    'GET /api/v4/matrix': () => {
      const p = P();
      return p.index.ensure().all().filter((r) => r.type === 'requirement').map((r) => safe(() => trace(p, r.id))).filter(Boolean).map((t) => ({ id: t.id, title: t.title, state: t.state, feature: t.feature, designImpact: t.designImpact, criteria: t.criteria.map((c) => ({ key: c.key, tests: c.tests.length, design: c.design.length, tagged: c.tagged.length })) }));
    },
    // Slices board: each requirement in each repo, what blocks it, who acts next
    'GET /api/v4/slices': () => {
      const p = P();
      const repos = [...new Set([...(p.cfg.repos || []).map((r) => r.component), ...p.index.all().flatMap((r) => [].concat(r.fields?.slices || []))])];
      const rows = p.index.all().filter((r) => r.type === 'requirement').map((r) => {
        const item = p.store.get(r.id);
        const ev = p.gates.withRecord(item).fields.evidence || [];
        const next = safe(() => p.gates.nextSteps(r.id).find((n) => n.gate), null);
        return { id: r.id, title: r.title, state: r.state, priority: r.priority, owner: typeof item.fields.owner === 'object' ? item.fields.owner?.human : item.fields.owner, blocking: next?.evaluation?.blocking || [], nextGate: next?.gate, slices: Object.fromEntries([].concat(item.fields.slices || []).map((s) => [s, { build: ev.filter((e) => e.type === 'build' && e.slice === s).at(-1)?.result || null, tests: ev.filter((e) => e.type === 'tests' && e.slice === s).at(-1)?.result || null, quality: ev.filter((e) => e.type === 'quality-gate' && e.slice === s).at(-1)?.result || null }])) };
      });
      return { repos, rows, columns: p.way.methodology?.board?.columns || ['draft', 'specified', 'designed', 'built', 'verified', 'accepted'], wip: p.way.methodology?.board?.wip || {} };
    },
    // Gates and overrides: pass rates, open and expired overrides, approvals waiting
    'GET /api/v4/gates': () => {
      const p = P();
      const ev = p.ledger.read({ type: ['gate.checked', 'gate.passed', 'gate.failed', 'gate.override', 'gate.approved'] });
      const rate = {};
      for (const e of ev.filter((x) => x.type !== 'gate.override' && x.type !== 'gate.approved')) {
        const g = (rate[e.data?.gate] ||= { gate: e.data?.gate, passed: 0, failed: 0 });
        if (e.type === 'gate.passed' || e.data?.passed) g.passed++;
        else g.failed++;
      }
      const now = Date.now();
      const overrides = ev.filter((e) => e.type === 'gate.override').map((e) => ({ item: e.item, gate: e.data?.gate, check: e.data?.check, by: e.actor?.name, reason: e.data?.reason, risk: e.data?.risk, expires: e.data?.expires, expired: !!(e.data?.expires && Date.parse(e.data.expires) < now), at: e.ts }));
      const waiting = [];
      for (const r of p.index.all()) for (const n of safe(() => p.gates.nextSteps(r.id), []).filter((x) => x.gate)) if (n.evaluation && n.evaluation.checks.every((c) => c.passed || c.overridden || c.severity !== 'error') && !n.evaluation.approvals.ok) waiting.push({ id: r.id, title: r.title, gate: n.gate, roles: n.evaluation.approvals.required.roles });
      return { rates: Object.values(rate), overrides, waiting, queue: p.ledger.read({ type: 'queue.added' }).filter((q) => !p.ledger.read({ type: 'queue.resolved' }).some((r) => r.data?.key === q.data?.key)).map((q) => ({ item: q.item, ...q.data, at: q.ts })) };
    },
    // Quality: latest digest per repo, coverage, loops
    'GET /api/v4/quality': () => {
      const p = P();
      const out = [];
      if (exists(p.paths.evidence)) for (const repo of fs.readdirSync(p.paths.evidence)) {
        const dir = path.join(p.paths.evidence, repo);
        if (!fs.statSync(dir).isDirectory()) continue;
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
        const last = files[0] && safe(() => readJson(path.join(dir, files[0].f)));
        out.push({ repo, commit: last?.commit, branch: last?.branch, at: last?.at, results: last?.results || [], watching: fs.readdirSync(dir).filter((f) => f.endsWith('.watching')).map((f) => f.replace('.watching', '')), history: files.slice(0, 10).map((x) => safe(() => { const j = readJson(path.join(dir, x.f)); return { commit: j.commit, at: j.at, ok: j.results.every((r) => !['fail', 'error'].includes(r.result)) }; })).filter(Boolean) });
      }
      const loops = {};
      for (const e of p.ledger.read({ type: 'gate.checked' })) if (e.data?.passed === false) loops[e.item] = (loops[e.item] || 0) + 1;
      return { repos: out, loops };
    },
    // Deliverable sync: what a publish would change, and drift (no network: payload hashes vs last publish)
    'GET /api/v4/sync': () => {
      const p = P();
      const out = [];
      for (const [name, d] of Object.entries(deliverablesConfig(p))) {
        const rows = [];
        for (const r of p.index.all().filter((x) => !d.types || d.types.includes(x.type))) {
          const item = p.store.get(r.id);
          const pub = p.gates.withRecord(item).fields.published?.[name];
          for (const pl of safe(() => payloadsFor(p, item, { only: name }), [])) rows.push({ key: pl.payload.key, item: r.id, op: !pub?.payloads?.[pl.payload.key] ? 'create' : pub.payloads[pl.payload.key] === pl.payload.hash ? 'unchanged' : 'update', state: pub?.states?.[pl.payload.key] || null, drift: pub?.drift || null, remote: pub?.remotes?.[pl.payload.key] || null });
        }
        out.push({ deliverable: name, connector: d.connector, rows });
      }
      return out;
    },
    'GET /api/v4/impact': (q) => {
      const p = P();
      const idx = p.index.ensure();
      const start = idx.get(q.id)?.id;
      if (!start) return { nodes: [], edges: [] };
      const seen = new Map([[start, 0]]);
      let frontier = [start];
      const edges = [];
      for (let d = 1; d <= Number(q.depth || 3); d++) {
        const next = [];
        for (const n of frontier) for (const l of idx.links(n)) {
          const o = (l.dir === 'out' ? l.to : l.from).replace(/\.[A-Za-z]+\d+$/, '');
          if (!idx.get(o)) continue;
          edges.push({ from: l.dir === 'out' ? n : o, to: l.dir === 'out' ? o : n, rel: l.rel });
          if (!seen.has(o)) {
            seen.set(o, d);
            next.push(o);
          }
        }
        frontier = next;
      }
      return { root: start, nodes: [...seen.entries()].map(([id, d]) => ({ id, distance: d, type: idx.get(id).type, title: idx.get(id).title, state: idx.get(id).state })), edges, code: [...seen.keys()].flatMap((x) => safe(() => p.trace.forItem(x).code.map((c) => c.file), [])) };
    },
    // Project map: the hub and its spokes
    'GET /api/v4/map': () => {
      const p = P();
      const lock = readLock(p.root);
      const repos = (p.cfg.repos || []).map((r) => {
        const dir = r.folder ? path.resolve(p.root, r.folder) : null;
        const cloned = dir && exists(dir);
        const hooks = cloned ? spawnSync('git', ['config', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' }).stdout.trim() : '';
        const evDir = path.join(p.paths.evidence, r.component);
        const lastFile = exists(evDir) ? fs.readdirSync(evDir).filter((f) => f.endsWith('.json')).sort((a, b) => fs.statSync(path.join(evDir, b)).mtimeMs - fs.statSync(path.join(evDir, a)).mtimeMs)[0] : null;
        const last = lastFile ? safe(() => readJson(path.join(evDir, lastFile))) : null;
        return { component: r.component, folder: r.folder, cloned, linked: cloned && exists(path.join(dir, '.fw', 'repo.json')), hooks: !!hooks, build: last?.results?.find((x) => x.kind === 'build')?.result || null, quality: last?.results?.find((x) => x.kind === 'quality')?.result || null, coverage: last?.results?.find((x) => x.kind === 'quality')?.newCoverage ?? null, findings: p.index.all().filter((f) => f.type === 'finding' && f.state === 'open' && JSON.stringify(f.links || {}).includes(r.component)).length };
      });
      return { hub: { name: p.cfg.project.name, key: p.cfg.project.key, framework: lock?.version || VERSION, harnesses: lock?.harnesses || p.cfg.harnesses, topology: p.way.topology.name }, repos, external: [...new Set([...Object.keys(p.cfg.connectors || {})])] };
    },
    // Memory structure: counts by type and component, shaded by freshness
    'GET /api/v4/structure': () => {
      const p = P();
      const cells = {};
      for (const r of p.index.all()) {
        const k = `${r.type}|${r.component || (r.path.includes('knowledge/') ? r.path.split('/')[2] : 'shared')}`;
        const c = (cells[k] ||= { type: r.type, component: r.component || (r.path.includes('knowledge/') ? r.path.split('/')[2] : 'shared'), count: 0, newest: '' });
        c.count++;
        if (String(r.updated || '') > c.newest) c.newest = String(r.updated || '');
      }
      return Object.values(cells);
    },
    'GET /api/v4/timeline': (q) => {
      const p = P();
      const ev = q.id ? p.ledger.readItem(q.id) : p.ledger.read({ limit: 600 });
      return ev.filter((e) => /^(session\.started|gate\.|publish\.|evidence\.digest|evidence\.added|item\.created|item\.transitioned|handoff|stop\.|escalation|queue\.)/.test(e.type)).map((e) => ({ ts: e.ts, type: e.type, item: e.item, by: e.actor?.name, role: e.actor?.role, data: e.data }));
    },
    'GET /api/v4/health': () => {
      const p = P();
      return { ...safe(() => doctor(p), {}), drift: safe(() => managedDrift(p.root), null), audit: p.ledger.read({ type: 'audit.run', limit: 1 }).at(-1)?.data || null };
    },
    'GET /api/v4/models': () => {
      const p = P();
      const sessions = p.ledger.read({ type: 'session.started' });
      const byRole = {};
      for (const s of sessions) {
        const k = `${s.data?.role || s.actor?.role || 'unknown'}|${s.data?.model || 'unknown'}`;
        (byRole[k] ||= { role: s.data?.role || s.actor?.role || 'unknown', model: s.data?.model || 'unknown', tier: p.cfg.models?.roles?.[String(s.data?.role || '').replace(/-strong$/, '')] || '?', sessions: 0 }).sessions++;
      }
      const esc = p.ledger.read({ type: 'escalation.recommended' }).length;
      return { runs: Object.values(byRole), escalations: esc, tiers: p.cfg.models?.tiers, roles: p.cfg.models?.roles };
    },
    'GET /api/v4/consolidation': () => {
      const p = P();
      const f = path.join(p.paths.cache, 'consolidate', 'merged.json');
      const m = exists(f) ? safe(() => readJson(f)) : null;
      return { runs: p.ledger.read({ type: ['consolidate.imported', 'consolidate.base', 'consolidate.resolved', 'consolidate.applied'] }).slice(-50).reverse().map((e) => ({ ts: e.ts, type: e.type, data: e.data })), merged: m ? { a: m.a, b: m.b, base: m.base, at: m.at, merged: m.merged.length, automatic: m.auto.length, conflicts: m.conflicts.slice(0, 200) } : null, aliases: exists(p.paths.aliases) ? readText(p.paths.aliases).split('\n').slice(1, 400).filter(Boolean).map((l) => l.split(',')) : [] };
    },
  };
}
