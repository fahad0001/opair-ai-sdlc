// Deliverable projections. Every deliverable is a projection of the canonical
// model through that target's mapping: a field map, a rendering template and a
// check against the target's required fields. The framework ships default
// mappings in .framework/mappings/<target>/<doc>.yaml; a project overlays them
// per field in project/mappings/<target>/<doc>.yaml, because target templates
// differ between projects.
//
// Mapping expressions
//   requirement.title | requirement.id | requirement.fields.priority | requirement.section(Acceptance criteria)
//   feature.title | feature.aliases.docs        (the item's feature, resolved)
//   slice                                        (per-slice targets, e.g. one story per slice)
//   render(templates/requirement-description.md) (mini template: {{id}} {{title}} {{fields.x}} {{section:Name}} {{feature.title}} {{slice}})
//   map(<expr>, {P0: must, P1: should})          join(<expr>, ", ")      'literal'
//
// fw publish <deliverable> --dry-run shows the payloads and the diff; a person
// approves and publishes with their own token. Items land as drafts; the target
// system's own workflow takes them further; fw never moves a workflow state.
import path from 'node:path';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { FRAMEWORK_DIR } from './config.mjs';
import { exists, readText, deepMerge, FwError, sha256 } from './util.mjs';
import { contentHash } from './item.mjs';

export function deliverablesConfig(project) {
  return project.cfg.deliverables || {};
}

export function loadMapping(project, ref) {
  const rel = ref.endsWith('.yaml') ? ref : `${ref}.yaml`;
  const base = path.join(FRAMEWORK_DIR, 'mappings', rel);
  const over = path.join(project.paths.mappings, rel);
  if (!exists(base) && !exists(over)) throw new FwError('E_NOT_FOUND', `no mapping ${ref} (looked in .framework/mappings and project/mappings)`);
  let m = exists(base) ? yamlParse(readText(base)) || {} : {};
  if (exists(over)) m = deepMerge(m, yamlParse(readText(over)) || {});
  m.__ref = ref;
  return m;
}

