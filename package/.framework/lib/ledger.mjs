// Append-only ledger: the factual record of everything that happens to memory.
//
// L2 ledger. Events are JSON lines in memory/ledger/<ITEM>/<session>.jsonl:
// one file per item per session (project-wide events go to _project/, imported
// history to _imported/). Each session appends only to its own files, so two
// people never edit the same file and git merges never conflict. Readers merge
// all files by time. Status is derived from this record, never stored alone.
import fs from 'node:fs';
import path from 'node:path';
import { appendLine, ensureDir, nowIso, redactDeep, listFiles, readText } from './util.mjs';

let seq = 0;

export class Ledger {
  constructor(dir, { session, actor, redactPatterns = [] } = {}) {
    this.dir = dir;
    this.session = sanitize(session || 'unknown');
    this.actor = actor || { kind: 'human', name: 'unknown' };
    this.redactPatterns = redactPatterns;
    this.listeners = new Set();
  }

  fileFor(item) {
    const base = item ? String(item).replace(/\.[A-Za-z]+\d+$/, '').replace(/^[A-Za-z0-9_-]+:/, '') : '_project';
    return path.join(this.dir, sanitize(base), `${this.session}.jsonl`);
  }

  append(event) {
    const e = redactDeep(
      {
        ts: nowIso(),
        seq: ++seq,
        session: this.session,
        actor: event.actor || this.actor,
        type: event.type,
        item: event.item,
        version: event.version,
        tx: event.tx,
        data: event.data,
      },
      this.redactPatterns,
    );
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    appendLine(this.fileFor(e.item), JSON.stringify(e));
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* listener errors never break writes */
      }
    }
    return e;
  }

  onAppend(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  read({ item, type, since, limit, session } = {}) {
    ensureDir(this.dir);
    const files = listFiles(this.dir, { filter: (p) => p.endsWith('.jsonl') });
    let events = [];
    for (const f of files) {
      for (const line of readText(f, '').split('\n')) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          /* a torn last line from a crash is skipped */
        }
      }
    }
    if (item) events = events.filter((e) => e.item === item || e.data?.items?.includes?.(item));
    if (type) events = events.filter((e) => (Array.isArray(type) ? type.includes(e.type) : e.type === type || e.type?.startsWith(type + '.')));
    if (session) events = events.filter((e) => e.session === session);
    if (since) events = events.filter((e) => e.ts > since);
    events.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : (a.seq || 0) - (b.seq || 0)));
    if (limit) events = events.slice(-limit);
    return events;
  }

  // Fast path: only this item's folder.
  readItem(item) {
    const base = String(item).replace(/\.[A-Za-z]+\d+$/, '').replace(/^[A-Za-z0-9_-]+:/, '');
    const dir = path.join(this.dir, sanitize(base));
    const events = [];
    for (const f of listFiles(dir, { filter: (p) => p.endsWith('.jsonl') })) {
      for (const line of readText(f, '').split('\n')) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          /* torn line */
        }
      }
    }
    events.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : (a.seq || 0) - (b.seq || 0)));
    return events;
  }

  // Size of every ledger file, used by watchers to stream only new lines.
  offsets() {
    const out = {};
    for (const f of listFiles(this.dir, { filter: (p) => p.endsWith('.jsonl') })) out[f] = fs.statSync(f).size;
    return out;
  }
}

function sanitize(s) {
  return String(s).replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 120);
}
