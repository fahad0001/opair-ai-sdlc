// Consolidation: several diverged memories become one, through a repeatable,
// tool-assisted merge with a human review step. Every run is a dry run until
// `apply`; resolved conflicts stay resolved (memory/consolidation/resolutions.json).
//
//   fw consolidate import <dir> --as A [--importer canonical|frontmatter|csv|<custom>] [--map map.yaml] [--repo <git dir>]
//   fw consolidate find-base --source <dir> --repo <git dir> --path <memory folder in that repo>
//   fw consolidate match A B [--threshold 0.6]
//   fw consolidate merge A B [--base BASE]
//   fw consolidate report
//   fw consolidate resolve <key> --take a|b|base|"<json value>"
//   fw consolidate apply [--yes]
//
// Importers convert a source into staged items { type, title, fields, sections,
// links, aliases, source }. Custom importers live in project/connectors/importers/<name>.mjs
// and export default { import(dir, { map }) -> items }.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { parseItem } from './item.mjs';
import { FwError, exists, readText, readJson, writeJsonAtomic, atomicWrite, ensureDir, listFiles, sha256, toPosix, nowIso } from './util.mjs';
import { tokenize } from './index.mjs';

const dirOf = (p) => path.join(p.paths.cache, 'consolidate');
const stageFile = (p, label) => path.join(dirOf(p), `${label}.json`);
const resolutionsFile = (p) => path.join(p.paths.memory, 'consolidation', 'resolutions.json');

function loadStage(p, label) {
  if (!exists(stageFile(p, label))) throw new FwError('E_NOT_FOUND', `nothing imported as "${label}" (fw consolidate import <dir> --as ${label})`);
  return readJson(stageFile(p, label));
}

