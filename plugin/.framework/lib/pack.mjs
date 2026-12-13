// v4 context packs: what a light model needs to act, and nothing else.
//
//   $ fw context REQ-CART-K7Q2 --for developer --slice frontend --budget 4000
//   REQ-CART-K7Q2  <title>  [P1 · designed · owner j.doe]
//   Slice:     frontend · <repo folder> · branch <current branch>
//   Criteria:  AC1 ... · AC3 ... · ERR2 ... · EDGE1 ...
//   Design:    ADR-... <summary> · DES-... <summary>
//   Code:      src/x.tsx:40 · src/api.ts:12
//   Tests:     3 tagged; AC3 and ERR2 untested
//   Findings:  VER-... <title>
//   Last build: <digest head> (fw evidence show <commit>)
//   Next step: <pointer> · skill <name>
//   ~620 tokens · more: fw show <ID> --section ERR
//
// Retrieval order: exact ID or alias, then hybrid search, then graph expansion,
// capped at the budget. Every line carries an ID the agent can expand.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { FRAMEWORK_DIR } from './config.mjs';
import { subItems } from './item.mjs';
import { estimateTokens, exists, readText } from './util.mjs';
import { buildContext } from './context.mjs';
import { pending } from './evidence.mjs';

let ROUTING = null;
export function routing(project) {
  if (ROUTING) return ROUTING;
  const base = yamlParse(readText(path.join(FRAMEWORK_DIR, 'workflows', 'routing.yaml'))) || {};
  const over = project && exists(path.join(project.paths.overlays, 'routing.yaml')) ? yamlParse(readText(path.join(project.paths.overlays, 'routing.yaml'))) || {} : {};
  ROUTING = { rules: [...(over.rules || []), ...(base.rules || [])], routeByCause: { ...(base.routeByCause || {}), ...(over.routeByCause || {}) } };
  return ROUTING;
}

function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export function facts(project, item, { slice } = {}) {
  const idx = project.index.ensure();
  const gates = project.gates;
  const rec = gates.withRecord(item);
  const criteria = [];
  for (const [section, prefix] of [['Acceptance criteria', 'AC'], ['Error cases', 'ERR'], ['Edge cases', 'EDGE'], ['Unhappy flows', 'UF']]) for (const s of subItems(item, section, prefix)) criteria.push(s);
  const tr = project.trace?.forItem(item.id) || { code: [], tests: [] };
  const taggedTests = new Set(tr.tests.map((t) => t.ref));
  const untested = criteria.filter((c) => /^(AC|ERR)/.test(c.key) && !taggedTests.has(c.id));
  const inbound = idx.inbound.get(item.id) || [];
  const tcs = inbound.filter((l) => l.rel === 'verifies').map((l) => l.from);
  const coveredByTc = new Set(inbound.filter((l) => l.rel === 'verifies').map((l) => l.to));
  const noTc = criteria.filter((c) => /^(AC|ERR)/.test(c.key) && !coveredByTc.has(c.id));
  const design = [...new Set([...inbound.filter((l) => l.rel === 'satisfies').map((l) => l.from), ...[].concat(item.fields?.designImpact?.decisions || []), ...[].concat(item.fields?.designImpact?.elements || []), ...(item.links?.['decided-by'] || [])])];
  const findings = idx.all().filter((r) => r.type === 'finding' && r.state === 'open' && Object.values(r.links || {}).flat().some((t) => String(t).startsWith(item.id)));
  const ev = rec.fields.evidence || [];
  const lastBuild = ev.filter((e) => e.type === 'build' && (!slice || e.slice === slice)).at(-1);
  const flowsMissing = ['Unhappy flows', 'Error cases', 'Edge cases'].some((s) => {
    const prefix = { 'Unhappy flows': 'UF', 'Error cases': 'ERR', 'Edge cases': 'EDGE' }[s];
    return !subItems(item, s, prefix).length && !/^\s*(?:[-*]\s*)?none\s*[:\-–]\s*\S/im.test(item.sections?.[s] || '');
  });
  const protos = idx.all().filter((r) => r.type === 'prototype' && item.fields?.feature && (r.fields?.feature === item.fields.feature || (r.links?.['part-of'] || []).includes(item.fields.feature)));
  let claimsOpen = 0;
  for (const p of protos) {
    const full = project.store.tryGet(p.id);
    for (const c of full ? subItems(full, 'Claims', 'CLM') : []) if (!/\brejected\b\s*[:\-–]/i.test(c.text) && !(idx.inbound.get(p.id) || []).some((l) => l.to === c.id)) claimsOpen++;
  }
  return { rec, criteria, untested, tcs, noTc, design, findings, lastBuild, flowsMissing, claimsOpen, code: tr.code, tests: tr.tests, watching: null };
}

