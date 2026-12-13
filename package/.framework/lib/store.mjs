// The memory store: reads, transactional writes, versioning, proposals, baselines.
//
// Guarantees
//   Atomic       A transaction's items all change or none do, also across a crash:
//                changes are staged, a journal is flushed to disk, then files are
//                renamed into place; recovery rolls a half-applied commit forward
//                (journal says "committing") or discards it ("prepared").
//   Isolated     Items are locked in sorted ID order for the validate-and-write
//                critical section; contended locks follow wait-die (see locks.mjs).
//   No lost      Every update carries the version it was based on. If the item
//   updates      changed meanwhile the write fails with E_CONFLICT, or, with
//                merge: 'auto', is three-way merged at field and section level
//                when the changes do not overlap.
//   Versioned    Each content change bumps `version`, appends to the ledger and
//                keeps a local snapshot; baselines freeze sets of versions; git
//                keeps the durable history.
//   Recorded     Every change is a ledger event with actor, session and reason.
import fs from 'node:fs';
import path from 'node:path';
import { parseItem, serializeItem, contentHash, normalizeLinks, parseSections } from './item.mjs';
import { newId, parseId, normalizeArea, isId } from './ids.mjs';
import { merge3 } from './merge.mjs';
import { validateItem, sectionDefs } from './schema.mjs';
import { lifecycleFor } from './profiles.mjs';
import {
  FwError, ensureDir, exists, readText, readJson, writeJsonAtomic, atomicWrite, renameWithRetry,
  nowIso, randomToken, processAlive, hostName, isObj, clone, listFiles, rel, redact,
} from './util.mjs';

function safeHash(text, fallback) {
  try {
    return contentHash(parseItem(text, 'x.md'));
  } catch {
    return contentHash(fallback);
  }
}

export class Store {
  constructor(project) {
    this.p = project;
    this.paths = project.paths;
    this.way = project.way;
    this.locks = project.locks;
    this.ledger = project.ledger;
    this.index = project.index;
  }

  // ---------- reading ----------

  fileFor(id, type, fields) {
    const pid = parseId(id);
    if (!pid) throw new FwError('E_BAD_ID', `"${id}" is not a valid item ID`);
    const t = type || this.way.prefixToType[pid.prefix];
    const def = this.way.types[t];
    if (def && def.dir.includes('{')) {
      // Scoped folders, e.g. knowledge/{component}: project-wide or per component.
      if (!fields) {
        const r = this.index.get(id);
        if (r) return path.join(this.p.root, r.path);
      }
      const dir = def.dir.replace(/\{(\w+)\}/g, (_, k) => String(fields?.[k] || fields?.scope || 'project').replace(/[^A-Za-z0-9_-]/g, '-'));
      return path.join(this.paths.memory, dir, `${pid.base}.md`);
    }
    if (def) return path.join(this.paths.memory, def.dir, `${pid.base}.md`);
    const r = this.index.get(id);
    if (r) return path.join(this.p.root, r.path);
    throw new FwError('E_UNKNOWN_TYPE', `no type uses prefix ${pid.prefix}`);
  }

  locate(id) {
    if (String(id).includes(':')) return this.p.federation?.locate(id) || null;
    let file;
    try {
      file = this.fileFor(id);
    } catch {
      file = null;
    }
    if (file && exists(file)) return file;
    const r = this.index.ensure().get(id);
    if (r) return path.join(this.p.root, r.path);
    return null;
  }

  get(id, { snapshot = false } = {}) {
    if (String(id).includes(':')) {
      const remote = this.p.federation?.get(id);
      if (!remote) throw new FwError('E_NOT_FOUND', `${id} not found in federated projects`);
      return remote;
    }
    const file = this.locate(String(id).replace(/\.[A-Za-z]+\d+$/, ''));
    if (!file) throw new FwError('E_NOT_FOUND', `${id} does not exist`, { suggestions: this.index.search(String(id), { limit: 3 }).map((s) => s.id) });
    const text = fs.readFileSync(file, 'utf8');
    const item = parseItem(text, rel(this.p.root, file));
    item.path = rel(this.p.root, file);
    item.hash = contentHash(item);
    if (snapshot) this.snapshot(item, text);
    return item;
  }