const IMPORTERS = {
  // A v4 memory folder (or any folder of items in the canonical format).
  canonical(dir) {
    return listFiles(dir, { filter: (f) => f.endsWith('.md') && path.basename(f) !== 'README.md' }).flatMap((f) => {
      try {
        const it = parseItem(readText(f), f);
        return it.id ? [{ origId: it.id, type: it.type, title: it.title, state: it.state, fields: it.fields, sections: it.sections, links: it.links, path: f }] : [];
      } catch {
        return [];
      }
    });
  },
  // Any Markdown with YAML front-matter; map.yaml says how to read it:
  // { types: { "03-requirements/**": requirement, "R-": requirement }, fields: { featureId: feature }, sections: { "Acceptance Criteria": "Acceptance criteria" }, id: id, title: title }
  frontmatter(dir, { map = {} } = {}) {
    const out = [];
    for (const f of listFiles(dir, { filter: (x) => /\.md$/i.test(x) })) {
      const t = readText(f);
      const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      const fmv = m ? yamlParse(m[1]) || {} : {};
      const body = m ? m[2] : t;
      const rel = toPosix(path.relative(dir, f));
      let type = fmv.type;
      for (const [pat, ty] of Object.entries(map.types || {})) if (!type && (rel.includes(pat.replace(/\*\*.*$/, '')) || String(fmv[map.id || 'id'] || '').startsWith(pat))) type = ty;
      if (!type) continue;
      const sections = {};
      let cur = '';
      for (const line of body.split('\n')) {
        const h = line.match(/^#{2,3}\s+(.+)$/);
        if (h) {
          cur = map.sections?.[h[1].trim()] || h[1].trim();
          sections[cur] = '';
        } else if (cur) sections[cur] += line + '\n';
      }
      for (const k of Object.keys(sections)) sections[k] = sections[k].trim();
      const fields = {};
      for (const [k, v] of Object.entries(fmv)) if (!['id', 'title', 'type', map.id, map.title].includes(k)) fields[map.fields?.[k] || k] = v;
      out.push({ origId: fmv[map.id || 'id'] || rel, type, title: fmv[map.title || 'title'] || (body.match(/^#\s+(.+)$/m) || [])[1] || rel, fields, sections, links: {}, path: f });
    }
    return out;
  },
  // CSV with a header row; map.yaml: { type: requirement, columns: { ID: origId, Title: title, Text: "section:Statement", Priority: priority } }
  csv(dir, { map = {} } = {}) {
    const file = fs.statSync(dir).isFile() ? dir : listFiles(dir, { filter: (x) => x.endsWith('.csv') })[0];
    if (!file) return [];
    const rows = parseCsv(readText(file));
    const head = rows.shift() || [];
    return rows.map((r) => {
      const it = { type: map.type || 'requirement', fields: {}, sections: {}, links: {}, path: file };
      head.forEach((h, i) => {
        const to = map.columns?.[h] || h;
        if (to === 'origId') it.origId = r[i];
        else if (to === 'title') it.title = r[i];
        else if (to.startsWith('section:')) it.sections[to.slice(8)] = r[i];
        else it.fields[to] = r[i];
      });
      return it;
    });
  },
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x !== ''));
}

async function importSource(p, dir, flags) {
  const label = flags.as || path.basename(dir);
  const name = flags.importer || 'canonical';
  const map = flags.map ? yamlParse(readText(flags.map)) || {} : {};
  let items;
  const custom = path.join(p.paths.connectors, 'importers', `${name}.mjs`);
  if (exists(custom)) items = await (await import(pathToFileURL(custom).href)).default.import(path.resolve(dir), { map });
  else if (IMPORTERS[name]) items = IMPORTERS[name](path.resolve(dir), { map });
  else throw new FwError('E_INPUT', `unknown importer "${name}" (canonical, frontmatter, csv, or project/connectors/importers/${name}.mjs)`);
  const repo = flags.repo ? path.resolve(flags.repo) : null;
  const commit = repo ? spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim() : null;
  const staged = items.map((it) => ({ ...it, aliases: { ...(it.fields?.aliases || {}), [label]: it.origId }, source: { label, path: toPosix(path.relative(path.resolve(dir), it.path)), repo: repo ? toPosix(repo) : undefined, commit } }));
  ensureDir(dirOf(p));
  writeJsonAtomic(stageFile(p, label), { label, dir: toPosix(path.resolve(dir)), importer: name, at: nowIso(), commit, items: staged });
  p.ledger.append({ type: 'consolidate.imported', data: { label, count: staged.length, importer: name, commit } });
  return { label, imported: staged.length, byType: staged.reduce((a, i) => ((a[i.type] = (a[i.type] || 0) + 1), a), {}) };
}

// The base when two copies share no commit: the commit of the source repo's
// memory folder whose files best match a hand-made copy.
function findBase(p, flags) {
  const src = path.resolve(flags.source);
  const repo = path.resolve(flags.repo);
  const rel = flags.path || 'memory';
  const want = new Set(listFiles(src).map((f) => sha256(readText(f))));
  const commits = spawnSync('git', ['log', '--format=%H %cI', '--', rel], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.trim().split('\n').filter(Boolean).slice(0, Number(flags.max || 300));
  let best = null;
  for (const line of commits) {
    const [sha, date] = line.split(' ');
    const files = spawnSync('git', ['ls-tree', '-r', '--name-only', sha, '--', rel], { cwd: repo, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
    let hit = 0;
    for (const f of files) {
      const blob = spawnSync('git', ['show', `${sha}:${f}`], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).stdout;
      if (want.has(sha256(blob))) hit++;
    }
    const score = hit / Math.max(want.size, files.length, 1);
    if (!best || score > best.score) best = { commit: sha, date, matched: hit, sourceFiles: want.size, repoFiles: files.length, score: Math.round(score * 100) / 100 };
  }
  const out = { ...best, confidence: !best ? 'none' : best.score > 0.9 ? 'high' : best.score > 0.6 ? 'medium' : 'low' };
  p.ledger.append({ type: 'consolidate.base', data: out });
  return out;
}

function sim(a, b) {
  const A = new Set(tokenize(`${a.title} ${a.sections?.['Acceptance criteria'] || ''} ${a.sections?.Statement || ''}`));
  const B = new Set(tokenize(`${b.title} ${b.sections?.['Acceptance criteria'] || ''} ${b.sections?.Statement || ''}`));
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / Math.max(1, A.size + B.size - inter);
}
function aliasValues(it) {
  return Object.values(it.aliases || {}).flatMap((v) => (Array.isArray(v) ? v : [v])).filter(Boolean).map(String);
}

// Pair items across two sources: document IDs and tracker keys first, then
// original IDs, then title and criteria similarity. Low confidence goes to a person.
function match(p, a, b, flags) {
  const A = loadStage(p, a).items;
  const B = loadStage(p, b).items;
  const threshold = Number(flags.threshold || 0.6);
  const used = new Set();
  const pairs = [];
  for (const x of A) {
    let best = null;
    for (const [j, y] of B.entries()) {
      if (used.has(j) || x.type !== y.type) continue;
      const shared = aliasValues(x).filter((v) => aliasValues(y).includes(v) && !/^[A-Z]-?[0-9a-f]{6,}$/i.test(v));
      const score = shared.length ? 1 : x.origId && x.origId === y.origId ? 0.95 : sim(x, y);
      if (!best || score > best.score) best = { j, score, by: shared.length ? `alias ${shared[0]}` : x.origId === y.origId ? 'original id' : 'similarity' };
    }
    if (best && best.score >= 0.3) {
      used.add(best.j);
      pairs.push({ a: x.origId, b: B[best.j].origId, type: x.type, score: Math.round(best.score * 100) / 100, by: best.by, review: best.score < threshold });
    } else pairs.push({ a: x.origId, b: null, type: x.type, score: 0, by: 'only in ' + a });
  }
  B.forEach((y, j) => !used.has(j) && pairs.push({ a: null, b: y.origId, type: y.type, score: 0, by: 'only in ' + b }));
  const file = path.join(dirOf(p), `match-${a}-${b}.json`);
  writeJsonAtomic(file, { a, b, threshold, pairs });
  return { pairs: pairs.length, matched: pairs.filter((x) => x.a && x.b).length, review: pairs.filter((x) => x.review).length, onlyA: pairs.filter((x) => !x.b).length, onlyB: pairs.filter((x) => !x.a).length, file };
}

// Field-by-field three-way merge against the base: one-sided changes are taken,
// the same field changed on both sides is a conflict. Requirements held by two
// components merge into one shared requirement with both slices.
function merge(p, a, b, flags) {
  const m = readJson(path.join(dirOf(p), `match-${a}-${b}.json`));
  const A = new Map(loadStage(p, a).items.map((x) => [x.origId, x]));
  const B = new Map(loadStage(p, b).items.map((x) => [x.origId, x]));
  const base = flags.base ? new Map(loadStage(p, flags.base).items.map((x) => [x.origId, x])) : null;
  const res = exists(resolutionsFile(p)) ? readJson(resolutionsFile(p)) : {};
  const merged = [];
  const conflicts = [];
  const auto = [];
  for (const pr of m.pairs) {
    const x = pr.a ? A.get(pr.a) : null;
    const y = pr.b ? B.get(pr.b) : null;
    if (!x || !y) {
      merged.push({ ...(x || y), aliases: { ...(x || y).aliases } });
      continue;
    }
    const o = base?.get(pr.a) || base?.get(pr.b) || null;
    const out = { type: x.type, title: x.title, fields: {}, sections: {}, links: {}, aliases: { ...y.aliases, ...x.aliases }, sources: [x.source, y.source] };
    const keys = (k) => new Set([...Object.keys(x[k] || {}), ...Object.keys(y[k] || {})]);
    const decide = (kind, key, xv, yv, ov) => {
      const ck = `${pr.a}|${pr.b}|${kind}.${key}`;
      const eq = (u, v) => JSON.stringify(u ?? null) === JSON.stringify(v ?? null);
      if (eq(xv, yv)) return xv;
      if (res[ck] !== undefined) return res[ck] === '$a' ? xv : res[ck] === '$b' ? yv : res[ck] === '$base' ? ov : res[ck];
      if (o) {
        if (eq(xv, ov)) {
          auto.push({ key: ck, took: b });
          return yv;
        }
        if (eq(yv, ov)) {
          auto.push({ key: ck, took: a });
          return xv;
        }
      }
      if (kind === 'fields' && key === 'slices') return [...new Set([...[].concat(xv || []), ...[].concat(yv || [])])];
      conflicts.push({ key: ck, item: pr.a, field: `${kind}.${key}`, a: xv, b: yv, base: ov, twoWay: !o });
      return xv;
    };
    out.title = decide('title', 'title', x.title, y.title, o?.title);
    for (const k of keys('fields')) out.fields[k] = decide('fields', k, x.fields?.[k], y.fields?.[k], o?.fields?.[k]);
    for (const k of keys('sections')) out.sections[k] = decide('sections', k, x.sections?.[k], y.sections?.[k], o?.sections?.[k]);
    for (const k of keys('links')) out.links[k] = [...new Set([...(x.links?.[k] || []), ...(y.links?.[k] || [])])];
    if (x.type === 'requirement' && x.fields?.component && y.fields?.component && x.fields.component !== y.fields.component) {
      out.fields.slices = [...new Set([...(out.fields.slices || []), x.fields.component, y.fields.component])];
      delete out.fields.component;
    }
    merged.push(out);
  }
  writeJsonAtomic(path.join(dirOf(p), 'merged.json'), { a, b, base: flags.base || null, at: nowIso(), merged, conflicts, auto });
  return { merged: merged.length, automatic: auto.length, conflicts: conflicts.length, twoWay: conflicts.filter((c) => c.twoWay).length };
}

function report(p) {
  const f = path.join(dirOf(p), 'merged.json');
  if (!exists(f)) throw new FwError('E_NOT_FOUND', 'run fw consolidate merge first');
  const m = readJson(f);
  const idx = p.index.ensure();
  const unmapped = m.merged.filter((x) => !aliasValues(x).some((v) => idx.get(v)));
  const L = [`# Consolidation report`, '', `${m.a} + ${m.b}${m.base ? ` against base ${m.base}` : ' (no base: two-way, every difference goes to a person)'} · ${m.at}`, '', `- merged items: ${m.merged.length}`, `- automatic decisions: ${m.auto.length}`, `- conflicts: ${m.conflicts.length}`, `- new to this hub: ${unmapped.length}`, '', '## Conflicts', ''];
  for (const c of m.conflicts) L.push(`- \`${c.key}\` — ${c.field}\n  - ${m.a}: ${JSON.stringify(c.a)?.slice(0, 200)}\n  - ${m.b}: ${JSON.stringify(c.b)?.slice(0, 200)}${c.base !== undefined ? `\n  - base: ${JSON.stringify(c.base)?.slice(0, 200)}` : ''}\n  - resolve: \`fw consolidate resolve "${c.key}" --take a|b|base\``);
  if (!m.conflicts.length) L.push('_None._');
  L.push('', '## Automatic decisions', '', ...m.auto.slice(0, 200).map((x) => `- ${x.key}: took ${x.took}`));
  const file = path.join(p.paths.out, 'consolidation-report.md');
  ensureDir(path.dirname(file));
  atomicWrite(file, L.join('\n') + '\n');
  return { file, conflicts: m.conflicts.length, automatic: m.auto.length, merged: m.merged.length };
}

function resolve(p, key, flags) {
  const f = resolutionsFile(p);
  const res = exists(f) ? readJson(f) : {};
  const take = flags.take;
  res[key] = take === 'a' ? '$a' : take === 'b' ? '$b' : take === 'base' ? '$base' : (() => {
    try {
      return JSON.parse(take);
    } catch {
      return take;
    }
  })();
  ensureDir(path.dirname(f));
  writeJsonAtomic(f, res);
  p.ledger.append({ type: 'consolidate.resolved', data: { key, take } });
  return { resolved: key, take };
}

async function apply(p, flags) {
  const m = readJson(path.join(dirOf(p), 'merged.json'));
  if (m.conflicts.length && !flags.force) throw new FwError('E_CONFLICT', `${m.conflicts.length} conflicts are unresolved; resolve them (fw consolidate report) or pass --force to take ${m.a} for them`);
  if (!flags.yes) return { dryRun: true, wouldCreate: m.merged.length, note: 'add --yes to write the merged items into memory' };
  const created = [];
  for (const it of m.merged) {
    if (!p.way.types[it.type]) continue;
    const exists_ = aliasValues(it).map((v) => p.index.get(v)).find(Boolean);
    if (exists_) continue;
    const r = await p.store.create({ type: it.type, title: it.title || '(untitled)', fields: { ...it.fields, aliases: it.aliases }, sections: it.sections, links: Object.fromEntries(Object.entries(it.links || {}).filter(([rel]) => p.way.relations?.[rel])) }, { reason: 'fw consolidate apply' });
    created.push(r.items?.[0]?.id || r.id);
  }
  const csv = ['old_id,source,new_id'];
  for (const id of created) {
    const it = p.store.get(id);
    for (const [src, old] of Object.entries(it.fields.aliases || {})) csv.push(`${[].concat(old).join(' ')},${src},${id}`);
  }
  atomicWrite(p.paths.aliases, csv.join('\n') + '\n');
  p.ledger.append({ type: 'consolidate.applied', data: { created: created.length } });
  return { created: created.length, aliases: path.relative(p.root, p.paths.aliases) };
}

export async function run(p, pos, flags) {
  const [sub, ...rest] = pos;
  if (sub === 'import') return importSource(p, rest[0], flags);
  if (sub === 'find-base') return findBase(p, flags);
  if (sub === 'match') return match(p, rest[0], rest[1], flags);
  if (sub === 'merge') return merge(p, rest[0], rest[1], flags);
  if (sub === 'report') return report(p);
  if (sub === 'resolve') return resolve(p, rest[0], flags);
  if (sub === 'apply') return apply(p, flags);
  throw new FwError('E_INPUT', 'consolidate: import, find-base, match, merge, report, resolve, apply');
}
