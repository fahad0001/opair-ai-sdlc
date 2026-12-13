// Context packs: the right memory, in a token budget, for one task and role.
//
// Seeds come from explicit IDs, a free-text query, files being touched (their
// component and the IDs tagged in them) and the active run. The pack then walks
// the link graph (weighted by relation, halving per hop), adds accepted
// decisions that constrain the same components, relevant preferences, open
// locks and recent changes, and renders the highest-scoring items until the
// budget is spent: seeds in full, neighbours as one-line summaries.
import path from 'node:path';
import { estimateTokens, toPosix } from './util.mjs';
import { findIds } from './ids.mjs';

const REL_WEIGHT = { refines: 1, 'derives-from': 1, satisfies: 1, verifies: 0.9, implements: 0.9, 'decided-by': 0.9, constrains: 0.9, mitigates: 0.7, 'depends-on': 0.7, 'part-of': 0.6, affects: 0.6, supersedes: 0.5, 'conflicts-with': 0.8, 'relates-to': 0.4, 'learned-from': 0.4 };

const ROLE_FOCUS = {
  'business-analyst': ['feature', 'requirement', 'knowledge', 'risk', 'decision'],
  'requirements-engineer': ['feature', 'requirement', 'test', 'prototype', 'decision', 'knowledge'],
  architect: ['requirement', 'decision', 'design', 'rule', 'test', 'knowledge', 'risk'],
  developer: ['requirement', 'design', 'decision', 'test', 'rule', 'finding', 'knowledge'],
  verifier: ['requirement', 'test', 'finding', 'design', 'decision'],
  'ux-prototyper': ['prototype', 'feature', 'requirement', 'decision', 'knowledge'],
  conductor: ['requirement', 'feature', 'finding', 'prototype'],
};