  tryGet(id) {
    try {
      return this.get(id);
    } catch (e) {
      if (e.code === 'E_NOT_FOUND' || e.code === 'E_BAD_ID') return null;
      throw e;
    }
  }

  snapshot(item, text) {
    const f = path.join(this.paths.history, item.id, `${item.version}.md`);
    if (!exists(f)) {
      try {
        atomicWrite(f, text || serializeItem(item));
      } catch {
        /* snapshots are best effort */
      }
    }
  }

  snapshotAt(id, version) {
    const f = path.join(this.paths.history, id, `${version}.md`);
    if (exists(f)) return parseItem(readText(f), f);
    return this.p.git?.itemAtVersion?.(this.fileFor(id), version) || null;
  }

  history(id) {
    const events = this.ledger.read({ item: id });
    const dir = path.join(this.paths.history, id);
    const snapshots = exists(dir) ? fs.readdirSync(dir).map((f) => Number(path.basename(f, '.md'))).filter(Number.isFinite).sort((a, b) => a - b) : [];
    return { id, events, snapshots };
  }

  // ---------- writing ----------

  begin(opts = {}) {
    return new Transaction(this, opts);
  }

  async transaction(fn, opts = {}) {
    const tx = this.begin(opts);
    try {
      const result = await fn(tx);
      const committed = await tx.commit();
      return { ...committed, result };
    } catch (e) {
      tx.abort();
      throw e;
    }
  }

  async create(spec, opts = {}) {
    const r = await this.transaction((tx) => tx.create(spec), opts);
    return r.items[0];
  }

  async update(id, patch, opts = {}) {
    const r = await this.transaction((tx) => tx.update(id, patch, opts), opts);
    return r.items[0];
  }

  async remove(id, opts = {}) {
    return this.transaction((tx) => tx.remove(id, opts), opts);
  }

  // Adopt a direct edit of a memory file (an agent's file tool or a human
  // editor): validate it, bump the version if the content changed, stamp
  // `updated`, record a ledger event. Returns { item, changed, warnings }.
  adopt(file, { via = 'direct-edit' } = {}) {
    const abs = path.resolve(this.p.root, file);
    const relPath = rel(this.p.root, abs);
    if (!exists(abs)) {
      const prev = this.index.ensure().byPath.get(relPath);
      if (prev) this.ledger.append({ type: 'item.deleted', item: prev.id, version: prev.version, data: { via, path: relPath } });
      this.index.refresh();
      return { item: null, changed: !!prev, deleted: prev?.id };
    }
    const text = fs.readFileSync(abs, 'utf8');
    let item;
    try {
      item = parseItem(text, relPath);
    } catch (e) {
      return { item: null, changed: false, errors: [e.message] };
    }
    const prev = this.index.ensure().byPath.get(relPath) || (item.id && this.index.get(item.id));
    const hash = contentHash(item);
    const { errors, warnings } = validateItem(item, this.way, { known: (i) => this.index.get(i) });
    if (prev && prev.hash === hash) return { item, changed: false, warnings, errors };
    const now = nowIso();
    const baseVersion = prev ? prev.version : 0;
    item.version = Math.max(baseVersion, item.version || 0) + (prev ? 1 : 0) || 1;
    if (!prev && !item.fields.created) item.fields.created = now;
    item.fields.updated = now;
    if (!item.state && this.way.types[item.type]) item.state = lifecycleFor(this.way, item.type).initial;
    const out = serializeItem(item, sectionDefs(this.way, item.type).map((s) => s.name));
    atomicWrite(abs, out);
    this.snapshot(item, out);
    this.ledger.append({
      type: prev ? 'item.updated' : 'item.created',
      item: item.id,
      version: item.version,
      data: { via, path: relPath, from: baseVersion, title: item.title, changed: prev ? diffKeys(prev, item) : undefined, hash: contentHash(item) },
    });
    this.index.refresh();
    return { item, changed: true, warnings, errors };
  }

  // ---------- recovery ----------

