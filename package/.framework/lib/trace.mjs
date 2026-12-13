// Code and test traceability: finds item IDs mentioned in source files
// (comments, test names, annotations such as `@req REQ-CART-K7Q2.AC3`) and in
// commit messages, across the hub and every code repo of the workspace.
// Code links are found, never written: a code repo commit never writes into the hub.
// Results are cached per file (mtime + size) in .fw-cache/trace.json.
import fs from 'node:fs';
import path from 'node:path';
import { findIds } from './ids.mjs';
import { spawnSync } from 'node:child_process';
import { listFiles, readJson, writeJsonAtomic, matchAny, toPosix, exists } from './util.mjs';

const HUB_IGNORE = ['memory/**', 'project/**', '.github/**', '.claude/**', '.opencode/**', '.codex/**', '.agents/**', '.githooks/**', 'AGENTS.md', 'CLAUDE.md'];
const DEFAULT_IGNORE = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/.fw-cache/**', '**/.framework/**', '**/coverage/**', '**/vendor/**', '**/.next/**', '**/target/**', '**/*.min.*', '**/*.map', '**/*.lock'];
const TEXT_EXT = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|scala|cs|fs|swift|m|mm|c|cc|cpp|h|hpp|php|vue|svelte|astro|html?|css|scss|less|sql|sh|ps1|ya?ml|json|toml|feature|robot|md|txt|xml|gradle|tf|dart|ex|exs|erl|clj|lua|r|jl)$/i;

export class Trace {
  constructor(project) {
    this.p = project;
    this.cacheFile = path.join(project.paths.cache, 'trace.json');
    this.data = null;
  }

  roots() {
    const out = [{ name: 'main', dir: this.p.spoke?.path || this.p.root }];
    for (const r of this.p.cfg.repos || []) {
      const folder = r.folder || r.path;
      if (folder) out.push({ name: r.name || r.component || path.basename(folder), dir: path.resolve(this.p.root, folder), component: r.component });
    }
    const seen = new Set();
    return out.filter((r) => exists(r.dir) && !seen.has(r.dir) && seen.add(r.dir));
  }

  globs() {
    const t = this.p.cfg.trace || {};
    const top = this.p.way.topology.trace || {};
    return { code: t.code?.length ? t.code : top.code || ['**/*'], tests: t.tests?.length ? t.tests : top.tests || ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**'], ignore: [...DEFAULT_IGNORE, ...(t.ignore || [])] };
  }

  scan({ force = false } = {}) {
    let cache = {};
    if (!force) {
      try {
        cache = readJson(this.cacheFile).files || {};
      } catch {
        cache = {};
      }
    }
    const prefixes = Object.values(this.p.way.types).map((t) => t.prefix);
    const { code, tests, ignore } = this.globs();
    const files = {};
    for (const r of this.roots()) {
      const all = listFiles(r.dir, { filter: (f) => TEXT_EXT.test(f) });
      for (const f of all) {
        const rp = toPosix(path.relative(r.dir, f));
        if (matchAny(rp, ignore)) continue;
        if (path.resolve(r.dir) === path.resolve(this.p.root) && matchAny(rp, HUB_IGNORE)) continue;
        const isTest = !!matchAny(rp, tests);
        if (!isTest && !matchAny(rp, code)) continue;
        const key = r.name === 'main' ? rp : `${r.name}/${rp}`;
        let st;
        try {
          st = fs.statSync(f);
        } catch {
          continue;
        }
        if (st.size > 2_000_000) continue;
        const c = cache[key];
        if (c && c.m === st.mtimeMs && c.s === st.size) {
          files[key] = c;
          continue;
        }
        const refs = [];
        const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
        lines.forEach((line, i) => {
          for (const id of findIds(line, prefixes)) refs.push([id, i + 1]);
        });
        files[key] = { m: st.mtimeMs, s: st.size, t: isTest ? 1 : 0, r: refs };
      }
    }
    // Trace tags in commit messages (last 500 commits per repo).
    for (const r of this.roots()) {
      if (!exists(path.join(r.dir, '.git'))) continue;
      const g = spawnSync('git', ['log', '-n', String(this.p.cfg.trace?.commits ?? 500), '--format=%H%x09%s %b%x1e'], { cwd: r.dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      if (g.status !== 0) continue;
      for (const rec of g.stdout.split('\x1e')) {
        const [sha, msg] = rec.trim().split('\t');
        if (!sha || !msg) continue;
        const refs = findIds(msg, prefixes).map((id) => [id, 0]);
        if (refs.length) files[`${r.name === 'main' ? '' : r.name + '/'}commit:${sha.slice(0, 12)}`] = { m: 0, s: 0, t: 0, c: 1, r: refs };
      }
    }
    try {
      this.p.index?.graph?.setCodeLinks(Object.entries(files).flatMap(([file, d]) => d.r.map(([id, line]) => ({ repo: file.includes('/') ? file.split('/')[0] : 'main', file, line, tag: id, id: id.replace(/\.[A-Za-z]+\d+$/, '') }))));
    } catch {
      /* the graph copy is optional */
    }
    try {
      writeJsonAtomic(this.cacheFile, { files, at: new Date().toISOString() });
    } catch {
      /* cache optional */
    }
    this.data = files;
    return this;
  }

  ensure() {
    if (!this.data) this.scan();
    return this;
  }

  // The component a tagged file belongs to: its code repo's component, or, in a
  // monorepo or single repo, the component whose paths contain it.
  componentOf(file, roots = this.roots()) {
    const r = roots.find((x) => x.name !== 'main' && file.startsWith(`${x.name}/`));
    if (r) return r.component || null;
    if (file.includes('commit:')) return this.p.spoke?.component || null;
    return this.p.componentForPath ? this.p.componentForPath(file) : null;
  }

  forItem(id) {
    this.ensure();
    const code = [];
    const tests = [];
    const roots = this.roots();
    for (const [file, d] of Object.entries(this.data)) {
      for (const [ref, line] of d.r) {
        if (ref === id || ref.startsWith(id + '.')) {
          const component = this.componentOf(file, roots);
          (d.t ? tests : code).push({ file, line, ref, ...(component ? { component } : {}) });
        }
      }
    }
    return { code, tests };
  }

  byItem() {
    this.ensure();
    const map = {};
    for (const [file, d] of Object.entries(this.data)) {
      for (const [ref, line] of d.r) {
        const base = ref.replace(/\.[A-Za-z]+\d+$/, '');
        (map[base] ||= { code: [], tests: [] })[d.t ? 'tests' : 'code'].push({ file, line, ref });
      }
    }
    return map;
  }

  // Unknown IDs referenced in code, and items that should be traced but are not.
  problems() {
    const idx = this.p.index.ensure();
    const map = this.byItem();
    const dangling = Object.keys(map).filter((id) => !idx.get(id) && !id.includes(':'));
    return { dangling: dangling.map((id) => ({ id, refs: [...map[id].code, ...map[id].tests].slice(0, 5) })) };
  }
}
