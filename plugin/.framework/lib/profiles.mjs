// Way-of-working profiles.
//
// A project composes four profiles:
//   documents   - artifact types, sections, links, lifecycles, gates, deliverables
//                 (ieee by default, lean, iso-29148, v-model, frs-srs-sdd-sts, or your own)
//   methodology - planning items, cadence, workflow, WIP, ceremonies (scrum, kanban, xp, ...)
//   team        - roles, approvals, locking strictness (solo, single-team, multi-team)
//   topology    - where memory and code live (single-repo, monorepo, hub-and-spokes,
//                 multi-repo, central, federated)
//
// Built-in profiles live in .framework/profiles/<kind>/<name>.yaml. A project
// can add or override any of them in project/profiles/<kind>/<name>.yaml, and a
// profile can `extends:` another one and change only what differs.
import path from 'node:path';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { FRAMEWORK_DIR } from './config.mjs';
import { exists, readText, deepMerge, FwError, listFiles, isObj } from './util.mjs';

export const KINDS = ['documents', 'methodology', 'team', 'topology'];
const DIRS = { documents: 'documents', methodology: 'methodologies', team: 'teams', topology: 'topologies' };

export function builtinProfileDir(kind) {
  return path.join(FRAMEWORK_DIR, 'profiles', DIRS[kind]);
}

export function listProfiles(kind, projectProfilesDir) {
  const names = new Set();
  for (const dir of [builtinProfileDir(kind), projectProfilesDir && path.join(projectProfilesDir, DIRS[kind])]) {
    if (!dir || !exists(dir)) continue;
    for (const f of listFiles(dir, { recursive: false, filter: (p) => p.endsWith('.yaml') })) names.add(path.basename(f, '.yaml'));
  }
  return [...names].sort();
}

export function loadProfile(kind, ref, projectProfilesDir, seen = new Set(), extraDirs = []) {
  if (isObj(ref)) return ref; // inline profile in config
  if (seen.has(`${kind}:${ref}`)) throw new FwError('E_PROFILE_CYCLE', `profile ${kind}/${ref} extends itself`);
  seen.add(`${kind}:${ref}`);
  const candidates = [];
  if (ref.endsWith('.yaml') || ref.includes('/')) candidates.push(path.resolve(projectProfilesDir ? path.dirname(projectProfilesDir) : process.cwd(), '..', ref), path.resolve(ref));
  if (projectProfilesDir) candidates.push(path.join(projectProfilesDir, DIRS[kind], `${ref}.yaml`));
  for (const d of extraDirs.filter(Boolean)) candidates.push(path.join(d, DIRS[kind], `${ref}.yaml`));
  candidates.push(path.join(builtinProfileDir(kind), `${ref}.yaml`));
  const file = candidates.find(exists);
  if (!file) throw new FwError('E_PROFILE', `unknown ${kind} profile "${ref}". Available: ${listProfiles(kind, projectProfilesDir).join(', ')}`);
  let prof = yamlParse(readText(file)) || {};
  if (prof.extends) {
    const base = loadProfile(kind, prof.extends, projectProfilesDir, seen, extraDirs);
    const { extends: _e, ...rest } = prof;
    prof = mergeProfile(base, rest);
  }
  prof.name = prof.name || ref;
  prof.__file = file;
  return prof;
}

// Profiles merge like objects, except that `remove:` lists drop inherited keys,
// for example `remove: { types: [epic] }`.
function mergeProfile(base, over) {
  const b = structuredClone(base);
  if (isObj(over.remove)) {
    for (const [section, keys] of Object.entries(over.remove)) for (const k of [].concat(keys)) if (isObj(b[section])) delete b[section][k];
  }
  const { remove: _r, ...rest } = over;
  return deepMerge(b, rest);
}

export function composeWay(cfg, projectProfilesDir, parentProfilesDir) {
  const way = {};
  for (const kind of KINDS) way[kind] = loadProfile(kind, cfg.way?.[kind] ?? defaults[kind], projectProfilesDir, new Set(), [parentProfilesDir]);
  // Methodology may add planning types (task, bug, iteration) the document set lacks.
  const types = { ...(way.documents.types || {}) };
  for (const [name, def] of Object.entries(way.methodology.adds?.types || {})) if (!types[name]) types[name] = def;
  for (const [name, def] of Object.entries(types)) {
    def.name = name;
    def.prefix = def.prefix || name.slice(0, 4).toUpperCase();
    def.dir = def.dir || `${name}s`;
    def.lifecycle = def.lifecycle || 'default';
  }
  const lifecycles = { ...(way.documents.lifecycles || {}), ...(way.methodology.adds?.lifecycles || {}) };
  const gates = { ...(way.documents.gates || {}), ...(way.methodology.adds?.gates || {}) };
  const traceRules = [...(way.documents.traceability?.rules || []), ...(way.methodology.adds?.traceability?.rules || [])];
  return {
    ...way,
    types,
    lifecycles,
    gates,
    traceRules,
    deliverables: way.documents.deliverables || [],
    prefixToType: Object.fromEntries(Object.values(types).map((t) => [t.prefix, t.name])),
  };
}

const defaults = { documents: 'ieee', methodology: 'kanban', team: 'solo', topology: 'single-repo' };

export function lifecycleFor(way, type) {
  const def = way.types[type];
  const lc = way.lifecycles[def?.lifecycle || 'default'] || way.lifecycles.default;
  if (!lc) throw new FwError('E_PROFILE', `no lifecycle for type ${type}`);
  return lc;
}

export function findTransition(way, type, from, to) {
  const lc = lifecycleFor(way, type);
  return (lc.transitions || []).find((t) => (t.from === from || t.from === '*' || (Array.isArray(t.from) && t.from.includes(from))) && t.to === to);
}