  // Called on open, by `fw doctor`, and before taking over a stale
  // transaction lock (so a crashed commit is completed before anyone else
  // writes those items).
  recover({ txId } = {}) {
    const results = [];
    if (!exists(this.paths.tx)) return results;
    for (const d of fs.readdirSync(this.paths.tx)) {
      if (txId && d !== txId && !d.startsWith(txId + '~')) continue;
      const dir = path.join(this.paths.tx, d);
      // Directory names carry the owner: <txid>~<host>~<pid>. Never touch a
      // transaction whose process is still running, or one just being created.
      const [, ownerHost, ownerPid] = d.split('~');
      const pidNum = Number(ownerPid);
      let ageMs = 0;
      try {
        ageMs = Date.now() - fs.statSync(dir).mtimeMs;
      } catch {
        continue;
      }
      if (ownerHost === hostTag() && pidNum === process.pid && this.p.activeTx?.has(d.split('~')[0])) continue;
      if (ownerHost === hostTag() && pidNum !== process.pid && processAlive(pidNum)) continue;
      if (ownerHost && ownerHost !== hostTag() && ageMs < 10 * 60000) continue;
      const jf = path.join(dir, 'journal.json');
      let j = null;
      try {
        j = readJson(jf);
      } catch {
        j = null;
      }
      if (!j && ageMs < 30000) continue; // journal not written yet
      if (!j || j.state === 'prepared') {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
        if (j) this.ledger.append({ type: 'tx.rolled-back', tx: j.id, data: { items: j.ops.map((o) => o.id), reason: 'crash before commit point' } });
        results.push({ tx: d, action: 'rolled-back' });
        continue;
      }
      if (j.state === 'committing') {
        const applied = [];
        const conflicts = [];
        for (const op of j.ops) {
          const staged = path.join(dir, 'staged', op.file);
          if (op.kind === 'remove') {
            if (exists(op.target)) {
              const cur = safeParse(op.target);
              if (cur && cur.version === op.baseVersion) {
                fs.rmSync(op.target, { force: true });
                applied.push(op.id);
              }
            }
            continue;
          }
          if (!exists(staged)) continue; // already renamed into place
          const cur = exists(op.target) ? safeParse(op.target) : null;
          const curVersion = cur ? cur.version : 0;
          if (curVersion === op.baseVersion) {
            renameWithRetry(staged, op.target);
            applied.push(op.id);
          } else if (curVersion !== op.newVersion) {
            const keep = path.join(this.paths.cache, 'conflicts', `${op.id}.${op.newVersion}.md`);
            renameWithRetry(staged, keep);
            conflicts.push({ id: op.id, kept: rel(this.p.root, keep) });
          }
        }
        this.ledger.append({ type: 'tx.recovered', tx: j.id, data: { items: j.ops.map((o) => o.id), applied, conflicts } });
        for (const op of j.ops) if (applied.includes(op.id)) this.ledger.append({ type: op.kind === 'create' ? 'item.created' : op.kind === 'remove' ? 'item.deleted' : 'item.updated', item: op.id, version: op.newVersion, tx: j.id, data: { via: 'recovery' } });
        results.push({ tx: d, action: 'rolled-forward', applied, conflicts });
      }
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
    if (results.length) this.index.refresh();
    return results;
  }

  // ---------- proposals (stage now, commit later, e.g. after review) ----------

  propose({ title, rationale, ops }, { actor } = {}) {
    if (!Array.isArray(ops) || !ops.length) throw new FwError('E_INPUT', 'a proposal needs at least one operation');
    const id = `P-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomToken(3)}`;
    const withBase = ops.map((op) => {
      if (op.id && op.op !== 'create') {
        const cur = this.get(op.id, { snapshot: true });
        return { ...op, baseVersion: op.baseVersion ?? cur.version };
      }
      return op;
    });
    const prop = { id, title: title || 'Proposed change', rationale: rationale || '', state: 'open', created: nowIso(), author: actor || this.p.actor, session: this.p.session, ops: withBase };
    writeJsonAtomic(path.join(this.paths.proposals, `${id}.json`), prop);
    this.ledger.append({ type: 'proposal.created', item: id, data: { title: prop.title, items: withBase.map((o) => o.id).filter(Boolean) } });
    return prop;
  }

  proposals({ state } = {}) {
    if (!exists(this.paths.proposals)) return [];
    return fs
      .readdirSync(this.paths.proposals)
      .filter((f) => f.endsWith('.json'))
      .map((f) => readJson(path.join(this.paths.proposals, f)))
      .filter((p) => !state || p.state === state)
      .sort((a, b) => b.created.localeCompare(a.created));
  }

  proposal(pid) {
    const f = path.join(this.paths.proposals, `${pid}.json`);
    if (!exists(f)) throw new FwError('E_NOT_FOUND', `proposal ${pid} not found`);
    return readJson(f);
  }

  async applyProposal(pid, { merge = 'auto' } = {}) {
    const prop = this.proposal(pid);
    if (prop.state !== 'open') throw new FwError('E_STATE', `proposal ${pid} is ${prop.state}`);
    const res = await this.transaction(async (tx) => {
      for (const op of prop.ops) await tx.apply(op, { merge });
    }, { reason: `proposal ${pid}: ${prop.title}` });
    prop.state = 'applied';
    prop.applied = { at: nowIso(), by: this.p.actor, tx: res.tx };
    writeJsonAtomic(path.join(this.paths.proposals, `${pid}.json`), prop);
    this.ledger.append({ type: 'proposal.applied', item: pid, tx: res.tx, data: { items: res.items.map((i) => i.id) } });
    return { proposal: prop, ...res };
  }

  rejectProposal(pid, reason) {
    const prop = this.proposal(pid);
    prop.state = 'rejected';
    prop.rejected = { at: nowIso(), by: this.p.actor, reason };
    writeJsonAtomic(path.join(this.paths.proposals, `${pid}.json`), prop);
    this.ledger.append({ type: 'proposal.rejected', item: pid, data: { reason } });
    return prop;
  }

  // ---------- baselines ----------

  createBaseline(name, { types, ids, note, state } = {}) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new FwError('E_INPUT', 'baseline names use letters, digits, dot, dash, underscore');
    const f = path.join(this.paths.baselines, `${name}.json`);
    if (exists(f)) throw new FwError('E_EXISTS', `baseline ${name} already exists; baselines are immutable`);
    let rows = this.index.refresh().all();
    if (types) rows = rows.filter((r) => types.includes(r.type));
    if (state) rows = rows.filter((r) => [].concat(state).includes(r.state));
    if (ids) rows = rows.filter((r) => ids.includes(r.id));
    const b = { name, created: nowIso(), by: this.p.actor, note: note || '', items: Object.fromEntries(rows.map((r) => [r.id, { version: r.version, hash: r.hash, state: r.state, title: r.title }])) };
    writeJsonAtomic(f, b);
    this.ledger.append({ type: 'baseline.created', item: name, data: { count: rows.length, note } });
    return b;
  }

