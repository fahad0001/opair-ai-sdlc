// Three-way merge of memory items at field, link and section granularity.
// Used by the store (auto-merge on a version conflict) and by the git merge
// driver (`fw merge-driver %O %A %B %P`), so concurrent edits on different
// fields or sections of one item merge cleanly, on one machine or across many.
import path from 'node:path';
import { isObj } from './util.mjs';
import { parseId, newId } from './ids.mjs';
import { parseItem, serializeItem, normalizeLinks, sortDeep } from './item.mjs';

const SET_FIELDS = new Set(['tags', 'aliases', 'components', 'labels']);
const IGNORE = new Set(['version', 'updated', 'hash']);

const same = (a, b) => JSON.stringify(sortDeep(a ?? null)) === JSON.stringify(sortDeep(b ?? null));

function mergeSet(base = [], ours = [], theirs = []) {
  const b = new Set(base);
  const removed = new Set([...b].filter((x) => !ours.includes(x) || !theirs.includes(x)));
  return [...new Set([...ours, ...theirs])].filter((x) => !(b.has(x) && removed.has(x)));
}

function mergeValue(key, base, ours, theirs, conflicts, kind) {
  if (same(ours, theirs)) return ours;
  if (same(ours, base)) return theirs;
  if (same(theirs, base)) return ours;
  if (Array.isArray(ours) && Array.isArray(theirs) && (SET_FIELDS.has(key) || kind === 'link')) return mergeSet(base || [], ours, theirs);
  if (isObj(ours) && isObj(theirs) && kind === 'field') {
    const out = {};
    for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base || {})])) {
      const v = mergeValue(`${key}.${k}`, base?.[k], ours[k], theirs[k], conflicts, kind);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  conflicts.push({ kind, key, base, ours, theirs });
  return ours;
}

export function merge3(base, ours, theirs) {
  const conflicts = [];
  base = base || { fields: {}, links: {}, sections: {}, title: '', state: undefined };
  const fields = {};
  const keys = new Set([...Object.keys(ours.fields), ...Object.keys(theirs.fields), ...Object.keys(base.fields || {})]);
  for (const k of keys) {
    if (IGNORE.has(k) || k === 'links' || k === 'id' || k === 'type') continue;
    const v = mergeValue(k, base.fields?.[k], ours.fields[k], theirs.fields[k], conflicts, 'field');
    if (v !== undefined) fields[k] = v;
  }
  const links = {};
  const ol = normalizeLinks(ours.links);
  const tl = normalizeLinks(theirs.links);
  const bl = normalizeLinks(base.links);
  for (const rel of new Set([...Object.keys(ol), ...Object.keys(tl), ...Object.keys(bl)])) {
    const v = mergeSet(bl[rel] || [], ol[rel] || [], tl[rel] || []);
    if (v.length) links[rel] = v;
  }
  const sections = {};
  const order = [...new Set([...(ours.sections.__order || []), ...Object.keys(ours.sections), ...(theirs.sections.__order || []), ...Object.keys(theirs.sections)])];
  for (const s of new Set([...order, ...Object.keys(base.sections || {})])) {
    const b = base.sections?.[s];
    const o = ours.sections[s];
    const t = theirs.sections[s];
    if (same(o, t)) {
      if (o !== undefined) sections[s] = o;
    } else if (same(o, b)) {
      if (t !== undefined) sections[s] = t;
    } else if (same(t, b)) {
      if (o !== undefined) sections[s] = o;
    } else {
      conflicts.push({ kind: 'section', key: s, base: b, ours: o, theirs: t });
      sections[s] = `<<<<<<< ours\n${o ?? ''}\n=======\n${t ?? ''}\n>>>>>>> theirs`;
    }
  }
  Object.defineProperty(sections, '__order', { value: order.filter((k) => k in sections), enumerable: false });
  const title = mergeValue('title', base.title, ours.title, theirs.title, conflicts, 'field');
  const state = mergeValue('state', base.state, ours.state, theirs.state, conflicts, 'state');
  const version = Math.max(ours.version || 1, theirs.version || 1) + 1;
  const updated = [ours.fields.updated, theirs.fields.updated].filter(Boolean).sort().at(-1);
  return {
    item: { id: ours.id, type: ours.type, title, state, version, fields: { ...fields, ...(updated ? { updated } : {}) }, links, sections },
    conflicts,
  };
}

// git merge driver: merge3 on files; writes the result to `oursPath`.
// Returns 0 when clean, 1 when conflicts remain (markers are written into the
// conflicting sections; field conflicts keep "ours" and are listed in a
// `merge-conflicts` field so `fw doctor` and the dashboard flag them).
export function mergeFiles(fsMod, basePath, oursPath, theirsPath, pathname) {
  const read = (p) => {
    try {
      const t = fsMod.readFileSync(p, 'utf8');
      return t.trim() ? parseItem(t, p) : null;
    } catch {
      return null;
    }
  };
  const base = read(basePath);
  const ours = read(oursPath);
  const theirs = read(theirsPath);
  if (!ours || !theirs) return 1;
  if (ours.id !== theirs.id) return 1; // add/add of different items with one ID: let git report it
  // ID clash: both sides created a different item with the same random ID (no
  // common base, different creation). Keep ours in place, write theirs under a
  // fresh ID next to it, and stop the merge so a person adds the new file and
  // checks references that meant the other item.
  if (!base && ours.fields.created && theirs.fields.created && ours.fields.created !== theirs.fields.created) {
    const p = parseId(theirs.id);
    // %P is the file's path in the repository; git's %A is a temporary file.
    const dir = pathname ? path.dirname(pathname) : '.';
    let fresh;
    for (let i = 0; i < 20 && (!fresh || fsMod.existsSync(path.join(dir, `${fresh}.md`))); i++) fresh = newId(p.prefix, p.area, p.code.length);
    const t = { ...theirs, id: fresh, fields: { ...theirs.fields, 'renumbered-from': ours.id } };
    const target = path.join(dir, `${fresh}.md`);
    fsMod.writeFileSync(target, serializeItem(t));
    fsMod.writeFileSync(oursPath, serializeItem(ours));
    process.stderr.write(`fw: ID clash on ${ours.id}: two different items were created with it ("${ours.title}" here, "${theirs.title}" on the other side).\n` + `    Kept "${ours.title}" as ${ours.id}; wrote "${theirs.title}" as ${fresh} (${target}).\n` + `    git add both files, then check links and code tags that meant "${theirs.title}" and change them to ${fresh}.\n`);
    return 1;
  }
  const { item, conflicts } = merge3(base, ours, theirs);
  const fieldConflicts = conflicts.filter((c) => c.kind !== 'section');
  if (fieldConflicts.length) item.fields['merge-conflicts'] = fieldConflicts.map((c) => ({ key: c.key, theirs: c.theirs }));
  fsMod.writeFileSync(oursPath, serializeItem(item));
  return conflicts.length ? 1 : 0;
}