export function buildContext(project, { ids = [], query, role, files = [], budget, mode = 'task', include = {} } = {}) {
  const idx = project.index.ensure();
  const B = budget || project.cfg.models?.contextBudget?.[String(role || '').replace(/-strong$/, '')] || project.cfg.models?.contextBudget?.default || 3000;
  const scores = new Map();
  const why = new Map();
  const bump = (id, s, reason) => {
    const r = idx.get(id);
    if (!r) return;
    scores.set(r.id, (scores.get(r.id) || 0) + s);
    if (reason && !why.has(r.id)) why.set(r.id, reason);
  };
  const seeds = new Set();
  for (const id of ids) {
    const r = idx.get(id);
    if (r) {
      seeds.add(r.id);
      bump(r.id, 100, 'requested');
    }
  }
  if (query) {
    for (const id of findIds(query)) {
      const r = idx.get(id);
      if (r) {
        seeds.add(r.id);
        bump(r.id, 100, 'mentioned');
      }
    }
    for (const [i, hit] of idx.search(query, { limit: 8 }).entries()) bump(hit.id, 12 - i, 'matches the task');
  }
  const components = new Set();
  for (const f of files) {
    const c = project.componentForPath(f);
    if (c) components.add(c);
  }
  if (files.length && project.trace) {
    const map = project.trace.ensure().data || {};
    for (const f of files) {
      const key = toPosix(path.relative(project.spoke?.path || project.root, path.resolve(project.spoke?.path || project.root, f)));
      for (const [ref] of map[key]?.r || []) bump(ref, 30, `tagged in ${key}`);
    }
  }
  const run = include.run;
  if (run?.item) {
    seeds.add(run.item);
    bump(run.item, 100, 'active run');
  }
  // Graph walk from everything scored so far.
  let frontier = [...scores.keys()].map((id) => [id, scores.get(id)]);
  for (let hop = 0; hop < 2; hop++) {
    const next = [];
    for (const [id, s] of frontier) {
      for (const l of idx.links(id)) {
        const other = l.dir === 'out' ? l.to : l.from;
        const w = (REL_WEIGHT[l.rel] || 0.3) * s * 0.5;
        if (w < 1) continue;
        bump(other, w, `${l.dir === 'out' ? l.rel : 'inverse ' + l.rel} ${id}`);
        next.push([idx.get(other)?.id || other, w]);
      }
    }
    frontier = next;
  }
  // Decisions that constrain the components in play.
  for (const r of idx.all()) {
    if (r.type === 'decision' && r.state === 'accepted') {
      const touches = (r.component && components.has(r.component)) || (r.links?.constrains || []).some((t) => scores.has(t) || components.has(idx.get(t)?.component));
      if (touches) bump(r.id, 15, 'accepted decision in scope');
    }
    if (components.size && (components.has(r.component) || (r.components || []).some((c) => components.has(c)))) bump(r.id, 5, 'same component');
  }
  // Role focus.
  const focus = ROLE_FOCUS[role];
  if (focus) for (const [id, s] of scores) if (focus.includes(idx.get(id)?.type)) scores.set(id, s * 1.25);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  // Render.
  const parts = [];
  let used = 0;
  const header = `# fw context${role ? ` for ${role}` : ''}\nProject ${project.cfg.project.name} (${project.cfg.project.key}) · way: ${project.way.documents.name}/${project.way.methodology.name}/${project.way.team.name} · versions shown are for expectedVersion on updates.`;
  parts.push(header);
  used += estimateTokens(header);
  const add = (text) => {
    const t = estimateTokens(text);
    if (used + t > B) return false;
    parts.push(text);
    used += t;
    return true;
  };
  if (run?.contract && mode !== 'session') add(renderContract(run));
  const full = [];
  const brief = [];
  for (const [id] of ranked) (seeds.has(id) ? full : brief).push(id);
  const included = [];
  for (const id of full) {
    let item;
    try {
      item = project.store.get(id);
    } catch {
      continue;
    }
    const body = Object.entries(item.sections)
      .filter(([k, v]) => k && v && !/^<!--/.test(v))
      .map(([k, v]) => `### ${k}\n${v}`)
      .join('\n\n');
    const links = Object.entries(item.links).map(([r, t]) => `${r}: ${t.join(', ')}`).join('; ');
    const text = `\n## ${item.id} · ${item.title}\n${item.type} · ${item.state} · v${item.version}${item.fields.owner ? ' · owner ' + (typeof item.fields.owner === 'object' ? item.fields.owner.human || JSON.stringify(item.fields.owner) : item.fields.owner) : ''}${links ? `\nLinks: ${links}` : ''}\n\n${body}`;
    if (!add(text)) {
      add(`\n## ${item.id} · ${item.title} (${item.type}, ${item.state}, v${item.version}) — full text over budget; read it with fw show ${item.id}`);
    }
    included.push(item.id);
  }
  if (brief.length) {
    add('\n## Related');
    for (const id of brief) {
      const r = idx.get(id);
      if (!r) continue;
      if (!add(`- ${r.id} · ${r.title} (${r.type}, ${r.state}, v${r.version}) — ${why.get(id) || 'linked'}${r.summary ? `: ${r.summary.slice(0, 140)}` : ''}`)) break;
      included.push(r.id);
    }
  }
  if (include.preferences?.length) {
    const lines = include.preferences.map((p) => `- [${p.strength}${p.scope ? ' · ' + p.scope : ''}] ${p.statement}`);
    add(`\n## Preferences in effect\n${lines.join('\n')}`);
  }
  if (mode !== 'review') {
    const locks = project.locks.list().filter((l) => !l.expired && !l.transient && included.includes(l.id));
    if (locks.length) add(`\n## Locked by others\n${locks.map((l) => `- ${l.id}: ${l.actor} until ${l.expiresAt}${l.purpose ? ` (${l.purpose})` : ''}`).join('\n')}`);
  }
  if (!included.length && !run) add('\nNo memory items matched. Search with fw search, or propose items with fw propose new:<type>.');
  return { markdown: parts.join('\n'), items: included, tokens: used, budget: B };
}

export function renderContract(run) {
  const c = run.contract;
  const lines = [`\n## Contract for run ${run.id} (${run.item})`, `Goal: ${c.goal}`];
  if (c.scope?.length) lines.push(`Editable: ${c.scope.join(', ')}`);
  if (c.protected?.length) lines.push(`Do not edit (acceptance and verifier): ${c.protected.join(', ')}`);
  if (c.inputDomain) lines.push(`Input domain: ${c.inputDomain}`);
  if (c.acceptance?.length) lines.push('Acceptance:\n' + c.acceptance.map((a) => `- ${a}`).join('\n'));
  if (c.verify?.length) lines.push(`Verify: ${c.verify.map((v) => '`' + v + '`').join(', ')} (run fw verify ${run.item} to produce a receipt)`);
  lines.push(`Budget: ${c.budget?.attempts ?? '?'} attempts, ${c.budget?.minutes ?? '?'} min. Attempts used: ${run.attempts?.length || 0}.`);
  if (c.decisions?.length) lines.push(`Decisions reserved for humans: ${c.decisions.join(', ')}`);
  return lines.join('\n');
}