  baselines() {
    if (!exists(this.paths.baselines)) return [];
    return fs.readdirSync(this.paths.baselines).filter((f) => f.endsWith('.json')).map((f) => {
      const b = readJson(path.join(this.paths.baselines, f));
      return { name: b.name, created: b.created, by: b.by, note: b.note, count: Object.keys(b.items).length };
    });
  }

  baseline(name) {
    if (name === 'working' || name === 'HEAD') {
      return { name: 'working', items: Object.fromEntries(this.index.refresh().all().map((r) => [r.id, { version: r.version, hash: r.hash, state: r.state, title: r.title }])) };
    }
    const f = path.join(this.paths.baselines, `${name}.json`);
    if (!exists(f)) throw new FwError('E_NOT_FOUND', `baseline ${name} not found`);
    return readJson(f);
  }

  diffBaselines(a, b = 'working') {
    const A = this.baseline(a).items;
    const B = this.baseline(b).items;
    const added = Object.keys(B).filter((k) => !A[k]).map((id) => ({ id, ...B[id] }));
    const removed = Object.keys(A).filter((k) => !B[k]).map((id) => ({ id, ...A[id] }));
    const changed = Object.keys(B).filter((k) => A[k] && A[k].hash !== B[k].hash).map((id) => ({ id, title: B[id].title, from: A[id].version, to: B[id].version, state: [A[id].state, B[id].state] }));
    return { from: a, to: b, added, removed, changed };
  }
}

