// Read model over memory files (L4 graph index): lookups, filters, inverse
// links, hybrid search and graph expansion.
//
// Git files are the master copy. The index is a disposable cache in
// .fw-cache/index.sqlite (see graph.mjs) keyed by path + mtime + size, so any
// process (CLI, hooks, dashboard, MCP) refreshes it incrementally after a pull
// or a direct edit. Without node:sqlite it falls back to .fw-cache/index.json
// and an in-process BM25, with the same API.
import fs from 'node:fs';
import path from 'node:path';
import { parseItem, summarize, contentHash } from './item.mjs';
import { listFiles, readJson, writeJsonAtomic, rel, toPosix } from './util.mjs';

// Folders under memory/ that hold fw's own records, not memory items: the ledger,
// run records, baselines and sign-off packs, staged proposals and preferences
// (preferences have their own store, lib/preferences.mjs).
const NON_ITEM_DIRS = ['ledger', 'runs', 'baselines', 'proposals', 'consolidation', 'aliases'];
export function isNonItem(file) {
  const parts = file.split(/[\\/]/);
  if (NON_ITEM_DIRS.some((d) => parts.includes(d))) return true;
  const k = parts.lastIndexOf('knowledge');
  return k >= 0 && parts[k + 1] === 'preferences';
}
import { SqliteGraph, loadSqlite, fuse, personalisedPageRank, embedSync, cosine } from './graph.mjs';

const CACHE_VERSION = 3;
const TEXT_LIMIT = 6000;

export class Index {
  constructor({ root, memoryDir, cacheFile, dbFile = null, node = null, project = null }) {
    this.root = root;
    this.memoryDir = memoryDir;
    this.cacheFile = cacheFile;
    this.dbFile = dbFile;
    this.project = project;
    this.graph = null;
    if (dbFile && loadSqlite()) {
      try {
        this.graph = new SqliteGraph(dbFile);
      } catch {
        this.graph = null;
      }
    }
    this.node = node; // federation key when this index is a child project
    this.records = new Map();
    this.byPath = new Map();
    this.problems = [];
    this.loaded = false;
    this.stamp = 0;
  }

  refresh({ force = false } = {}) {
    let cache = {};
    if (this.graph) {
      if (force) this.graph.reset(true);
      cache = this.graph.loadFiles();
    } else if (!force && this.cacheFile) {
      try {
        const c = readJson(this.cacheFile);
        if (c.v === CACHE_VERSION) cache = c.files || {};
      } catch {
        /* no cache yet */
      }
    }
    const files = listFiles(this.memoryDir, { filter: (p) => p.endsWith('.md') && !path.basename(p).startsWith('_') && path.basename(p) !== 'README.md' && !isNonItem(p) });
    const next = {};
    let changed = false;
    const records = new Map();
    const byPath = new Map();
    const problems = [];
    for (const f of files) {
      const key = rel(this.root, f);
      let st;
      try {
        st = fs.statSync(f);
      } catch {
        continue;
      }
      let rec = cache[key];
      if (!rec || rec.mtimeMs !== st.mtimeMs || rec.size !== st.size) {
        changed = true;
        try {
          const item = parseItem(fs.readFileSync(f, 'utf8'), key);
          rec = { mtimeMs: st.mtimeMs, size: st.size, r: toRecord(item, key) };
        } catch (e) {
          problems.push({ path: key, problem: e.message });
          continue;
        }
      }
      next[key] = rec;
      const r = rec.r;
      if (!r.id) {
        problems.push({ path: key, problem: 'item has no id' });
        continue;
      }
      if (records.has(r.id)) problems.push({ path: key, problem: `duplicate id ${r.id} (also in ${records.get(r.id).path})`, id: r.id });
      records.set(r.id, r);
      byPath.set(key, r);
    }
    if (Object.keys(cache).length !== Object.keys(next).length) changed = true;
    if (this.graph) {
      try {
        this.graph.sync(next, cache);
      } catch {
        /* the index is a cache; a failed write is rebuilt next time */
      }
    } else if (changed && this.cacheFile) {
      try {
        writeJsonAtomic(this.cacheFile, { v: CACHE_VERSION, files: next });
      } catch {
        /* cache is optional */
      }
    }
    this.records = records;
    this.byPath = byPath;
    this.problems = problems;
    this.loaded = true;
    this.stamp = Date.now();
    this.buildDerived();
    return this;
  }

  ensure() {
    if (!this.loaded) this.refresh();
    return this;
  }

  buildDerived() {
    this.inbound = new Map();
    this.aliases = new Map();
    for (const r of this.records.values()) {
      for (const a of aliasList(r.aliases)) this.aliases.set(String(a), r.id);
      for (const [relName, targets] of Object.entries(r.links || {})) {
        for (const t of targets) {
          const base = t.replace(/\.[A-Za-z]+\d+$/, '');
          if (!this.inbound.has(base)) this.inbound.set(base, []);
          this.inbound.get(base).push({ from: r.id, rel: relName, to: t });
        }
      }
    }
    this.searchStats = null;
  }