export function condition(project, item, f, name, { slice } = {}) {
  switch (name) {
    case 'always':
      return true;
    case 'no-criteria':
      return !f.criteria.some((c) => c.key.startsWith('AC'));
    case 'flows-missing':
      return f.flowsMissing;
    case 'claims-open':
      return item.type === 'prototype' ? !subItems(item, 'Claims', 'CLM').length : f.claimsOpen > 0;
    case 'design-impact-unset':
      return !item.fields?.designImpact || (item.fields.designImpact.required !== true && item.fields.designImpact.required !== false);
    case 'tests-missing':
      return f.noTc.length > 0;
    case 'untested-in-code':
      return f.untested.length > 0;
    case 'build-failed':
      return f.lastBuild?.result === 'fail';
    case 'build-running':
      return pending(project).length > 0;
    case 'quality-failed':
      return (f.rec.fields.evidence || []).filter((e) => e.type === 'quality-gate' && (!slice || e.slice === slice)).at(-1)?.result === 'fail';
    case 'mutation-missing':
      return !(f.rec.fields.evidence || []).some((e) => e.type === 'mutation');
    case 'findings-open':
      return f.findings.length > 0;
    case 'gate-ready':
      return true;
    default:
      return false;
  }
}

export function nextStep(project, item, role, f, opts = {}) {
  const r = routing(project);
  const roles = [role, role?.replace(/-strong$/, '')].filter(Boolean);
  for (const rule of r.rules) {
    if (!roles.includes(rule.role) || (rule.type && rule.type !== item.type) || (rule.state && ![].concat(rule.state).includes(item.state))) continue;
    if (!condition(project, item, f, rule.when || 'always', opts)) continue;
    const fill = (s) =>
      String(s)
        .replace(/\{id\}/g, item.id)
        .replace(/\{untested\}/g, f.untested.map((u) => u.key).join(' and ') || 'the untested criteria')
        .replace(/\{commit\}/g, f.lastBuild?.commit?.slice(0, 7) || '<commit>');
    return { next: fill(rule.next), skill: rule.skill };
  }
  if (f.findings.length && role === 'conductor') {
    const cause = f.findings[0].fields?.cause || 'other';
    return { next: `${r.routeByCause[cause] || 'conductor'}: resolve ${f.findings[0].id} (${cause})`, skill: 'cond-route-next' };
  }
  return { next: `no rule for ${role || 'this role'} at ${item.type}/${item.state}; run fw status ${item.id}`, skill: null };
}

function currentBranch(dir) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