function hostTag() {
  return hostName().replace(/[^A-Za-z0-9-]/g, '').slice(0, 24) || 'host';
}

function safeParse(file) {
  try {
    return parseItem(fs.readFileSync(file, 'utf8'), file);
  } catch {
    return null;
  }
}

function diffKeys(prevRecord, item) {
  const out = [];
  if (prevRecord.title !== item.title) out.push('title');
  if (prevRecord.state !== item.state) out.push('state');
  if (JSON.stringify(normalizeLinks(prevRecord.links)) !== JSON.stringify(normalizeLinks(item.links))) out.push('links');
  return out;
}

// Apply a patch to an item (pure).
//   { title, fields: {k: v|null}, sections: {name: text|null},
//     links: { add: {rel: [ids]}, remove: {rel: [ids]}, set: {rel: [ids]} },
//     append: {section: text} }
export function applyPatch(item, patch = {}) {
  const next = clone({ ...item, fields: { ...item.fields }, links: normalizeLinks(item.links) });
  const order = item.sections?.__order;
  next.sections = { ...(item.sections || {}) };
  if (order) Object.defineProperty(next.sections, '__order', { value: [...order], enumerable: false });
  const changed = [];
  if (patch.title !== undefined && patch.title !== item.title) {
    next.title = patch.title;
    changed.push('title');
  }
  for (const [k, v] of Object.entries(patch.fields || {})) {
    if (['id', 'type', 'version', 'state', 'links', 'created'].includes(k)) throw new FwError('E_INPUT', `field "${k}" cannot be patched directly${k === 'state' ? '; use transition' : ''}`);
    if (v === null) delete next.fields[k];
    else next.fields[k] = v;
    changed.push(`field:${k}`);
  }
  for (const [s, text] of Object.entries(patch.sections || {})) {
    if (text === null) delete next.sections[s];
    else next.sections[s] = String(text).trim();
    changed.push(`section:${s}`);
  }
  for (const [s, text] of Object.entries(patch.append || {})) {
    next.sections[s] = [next.sections[s], String(text).trim()].filter(Boolean).join('\n\n');
    changed.push(`section:${s}`);
  }
  const L = patch.links || {};
  for (const [r, ids] of Object.entries(L.set || {})) {
    next.links[r] = [...new Set([].concat(ids))];
    changed.push(`link:${r}`);
  }
  for (const [r, ids] of Object.entries(L.add || {})) {
    next.links[r] = [...new Set([...(next.links[r] || []), ...[].concat(ids)])];
    changed.push(`link:${r}`);
  }
  for (const [r, ids] of Object.entries(L.remove || {})) {
    next.links[r] = (next.links[r] || []).filter((x) => ![].concat(ids).includes(x));
    if (!next.links[r].length) delete next.links[r];
    changed.push(`link:${r}`);
  }
  if (typeof patch.body === 'string') {
    next.sections = parseSections(patch.body);
    changed.push('body');
  }
  return { item: next, changed };
}

export class Transaction {
  constructor(store, { reason, merge = 'fail', actor, lockTimeoutMs = 10000 } = {}) {
    this.store = store;
    this.p = store.p;
    this.id = `tx-${Date.now().toString(36)}-${randomToken(3)}`;
    this.ts = Date.now();
    this.reason = reason;
    this.merge = merge;
    this.actor = actor || this.p.actor;
    this.lockTimeoutMs = lockTimeoutMs;
    this.ops = new Map(); // id -> { kind, base, next, expectedVersion, changed, merge }
    this.events = [];
    this.done = false;
  }

  read(id) {
    const op = this.ops.get(id);
    if (op) {
      if (op.kind === 'remove') throw new FwError('E_NOT_FOUND', `${id} is removed in this transaction`);
      return op.next;
    }
    return this.store.get(id, { snapshot: true });
  }

