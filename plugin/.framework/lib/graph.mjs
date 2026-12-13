// Local hybrid GraphRAG over the compiled memory graph.
//
// The graph index lives in .fw-cache/index.sqlite (node:sqlite, built into
// Node 22.13+). It is rebuilt from git files by content hash, never committed,
// and identical on every machine for the same commit. When node:sqlite is not
// available the engine falls back to .fw-cache/index.json with the same API.
//
// Tables
//   files    path, mtime, size, hash, rec (the parsed record as JSON)
//   nodes    id, type, title, state, component, priority, owner, path, hash, digest
//   edges    src, rel, dst                     typed links from front-matter
//   fts      FTS5 over id, title, aliases, body
//   vectors  id, hash, dim, vec               embeddings, cached by content hash
//   codelinks repo, file, line, tag, id       found by fw trace in every code repo
//   meta     key, value
//
// Retrieval order (see context.mjs): exact ID or alias, then full-text and
// vector search fused by reciprocal rank, then graph expansion by personalised
// PageRank over typed edges, capped to a token budget.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ensureDir, FwError } from './util.mjs';
import { ENGINE_DIR } from './config.mjs';

const require = createRequire(import.meta.url);
let sqlite = undefined;

export function loadSqlite() {
  if (sqlite !== undefined) return sqlite;
  if (process.env.FW_INDEX === 'json') return (sqlite = null);
  const orig = process.emitWarning;
  try {
    process.emitWarning = function (w, ...rest) {
      if (String(w?.message || w).includes('SQLite')) return;
      return orig.call(process, w, ...rest);
    };
    sqlite = require('node:sqlite');
  } catch {
    sqlite = null;
  } finally {
    process.emitWarning = orig;
  }
  return sqlite;
}

const SCHEMA_VERSION = '4';

export class SqliteGraph {
  constructor(file) {
    const s = loadSqlite();
    if (!s) throw new FwError('E_NO_SQLITE', 'node:sqlite is not available in this Node version');
    ensureDir(path.dirname(file));
    this.file = file;
    this.db = new s.DatabaseSync(file);
    // The busy timeout first: switching to WAL takes a lock, and several
    // processes may open a new index at the same moment.
    this.db.exec('PRAGMA busy_timeout=5000;');
    this.db.exec('PRAGMA journal_mode=WAL;');
    this.db.exec('PRAGMA synchronous=NORMAL;');
    const v = this.tryGet("SELECT value FROM meta WHERE key='schema'");
    if (!v || v.value !== SCHEMA_VERSION) this.reset();
  }

  tryGet(sql, ...args) {
    try {
      return this.db.prepare(sql).get(...args);
    } catch {
      return undefined;
    }
  }