// The pack for one item and role (requirements get the full v4 shape).
export function contextPack(project, id, { role, slice, budget, untestedOnly = false } = {}) {
  const idx = project.index.ensure();
  const rec = idx.get(id);
  if (!rec) {
    const ctx = buildContext(project, { query: id, role, budget });
    return { text: ctx.markdown, tokens: estimateTokens(ctx.markdown), ids: ctx.items?.map((i) => i.id) || [] };
  }
  const item = project.store.get(rec.id);
  const B = budget || project.cfg.models?.contextBudget?.[role?.replace(/-strong$/, '')] || project.cfg.models?.contextBudget?.default || 3000;
  const f = facts(project, item, { slice });
  const owner = typeof item.fields.owner === 'object' ? item.fields.owner?.human : item.fields.owner;
  const L = [];
  L.push(`${item.id}  ${item.title}  [${[item.fields.priority, item.state, owner && `owner ${owner}`].filter(Boolean).join(' · ')}]`);
  if (item.type === 'requirement') {
    const slices = [].concat(item.fields.slices || []);
    if (slice || slices.length) {
      const s = slice || (project.spoke?.component && slices.includes(project.spoke.component) ? project.spoke.component : null);
      const repo = s && (project.cfg.repos || []).find((r) => r.component === s);
      const dir = repo?.folder ? path.resolve(project.root, repo.folder) : project.spoke?.path;
      const br = dir ? currentBranch(dir) : null;
      L.push(`Slice:     ${s ? [s, repo?.folder && path.basename(repo.folder), br && `branch ${br}`].filter(Boolean).join(' · ') : `${slices.join(', ')} (pick one with --slice)`}`);
    }
    if (untestedOnly) {
      L.push(`Untested:  ${f.untested.map((u) => `${u.key} ${clip(u.text, 60)}`).join(' · ') || 'none'}`);
    } else {
      L.push(`Criteria:  ${f.criteria.map((c) => `${c.key} ${clip(c.text, 48)}`).join(' · ') || 'none yet'}`);
    }
    if (f.design.length) L.push(`Design:    ${f.design.map((d) => `${d} ${clip(idx.get(d)?.summary || idx.get(d)?.title, 60)}`).join(' · ')}`);
    else if (item.fields.designImpact?.required === false) L.push(`Design:    no design impact (${clip(item.fields.designImpact.reason, 60)})`);
    const codeRefs = [...new Map(f.code.map((c) => [`${c.file}`, c])).values()].slice(0, 6);
    if (codeRefs.length) L.push(`Code:      ${codeRefs.map((c) => (c.line ? `${c.file}:${c.line}` : c.file)).join(' · ')}`);
    L.push(`Tests:     ${new Set(f.tests.map((t) => t.file)).size} tagged file(s), ${f.tcs.length} test case(s); ${f.untested.length ? `${f.untested.map((u) => u.key).join(', ')} untested` : 'every criterion and error case tagged'}`);
  } else {
    L.push(`Summary:   ${clip(rec.summary, 300)}`);
    const links = idx.links(rec.id).slice(0, 8);
    if (links.length) L.push(`Links:     ${links.map((l) => `${l.dir === 'out' ? '' : '← '}${l.rel} ${l.dir === 'out' ? l.to : l.from}`).join(' · ')}`);
  }
  if (f.findings.length) L.push(`Findings:  ${f.findings.map((x) => `${x.id} ${clip(x.title, 50)}`).join(' · ')}`);
  if (f.lastBuild) L.push(`Last build: ${f.lastBuild.slice || ''} ${String(f.lastBuild.result).toUpperCase()}${f.lastBuild.commit ? ` (fw evidence show ${f.lastBuild.commit.slice(0, 7)})` : ''}`.replace(/\s+/g, ' '));
  const overrides = (f.rec.fields.overrides || []).filter((o) => !o.expires || Date.parse(o.expires) > Date.now());
  if (overrides.length) L.push(`Overrides: ${overrides.map((o) => `${o.gate}/${o.check} until ${o.expires?.slice(0, 10) || 'no expiry'}`).join(' · ')}`);
  // Neighbours by graph expansion, while budget remains.
  const used = new Set([item.id, ...f.design, ...f.findings.map((x) => x.id)]);
  const extra = idx.expand([item.id], { limit: 10, exclude: [...used] });
  const ns = nextStep(project, item, role, f, { slice });
  const tail = [`Next step: ${ns.next}${ns.skill ? ` · skill ${ns.skill}` : ''}`];
  let text = L.join('\n');
  const related = [];
  for (const e of extra) {
    const line = `${e.id} ${clip(idx.get(e.id)?.title, 60)}`;
    if (estimateTokens(text + '\n' + related.concat(line).join(' · ') + tail.join('\n')) > B - 40) break;
    related.push(line);
  }
  if (related.length) text += `\nRelated:   ${related.join(' · ')}`;
  text += '\n' + tail.join('\n');
  const tokens = estimateTokens(text);
  text += `\n~${tokens} tokens · more: fw show ${item.id} --section <name> · fw query trace ${item.id}`;
  return { text, tokens, next: ns, ids: [item.id, ...f.design, ...related.map((r) => r.split(' ')[0])] };
}