  get(id) {
    this.ensure();
    const base = String(id).replace(/\.[A-Za-z]+\d+$/, '');
    return this.records.get(base) || this.records.get(this.aliases.get(base));
  }

  resolve(idOrAlias) {
    const r = this.get(idOrAlias);
    return r ? r.id : null;
  }

  all() {
    this.ensure();
    return [...this.records.values()];
  }

  query({ type, state, owner, component, text, linkedTo, rel: relName, missing, where, limit, sort } = {}) {
    let rows = this.all();
    const asList = (v) => (v == null ? null : Array.isArray(v) ? v : String(v).split(','));
    const types = asList(type);
    const states = asList(state);
    if (types) rows = rows.filter((r) => types.includes(r.type));
    if (states) rows = rows.filter((r) => states.includes(r.state));
    if (owner) rows = rows.filter((r) => r.owner === owner);
    if (component) rows = rows.filter((r) => r.component === component || (r.components || []).includes(component));
    if (linkedTo) {
      const ids = new Set([...(this.inbound.get(linkedTo) || []).filter((l) => !relName || l.rel === relName).map((l) => l.from), ...Object.entries(this.get(linkedTo)?.links || {}).filter(([k]) => !relName || k === relName).flatMap(([, v]) => v)]);
      rows = rows.filter((r) => ids.has(r.id));
    }
    if (missing) rows = rows.filter((r) => !(r.links?.[missing]?.length) && !(this.inbound.get(r.id) || []).some((l) => l.rel === missing));
    if (where) rows = rows.filter((r) => Object.entries(where).every(([k, v]) => (r.fields?.[k] ?? r[k]) == v));
    if (text) {
      const scored = this.search(text, { limit: 1000 });
      const score = new Map(scored.map((s) => [s.id, s.score]));
      rows = rows.filter((r) => score.has(r.id)).sort((a, b) => score.get(b.id) - score.get(a.id));
    } else if (sort === 'updated') rows.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    else rows.sort((a, b) => a.id.localeCompare(b.id));
    return limit ? rows.slice(0, limit) : rows;
  }

  links(id) {
    const r = this.get(id);
    const out = [];
    if (r) for (const [relName, targets] of Object.entries(r.links || {})) for (const t of targets) out.push({ from: r.id, rel: relName, to: t, dir: 'out' });
    for (const l of this.inbound.get(r?.id || id) || []) out.push({ ...l, dir: 'in' });
    return out;
  }

  // Hybrid search: exact ID/alias first, then full-text (SQLite FTS5, or the
  // in-process BM25) and vectors when an embeddings provider is on, fused by
  // reciprocal rank.
  search(q, { limit = 20, types, vectors = true } = {}) {
    this.ensure();
    const exact = this.get(String(q).trim());
    const lists = [];
    const text = this.graph ? this.graph.search(q, Math.max(limit * 3, 30)) : this.bm25(q, { limit: Math.max(limit * 3, 30) });
    lists.push(text);
    const emb = this.project?.cfg?.embeddings;
    if (vectors && this.graph && emb && emb.provider && emb.provider !== 'off') {
      try {
        const model = emb.model || emb.provider;
        const [qv] = embedSync(emb, [String(q)], { root: this.root }) || [];
        if (qv) lists.push(this.graph.allVectors(model).map((v) => ({ id: v.id, score: cosine(qv, v.vec) })).sort((a, b) => b.score - a.score).slice(0, Math.max(limit * 3, 30)));
      } catch {
        /* vector search is an extra; full-text still answers */
      }
    }
    let fused = lists.length > 1 ? fuse(lists) : text;
    if (exact) fused = [{ id: exact.id, score: 1e6 }, ...fused.filter((r) => r.id !== exact.id)];
    const out = [];
    for (const f of fused) {
      const r = this.records.get(f.id);
      if (!r || (types && !types.includes(r.type))) continue;
      out.push({ id: r.id, score: f.score, title: r.title, type: r.type, state: r.state });
      if (out.length >= limit) break;
    }
    return out;
  }

  // Graph expansion from entry nodes (personalised PageRank over typed edges).
  expand(seeds, opts = {}) {
    this.ensure();
    return personalisedPageRank(this, seeds, opts).map((x) => ({ ...x, title: this.records.get(x.id)?.title, type: this.records.get(x.id)?.type }));
  }