function templateFile(project, rel) {
  for (const dir of [path.join(project.paths.mappings), path.join(FRAMEWORK_DIR, 'templates', 'projections'), path.join(FRAMEWORK_DIR, 'mappings')]) {
    const f = path.join(dir, rel.replace(/^templates\//, ''));
    if (exists(f)) return f;
  }
  throw new FwError('E_NOT_FOUND', `projection template ${rel} not found`);
}

function getPath(obj, p) {
  return String(p)
    .split('.')
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function scopeFor(project, item, slice) {
  const fields = item.fields || {};
  const featureId = fields.feature || (item.links?.refines || []).find((t) => t.startsWith('FEAT-'));
  const feature = featureId ? project.store.tryGet(featureId) : null;
  const view = (it) =>
    it && {
      id: it.id,
      title: it.title,
      state: it.state,
      type: it.type,
      fields: it.fields,
      aliases: it.fields?.aliases || {},
      links: it.links,
      sections: it.sections,
      ...it.fields,
    };
  return { [item.type]: view(item), item: view(item), feature: view(feature), slice, project: project.cfg.project };
}

export function renderTemplate(text, scope) {
  const it = scope.item || {};
  return String(text)
    .replace(/\{\{\s*section:([^}]+?)\s*\}\}/g, (_, name) => String(it.sections?.[name.trim()] ?? '').trim())
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => {
      const v = getPath(scope, k) ?? getPath(it, k);
      return v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function evalExpr(project, expr, scope) {
  const e = String(expr).trim();
  let m;
  if ((m = e.match(/^'(.*)'$/s)) || (m = e.match(/^"(.*)"$/s))) return m[1];
  if ((m = e.match(/^render\((.+)\)$/))) return renderTemplate(readText(templateFile(project, m[1].trim())), scope);
  if ((m = e.match(/^map\((.+?),\s*(\{.*\})\s*\)$/s))) {
    const v = evalExpr(project, m[1], scope);
    const table = yamlParse(m[2]) || {};
    return table[v] ?? table.default ?? v;
  }
  if ((m = e.match(/^join\((.+?),\s*['"](.*)['"]\s*\)$/))) {
    const v = evalExpr(project, m[1], scope);
    return Array.isArray(v) ? v.join(m[2]) : v;
  }
  if ((m = e.match(/^([\w-]+)\.section\((.+)\)$/))) return String(scope[m[1]]?.sections?.[m[2].trim()] ?? '').trim();
  if (e === 'slice') return scope.slice;
  return getPath(scope, e);
}

export function projectItem(project, mapping, item, { slice } = {}) {
  const scope = scopeFor(project, item, slice);
  const fields = {};
  for (const [k, expr] of Object.entries(mapping.fields || {})) {
    const v = evalExpr(project, expr, scope);
    if (v !== undefined && v !== null && v !== '') fields[k] = v;
  }
  const links = [];
  for (const l of mapping.links || []) {
    const to = evalExpr(project, l.to, scope);
    for (const t of [].concat(to || []).filter(Boolean)) links.push({ role: l.role, to: t });
  }
  const subtasks = (mapping.subtasks || []).map((s) => ({ summary: renderTemplate(s.summary || s, scope), description: s.description ? renderTemplate(s.description, scope) : undefined }));
  const key = slice ? `${item.id}#${slice}` : item.id;
  const payload = { key, item: item.id, slice, type: mapping.workItemType || mapping.issueType || mapping.type, fields, links, subtasks: subtasks.length ? subtasks : undefined };
  payload.hash = sha256(JSON.stringify({ fields, links, subtasks })).slice(0, 16);
  payload.itemHash = contentHash(item);
  return payload;
}

export function validatePayload(mapping, payload) {
  const missing = (mapping.required || []).filter((k) => payload.fields[k] == null || payload.fields[k] === '');
  return missing;
}

// Which deliverables include this item, and their payloads.
export function payloadsFor(project, item, { only } = {}) {
  const out = [];
  for (const [name, d] of Object.entries(deliverablesConfig(project))) {
    if (only && name !== only) continue;
    if (d.types && !d.types.includes(item.type)) continue;
    if (d.when === 'designImpact' && item.fields?.designImpact?.required === false) continue;
    if (!d.mapping) continue;
    const mapping = loadMapping(project, d.mapping);
    const slices = d.per === 'slice' ? [].concat(item.fields?.slices || []) : [undefined];
    for (const slice of slices.length ? slices : [undefined]) out.push({ deliverable: name, config: d, mapping, payload: projectItem(project, mapping, item, { slice }) });
  }
  return out;
}

// Gate check: the item's projections are valid against each target mapping.
export function projectionCheck(project, item, c = {}) {
  const res = [];
  let list;
  try {
    list = payloadsFor(project, item, { only: c.deliverable });
  } catch (e) {
    return { passed: false, message: `projection failed: ${e.message}` };
  }
  if (!list.length) return { passed: true, message: 'no deliverable projects this item type' };
  for (const p of list) {
    const missing = validatePayload(p.mapping, p.payload);
    if (missing.length) res.push(`${p.deliverable}${p.payload.slice ? `#${p.payload.slice}` : ''}: missing ${missing.join(', ')}`);
  }
  return { passed: !res.length, message: res.length ? res.join('; ') : `valid for ${[...new Set(list.map((p) => p.deliverable))].join(', ')}` };
}

// Publish (or dry-run) a deliverable through its connector.
export async function publish(project, name, { ids, dryRun = true, fetchImpl } = {}) {
  const d = deliverablesConfig(project)[name];
  if (!d) throw new FwError('E_NOT_FOUND', `no deliverable "${name}" in project/fw.config.json "deliverables". Configured: ${Object.keys(deliverablesConfig(project)).join(', ') || 'none'}`);
  const { runConnector } = await import('./connectors/sdk.mjs');
  const idx = project.index.refresh();
  let items = idx.all().filter((r) => !d.types || d.types.includes(r.type));
  if (d.states) items = items.filter((r) => d.states.includes(r.state));
  if (ids?.length) items = items.filter((r) => ids.includes(r.id));
  const payloads = [];
  const invalid = [];
  for (const r of items) {
    const item = project.store.get(r.id);
    for (const p of payloadsFor(project, item, { only: name })) {
      const missing = validatePayload(p.mapping, p.payload);
      if (missing.length) invalid.push({ key: p.payload.key, missing });
      else payloads.push(p.payload);
    }
  }
  const published = project.gates ? Object.fromEntries(items.map((r) => [r.id, project.gates.withRecord(project.store.get(r.id)).fields.published?.[name]])) : {};
  const diff = payloads.map((p) => {
    const prev = published[p.item]?.payloads?.[p.key];
    return { key: p.key, op: prev ? (prev === p.hash ? 'unchanged' : 'update') : 'create' };
  });
  const changed = payloads.filter((p, i) => diff[i].op !== 'unchanged');
  const result = await runConnector(project, d.connector, 'publishItems', { deliverable: name, config: d, payloads: changed, dryRun, fetchImpl });
  if (!result.dryRun) {
    for (const a of result.actions || []) {
      const p = changed.find((x) => x.key === a.key);
      if (!p) continue;
      project.ledger.append({ type: 'publish.done', item: p.item, data: { deliverable: name, key: p.key, slice: p.slice, remote: a.remote, payloadHash: p.hash, itemHash: p.itemHash, state: a.state || d.draftState || 'draft' } });
    }
  }
  return { deliverable: name, connector: d.connector, dryRun: result.dryRun, diff, invalid, actions: result.actions, policy: result.policy };
}

// Pull back remote IDs, review states and drift.
export async function pullStates(project, name, { fetchImpl } = {}) {
  const d = deliverablesConfig(project)[name];
  if (!d) throw new FwError('E_NOT_FOUND', `no deliverable "${name}"`);
  const { runConnector } = await import('./connectors/sdk.mjs');
  const refs = [];
  for (const r of project.index.refresh().all()) {
    const pub = project.gates.withRecord(project.store.get(r.id)).fields.published?.[name];
    for (const [key, remote] of Object.entries(pub?.remotes || {})) refs.push({ item: r.id, key, remote, payloadHash: pub.payloads?.[key] });
  }
  const res = await runConnector(project, d.connector, 'pullStates', { deliverable: name, config: d, refs, dryRun: false, fetchImpl });
  for (const s of res.states || []) project.ledger.append({ type: 'publish.state', item: s.item, data: { deliverable: name, key: s.key, remote: s.remote, state: s.state, drift: s.drift || undefined } });
  return res;
}

// Fold publish events into fields.published[deliverable] for gates.
export function foldPublished(events) {
  const out = {};
  for (const e of events) {
    if (e.type !== 'publish.done' && e.type !== 'publish.state') continue;
    const d = e.data || {};
    const p = (out[d.deliverable] ||= { payloads: {}, remotes: {}, states: {} });
    if (e.type === 'publish.done') {
      p.payloads[d.key] = d.payloadHash;
      p.remotes[d.key] = d.remote;
      p.states[d.key] = d.state;
      p.hash = d.itemHash;
      p.drift = undefined;
    } else {
      p.states[d.key] = d.state;
      if (d.drift) p.drift = d.drift;
    }
    const states = Object.values(p.states);
    p.state = states.length && states.every((s) => s === states[0]) ? states[0] : states.join('/');
  }
  return out;
}