  create(spec) {
    const { store } = this;
    const way = store.way;
    const def = way.types[spec.type];
    if (!def) throw new FwError('E_UNKNOWN_TYPE', `unknown type "${spec.type}"`, { types: Object.keys(way.types) });
    if (!spec.title || !String(spec.title).trim()) throw new FwError('E_INPUT', 'title is required');
    const area = normalizeArea(spec.area || this.p.areaFor?.(spec) || this.p.cfg.project.defaultArea || '');
    const lc = lifecycleFor(way, spec.type);
    const now = nowIso();
    let id = spec.id;
    if (id) {
      if (!isId(id)) throw new FwError('E_BAD_ID', `"${id}" is not a valid ID`);
      if (store.locate(id) || this.ops.has(id)) throw new FwError('E_EXISTS', `${id} already exists`);
    } else {
      for (let i = 0; i < 20 && (!id || store.locate(id) || this.ops.has(id)); i++) id = newId(def.prefix, area, this.p.cfg.ids?.length || 5);
    }
    const fields = {};
    for (const [k, fd] of Object.entries(def.fields || {})) if (fd.default !== undefined) fields[k] = fd.default;
    Object.assign(fields, spec.fields || {});
    if (spec.owner) fields.owner = spec.owner;
    if (spec.component) fields.component = spec.component;
    if (spec.aliases) fields.aliases = spec.aliases;
    fields.created = now;
    fields.updated = now;
    if (!fields.author) fields.author = this.actor?.name || this.actor;
    const sections = {};
    for (const s of sectionDefs(way, spec.type)) {
      if (spec.sections?.[s.name] !== undefined) sections[s.name] = String(spec.sections[s.name]).trim();
      else if (s.required) sections[s.name] = `<!-- ${s.hint || 'TODO'} -->`;
    }
    for (const [k, v] of Object.entries(spec.sections || {})) if (!(k in sections)) sections[k] = String(v).trim();
    const item = { id, type: spec.type, title: String(spec.title).trim(), version: 1, state: spec.state || lc.initial, fields, links: normalizeLinks(spec.links), sections };
    this.ops.set(id, { kind: 'create', base: null, next: item, expectedVersion: 0, changed: ['created'] });
    return item;
  }

  update(id, patch, { expectedVersion, merge } = {}) {
    const existing = this.ops.get(id);
    const base = existing ? existing.next : this.store.get(id, { snapshot: true });
    if (existing && expectedVersion !== undefined && expectedVersion !== existing.expectedVersion) throw new FwError('E_CONFLICT', `${id}: expectedVersion ${expectedVersion} does not match the version this transaction already staged from (${existing.expectedVersion})`);
    const ev = existing ? existing.expectedVersion : expectedVersion ?? base.version;
    const { item, changed } = applyPatch(base, patch);
    item.fields.updated = nowIso();
    this.ops.set(id, { kind: existing?.kind || 'update', base: existing?.base ?? base, next: item, expectedVersion: ev, changed: [...new Set([...(existing?.changed || []), ...changed])], merge: merge || this.merge });
    return item;
  }

  setState(id, state, { expectedVersion, extraFields } = {}) {
    const existing = this.ops.get(id);
    const base = existing ? existing.next : this.store.get(id, { snapshot: true });
    const next = { ...base, fields: { ...base.fields, ...(extraFields || {}), updated: nowIso() }, state };
    if (base.sections?.__order) {
      next.sections = { ...base.sections };
      Object.defineProperty(next.sections, '__order', { value: base.sections.__order, enumerable: false });
    }
    this.ops.set(id, { kind: existing?.kind || 'update', base: existing?.base ?? base, next, expectedVersion: existing ? existing.expectedVersion : expectedVersion ?? base.version, changed: [...new Set([...(existing?.changed || []), 'state'])], merge: 'fail' });
    return next;
  }

  remove(id, { expectedVersion } = {}) {
    const base = this.store.get(id, { snapshot: true });
    this.ops.set(id, { kind: 'remove', base, next: null, expectedVersion: expectedVersion ?? base.version, changed: ['removed'] });
  }

  async apply(op, { merge } = {}) {
    switch (op.op) {
      case 'create':
        return this.create(op);
      case 'update':
        return this.update(op.id, op.patch || {}, { expectedVersion: op.baseVersion, merge });
      case 'link':
        return this.update(op.id, { links: { add: { [op.rel]: [].concat(op.to) } } }, { expectedVersion: op.baseVersion, merge: 'auto' });
      case 'unlink':
        return this.update(op.id, { links: { remove: { [op.rel]: [].concat(op.to) } } }, { expectedVersion: op.baseVersion, merge: 'auto' });
      case 'transition':
        return this.setState(op.id, op.to, { expectedVersion: op.baseVersion });
      case 'remove':
        return this.remove(op.id, { expectedVersion: op.baseVersion });
      default:
        throw new FwError('E_INPUT', `unknown operation "${op.op}"`);
    }
  }