  // Embed every item whose content hash changed. Returns counts.
  embedAll() {
    this.ensure();
    const emb = this.project?.cfg?.embeddings;
    if (!this.graph) return { skipped: 'no sqlite' };
    if (!emb || !emb.provider || emb.provider === 'off') return { skipped: 'embeddings off' };
    const model = emb.model || emb.provider;
    const have = new Map(this.graph.allVectors(model).map((v) => [v.id, v.hash]));
    const todo = this.all().filter((r) => have.get(r.id) !== r.hash);
    const batch = emb.batch || 32;
    for (let i = 0; i < todo.length; i += batch) {
      const part = todo.slice(i, i + batch);
      const vecs = embedSync(emb, part.map((r) => `${r.title}\n${r.summary || ''}\n${r.text || ''}`.slice(0, 8000)), { root: this.root }) || [];
      part.forEach((r, j) => vecs[j] && this.graph.putVector(r.id, r.hash, model, vecs[j]));
    }
    this.graph.dropVectorsNotIn(this.all().map((r) => r.id));
    return { embedded: todo.length, total: this.records.size };
  }

  // In-process BM25 over tokenized title (weighted) and body (fallback).
  bm25(q, { limit = 20, types } = {}) {
    this.ensure();
    const terms = tokenize(q);
    if (!terms.length) return [];
    if (!this.searchStats) {
      const df = new Map();
      this.tokens = new Map();
      let total = 0;
      for (const r of this.records.values()) {
        const toks = tokenize(`${r.id} ${r.title} ${r.title} ${aliasList(r.aliases).join(' ')} ${r.text}`);
        this.tokens.set(r.id, toks);
        total += toks.length;
        for (const t of new Set(toks)) df.set(t, (df.get(t) || 0) + 1);
      }
      this.searchStats = { df, avg: total / Math.max(1, this.records.size), n: this.records.size };
    }
    const { df, avg, n } = this.searchStats;
    const k1 = 1.2;
    const b = 0.75;
    const res = [];
    for (const r of this.records.values()) {
      if (types && !types.includes(r.type)) continue;
      const toks = this.tokens.get(r.id) || [];
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      let score = 0;
      for (const t of terms) {
        const f = tf.get(t);
        if (!f) continue;
        const idf = Math.log(1 + (n - df.get(t) + 0.5) / (df.get(t) + 0.5));
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks.length) / avg)));
      }
      if (r.id.toLowerCase() === q.toLowerCase().trim()) score += 100;
      if (score > 0) res.push({ id: r.id, score, title: r.title, type: r.type, state: r.state });
    }
    return res.sort((a, b2) => b2.score - a.score).slice(0, limit);
  }

  stats() {
    const byType = {};
    const byState = {};
    for (const r of this.all()) {
      byType[r.type] = (byType[r.type] || 0) + 1;
      byState[`${r.type}:${r.state}`] = (byState[`${r.type}:${r.state}`] || 0) + 1;
    }
    return { items: this.records.size, byType, byState, problems: this.problems.length, engine: this.graph ? 'sqlite' : 'json', ...(this.graph ? this.graph.counts() : {}) };
  }
}

export function aliasList(a) {
  if (!a) return [];
  if (Array.isArray(a)) return a.flat().filter(Boolean).map(String);
  if (typeof a === 'object') return Object.values(a).flat().filter(Boolean).map(String);
  return [String(a)];
}

const STOP = new Set('a an and are as at be by for from has have in is it of on or that the this to was were will with shall should must can may not no yes'.split(' '));

export function tokenize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}_-]+/u)
    .flatMap((t) => (t.includes('-') && !/^[a-z]+-[a-z0-9]+-[0-9a-z]{4,8}$/.test(t) ? [t, ...t.split('-')] : [t]))
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(stem);
}

function stem(t) {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && t.endsWith('es') && !t.endsWith('ses')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ed')) return t.slice(0, -2);
  return t;
}

export function toRecord(item, relPath) {
  const f = item.fields;
  const text = Object.entries(item.sections || {})
    .map(([k, v]) => `${k} ${v}`)
    .join('\n')
    .slice(0, TEXT_LIMIT);
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    state: item.state,
    version: item.version,
    hash: contentHash(item),
    path: toPosix(relPath),
    owner: f.owner,
    team: f.team,
    component: f.component,
    components: f.components,
    priority: f.priority,
    iteration: f.iteration,
    estimate: f.estimate,
    assignee: f.assignee,
    aliases: f.aliases,
    tags: f.tags,
    created: f.created,
    updated: f.updated,
    overrides: f.overrides,
    approvals: f.approvals,
    fields: Object.fromEntries(Object.entries(f).filter(([k]) => !['id', 'type', 'title', 'state', 'version', 'links', 'overrides', 'approvals'].includes(k))),
    links: item.links,
    sections: Object.keys(item.sections || {}).filter(Boolean),
    summary: summarize(item),
    text,
  };
}