  // Creates the tables (force: also when they are current). Runs in one write
  // transaction and checks again inside it, so two processes creating a new
  // index never drop each other's tables.
  reset(force = false) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const v = this.tryGet("SELECT value FROM meta WHERE key='schema'");
      if (!force && v && v.value === SCHEMA_VERSION) {
        this.db.exec('COMMIT');
        return;
      }
      this.createTables();
      this.db.exec('COMMIT');
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* nothing to roll back */
      }
      throw e;
    }
  }

  createTables() {
    this.db.exec(`
      DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS nodes; DROP TABLE IF EXISTS edges;
      DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS vectors; DROP TABLE IF EXISTS codelinks; DROP TABLE IF EXISTS meta;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE files (path TEXT PRIMARY KEY, mtime REAL, size INTEGER, id TEXT, rec TEXT);
      CREATE TABLE nodes (id TEXT PRIMARY KEY, type TEXT, title TEXT, state TEXT, component TEXT, priority TEXT, owner TEXT, path TEXT, hash TEXT, digest TEXT);
      CREATE TABLE edges (src TEXT, rel TEXT, dst TEXT);
      CREATE INDEX edges_src ON edges(src); CREATE INDEX edges_dst ON edges(dst);
      CREATE VIRTUAL TABLE fts USING fts5(id UNINDEXED, title, aliases, body, tokenize='porter unicode61');
      CREATE TABLE vectors (id TEXT PRIMARY KEY, hash TEXT, model TEXT, dim INTEGER, vec BLOB);
      CREATE TABLE codelinks (repo TEXT, file TEXT, line INTEGER, tag TEXT, id TEXT);
      CREATE INDEX codelinks_id ON codelinks(id);
    `);
    this.db.prepare("INSERT INTO meta(key,value) VALUES('schema',?)").run(SCHEMA_VERSION);
  }

  loadFiles() {
    const out = {};
    for (const row of this.db.prepare('SELECT path, mtime, size, rec FROM files').all()) {
      try {
        out[row.path] = { mtimeMs: row.mtime, size: row.size, r: JSON.parse(row.rec) };
      } catch {
        /* re-parsed on refresh */
      }
    }
    return out;
  }

  // Write the changed records and remove the deleted ones in one transaction.
  sync(next, prev) {
    const del = Object.keys(prev).filter((k) => !next[k]);
    const upd = Object.entries(next).filter(([k, v]) => !prev[k] || prev[k].mtimeMs !== v.mtimeMs || prev[k].size !== v.size || prev[k].r?.hash !== v.r?.hash);
    if (!del.length && !upd.length) return { changed: 0 };
    const db = this.db;
    db.exec('BEGIN IMMEDIATE'); // take the write lock now, so the busy timeout applies
    try {
      const dFile = db.prepare('DELETE FROM files WHERE path=?');
      const dNode = db.prepare('DELETE FROM nodes WHERE id=?');
      const dEdge = db.prepare('DELETE FROM edges WHERE src=?');
      const dFts = db.prepare('DELETE FROM fts WHERE id=?');
      const iFile = db.prepare('INSERT OR REPLACE INTO files(path,mtime,size,id,rec) VALUES(?,?,?,?,?)');
      const iNode = db.prepare('INSERT OR REPLACE INTO nodes(id,type,title,state,component,priority,owner,path,hash,digest) VALUES(?,?,?,?,?,?,?,?,?,?)');
      const iEdge = db.prepare('INSERT INTO edges(src,rel,dst) VALUES(?,?,?)');
      const iFts = db.prepare('INSERT INTO fts(id,title,aliases,body) VALUES(?,?,?,?)');
      for (const k of del) {
        const id = prev[k]?.r?.id;
        dFile.run(k);
        if (id) {
          dNode.run(id);
          dEdge.run(id);
          dFts.run(id);
        }
      }
      for (const [k, v] of upd) {
        const r = v.r;
        const oldId = prev[k]?.r?.id;
        if (oldId) {
          dNode.run(oldId);
          dEdge.run(oldId);
          dFts.run(oldId);
        }
        iFile.run(k, v.mtimeMs, v.size, r.id ? String(r.id) : null, JSON.stringify(r));
        if (!r.id) continue;
        const sv = (v) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
        iNode.run(r.id, sv(r.type), sv(r.title), sv(r.state), sv(r.component), sv(r.priority), sv(r.owner), r.path, sv(r.hash), sv(r.summary));
        for (const [rel, targets] of Object.entries(r.links || {})) for (const t of targets) iEdge.run(r.id, rel, String(t));
        iFts.run(r.id, String(r.title || ''), Array.isArray(r.aliases) ? r.aliases.join(' ') : r.aliases && typeof r.aliases === 'object' ? Object.values(r.aliases).flat().join(' ') : String(r.aliases || ''), String(r.text || ''));
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { changed: del.length + upd.length };
  }

  // FTS5 bm25: lower is better, so negate for a score.
  search(q, limit = 20) {
    const terms = String(q)
      .replace(/[^\p{L}\p{N}_\- ]+/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1)
      .map((t) => `"${t.replace(/"/g, '')}"`);
    if (!terms.length) return [];
    const match = terms.join(' OR ');
    try {
      return this.db
        .prepare(`SELECT id, -bm25(fts, 0, 4.0, 2.0, 1.0) AS score FROM fts WHERE fts MATCH ? ORDER BY bm25(fts, 0, 4.0, 2.0, 1.0) LIMIT ?`)
        .all(match, limit)
        .map((r) => ({ id: r.id, score: r.score }));
    } catch {
      return [];
    }
  }

  vectorsFor(ids) {
    const q = this.db.prepare('SELECT id, hash, model, dim, vec FROM vectors WHERE id=?');
    return ids.map((id) => q.get(id)).filter(Boolean);
  }

  allVectors(model) {
    return this.db
      .prepare('SELECT id, hash, dim, vec FROM vectors WHERE model=?')
      .all(model)
      .map((r) => ({ id: r.id, hash: r.hash, vec: new Float32Array(r.vec.buffer, r.vec.byteOffset, r.dim) }));
  }

  putVector(id, hash, model, vec) {
    const f = Float32Array.from(vec);
    this.db.prepare('INSERT OR REPLACE INTO vectors(id,hash,model,dim,vec) VALUES(?,?,?,?,?)').run(id, hash, model, f.length, new Uint8Array(f.buffer));
  }

  dropVectorsNotIn(ids) {
    const keep = new Set(ids);
    const d = this.db.prepare('DELETE FROM vectors WHERE id=?');
    for (const r of this.db.prepare('SELECT id FROM vectors').all()) if (!keep.has(r.id)) d.run(r.id);
  }

  setCodeLinks(rows) {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE'); // take the write lock now, so the busy timeout applies
    try {
      db.exec('DELETE FROM codelinks');
      const i = db.prepare('INSERT INTO codelinks(repo,file,line,tag,id) VALUES(?,?,?,?,?)');
      for (const r of rows) i.run(r.repo || '', r.file, r.line || 0, r.tag || '', r.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  codeLinks(id) {
    return this.db.prepare('SELECT repo, file, line, tag FROM codelinks WHERE id=? OR id LIKE ? ORDER BY repo, file, line').all(id, `${id}.%`);
  }

  counts() {
    const n = (t) => this.tryGet(`SELECT count(*) AS c FROM ${t}`)?.c || 0;
    return { nodes: n('nodes'), edges: n('edges'), vectors: n('vectors'), codelinks: n('codelinks') };
  }

  close() {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }
}

// Reciprocal-rank fusion of several ranked lists of { id }.
export function fuse(lists, k = 60) {
  const score = new Map();
  for (const list of lists) list.forEach((r, i) => score.set(r.id, (score.get(r.id) || 0) + 1 / (k + i + 1)));
  return [...score.entries()].map(([id, s]) => ({ id, score: s })).sort((a, b) => b.score - a.score);
}

// Personalised PageRank from seed nodes over typed edges (both directions).
// Edge weights favour the delivery chain: requirement → design → test → code → evidence.
export const EDGE_WEIGHTS = { satisfies: 1.2, verifies: 1.2, 'decided-by': 1.0, refines: 1.0, implements: 1.1, 'part-of': 0.8, 'depends-on': 0.7, constrains: 0.9, 'derives-from': 0.9, 'relates-to': 0.4, documents: 0.6, 'learned-from': 0.5 };

export function personalisedPageRank(index, seeds, { alpha = 0.15, iterations = 25, limit = 12, exclude = [] } = {}) {
  const adj = new Map();
  const add = (a, b, w) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push([b, w]);
  };
  for (const r of index.all()) {
    for (const [rel, targets] of Object.entries(r.links || {})) {
      const w = EDGE_WEIGHTS[rel] ?? 0.6;
      for (const t of targets) {
        const dst = String(t).replace(/\.[A-Za-z]+\d+$/, '');
        if (!index.records.has(dst)) continue;
        add(r.id, dst, w);
        add(dst, r.id, w);
      }
    }
  }
  const seedSet = seeds.filter((s) => index.records.has(s));
  if (!seedSet.length) return [];
  const restart = new Map(seedSet.map((s) => [s, 1 / seedSet.length]));
  let rank = new Map(restart);
  for (let it = 0; it < iterations; it++) {
    const next = new Map();
    for (const [node, val] of rank) {
      const out = adj.get(node);
      if (!out || !out.length) {
        for (const [s, rv] of restart) next.set(s, (next.get(s) || 0) + (1 - alpha) * val * rv);
        continue;
      }
      const total = out.reduce((a, [, w]) => a + w, 0);
      for (const [nb, w] of out) next.set(nb, (next.get(nb) || 0) + ((1 - alpha) * val * w) / total);
    }
    for (const [s, rv] of restart) next.set(s, (next.get(s) || 0) + alpha * rv);
    rank = next;
  }
  const skip = new Set([...exclude]);
  return [...rank.entries()]
    .filter(([id]) => !skip.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => ({ id, score }));
}

// Embeddings are pluggable: off, an external command, or an OpenAI-compatible
// HTTP endpoint. Calls are made synchronously through a child process so hooks
// and context packs stay synchronous. Keys come from .env (EMBEDDINGS_TOKEN).
export function embedSync(cfg, texts, { root } = {}) {
  const e = cfg || {};
  if (!e.provider || e.provider === 'off' || !texts.length) return null;
  const helper = path.join(ENGINE_DIR, 'embed-helper.mjs');
  const r = spawnSync(process.execPath, [helper], {
    input: JSON.stringify({ cfg: e, texts, root }),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: (e.timeoutSeconds || 60) * 1000,
  });
  if (r.status !== 0) throw new FwError('E_EMBED', `embedding provider "${e.provider}" failed: ${(r.stderr || r.stdout || '').trim().slice(0, 400)}`);
  const out = JSON.parse(r.stdout);
  return out.vectors;
}

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