  async commit() {
    if (this.done) throw new FwError('E_STATE', 'transaction already finished');
    const { store } = this;
    const paths = store.paths;
    if (!this.ops.size) {
      this.done = true;
      return { tx: this.id, items: [] };
    }
    const ids = [...this.ops.keys()].sort();
    const owner = { id: this.id, session: this.p.session, actor: this.actor?.name || String(this.actor), ts: this.ts, transient: true };
    const acquired = [];
    this.p.activeTx?.add(this.id);
    const dir = path.join(paths.tx, `${this.id}~${hostTag()}~${process.pid}`);
    this.dir = dir;
    try {
      for (const id of ids) {
        const lock = await store.locks.acquire(id, owner, { minutes: 2, purpose: `tx ${this.id}`, timeoutMs: this.lockTimeoutMs });
        if (lock.owner === this.id) acquired.push(id);
      }
      // Validate against what is on disk now (inside the critical section).
      const plan = [];
      for (const id of ids) {
        const op = this.ops.get(id);
        const target = op.kind === 'create' ? store.fileFor(id, op.next.type, op.next.fields) : store.locate(id) || store.fileFor(id);
        if (op.kind === 'create') {
          if (exists(target)) throw new FwError('E_EXISTS', `${id} was created by someone else meanwhile`, { item: id, retryable: true });
        } else {
          const cur = exists(target) ? store.get(id) : null;
          if (!cur) throw new FwError('E_NOT_FOUND', `${id} was removed meanwhile`, { item: id });
          if (cur.version !== op.expectedVersion) {
            if (op.kind === 'update' && op.merge === 'auto') {
              const base = store.snapshotAt(id, op.expectedVersion);
              const { item: merged, conflicts } = merge3(base, cur, op.next);
              if (conflicts.length) {
                throw new FwError('E_CONFLICT', `${id} changed from v${op.expectedVersion} to v${cur.version} and the changes overlap: ${conflicts.map((c) => `${c.kind} ${c.key}`).join(', ')}. Re-read it and re-apply your change.`, { item: id, expected: op.expectedVersion, current: cur.version, conflicts: conflicts.map((c) => ({ kind: c.kind, key: c.key })), retryable: true });
              }
              merged.version = cur.version;
              op.next = merged;
              op.mergedFrom = op.expectedVersion;
              op.expectedVersion = cur.version;
            } else {
              throw new FwError('E_CONFLICT', `${id} is at v${cur.version}, not v${op.expectedVersion}: someone changed it after you read it. Re-read and re-apply, or retry with merge: auto.`, { item: id, expected: op.expectedVersion, current: cur.version, by: store.ledger.read({ item: id, limit: 1 })[0]?.actor, retryable: true });
            }
          }
          if (op.kind === 'update' && contentHash(cur) === contentHash(op.next) && !op.mergedFrom) {
            op.noop = true;
          }
        }
        if (op.kind !== 'remove' && !op.noop) {
          op.next.version = (op.kind === 'create' ? 0 : op.expectedVersion) + 1;
          const { errors, warnings } = validateItem(op.next, store.way, { known: (i) => (this.ops.get(i)?.next ? { type: this.ops.get(i).next.type } : store.index.get(i)) });
          if (errors.length) throw new FwError('E_INVALID', `${id}: ${errors.join('; ')}`, { item: id, errors });
          if (this.p.policy?.get('data.blockSecretsInMemory')) {
            const text = serializeItem(op.next);
            if (redact(text, this.p.policy.get('data.redact') || []) !== text) throw new FwError('E_POLICY', `${id}: the content looks like it contains a secret (token, key or password); policy data.blockSecretsInMemory forbids storing it in memory`, { item: id });
          }
          op.warnings = warnings;
        }
        if (!op.noop) plan.push({ id, kind: op.kind, target, file: `${id.replace(/[^A-Za-z0-9._-]/g, '_')}.md`, baseVersion: op.kind === 'create' ? 0 : op.expectedVersion, newVersion: op.kind === 'remove' ? null : op.next.version });
      }
      if (!plan.length) {
        this.done = true;
        return { tx: this.id, items: ids.map((i) => this.ops.get(i).next), noop: true };
      }
      // Stage, journal, commit point, apply.
      ensureDir(path.join(dir, 'staged'));
      const journal = { id: this.id, state: 'prepared', started: nowIso(), pid: process.pid, host: hostName(), session: this.p.session, ops: plan };
      writeJsonAtomic(path.join(dir, 'journal.json'), journal);
      const texts = {};
      for (const pl of plan) {
        if (pl.kind === 'remove') continue;
        const op = this.ops.get(pl.id);
        texts[pl.id] = serializeItem(op.next, sectionDefs(store.way, op.next.type).map((s) => s.name));
        atomicWrite(path.join(dir, 'staged', pl.file), texts[pl.id]);
      }
      if (this.p.testHooks?.beforeCommitPoint) await this.p.testHooks.beforeCommitPoint(this);
      journal.state = 'committing';
      writeJsonAtomic(path.join(dir, 'journal.json'), journal); // commit point
      for (const pl of plan) {
        if (this.p.testHooks?.duringApply) await this.p.testHooks.duringApply(this, pl);
        if (pl.kind === 'remove') fs.rmSync(pl.target, { force: true });
        else renameWithRetry(path.join(dir, 'staged', pl.file), pl.target);
      }
      journal.state = 'committed';
      writeJsonAtomic(path.join(dir, 'journal.json'), journal);
      // Record.
      for (const pl of plan) {
        const op = this.ops.get(pl.id);
        if (op.next) store.snapshot(op.next, texts[pl.id]);
        this.events.push(
          store.ledger.append({
            type: pl.kind === 'create' ? 'item.created' : pl.kind === 'remove' ? 'item.deleted' : op.changed.length === 1 && op.changed[0] === 'state' ? 'item.transitioned' : 'item.updated',
            item: pl.id,
            version: pl.newVersion,
            tx: this.id,
            actor: this.actor,
            data: { from: pl.baseVersion, changed: op.changed, reason: this.reason, title: op.next?.title, state: op.next?.state, fromState: op.base?.state, hash: op.next ? safeHash(texts[pl.id], op.next) : undefined, merged: op.mergedFrom ? { from: op.mergedFrom } : undefined, path: rel(this.p.root, pl.target) },
          }),
        );
      }
      if (plan.length > 1) store.ledger.append({ type: 'tx.committed', tx: this.id, data: { items: plan.map((p) => p.id), reason: this.reason } });
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      store.index.refresh();
      this.done = true;
      return {
        tx: this.id,
        items: ids.map((i) => this.ops.get(i)).map((op) => (op.next ? { id: op.next.id, type: op.next.type, title: op.next.title, state: op.next.state, version: op.next.version, path: rel(this.p.root, store.locate(op.next.id) || store.fileFor(op.next.id, op.next.type, op.next.fields)), warnings: op.warnings?.length ? op.warnings : undefined, merged: op.mergedFrom ? true : undefined } : { id: op.base.id, removed: true })),
      };
    } catch (e) {
      // Before the commit point nothing is visible: discard staging.
      const jf = path.join(dir, 'journal.json');
      let state = null;
      try {
        state = readJson(jf).state;
      } catch {
        /* none */
      }
      if (state !== 'committing') fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      else {
        // Past the commit point: the change must complete. Roll forward now.
        this.p.activeTx?.delete(this.id);
        try {
          store.recover({ txId: path.basename(dir) });
        } catch {
          /* left for the next recovery */
        }
        e.details = { ...(e.details || {}), committed: 'recovered-or-pending', tx: this.id };
      }
      throw e;
    } finally {
      for (const id of acquired) {
        try {
          store.locks.release(id, this.id);
        } catch {
          /* already gone */
        }
      }
      this.p.activeTx?.delete(this.id);
    }
  }

  abort() {
    if (this.done) return;
    this.done = true;
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
