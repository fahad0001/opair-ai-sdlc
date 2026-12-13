// UX incubation: kept and refactored prototype components move into a code
// repo on a generated branch, with provenance tags and screenshot baselines;
// the developer opens the pull request and the normal gates apply. The
// prototype's Conformance section lists components as
//   - keep: src/components/CartSummary.tsx -> src/cart/CartSummary.tsx
//   - refactor: src/components/Filter.tsx -> src/filters/Filter.tsx (reason)
//   - rewrite: src/pages/Dashboard.tsx (reason)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FwError, exists, ensureDir, readText, atomicWrite, listFiles } from './util.mjs';

export async function incubate(p, id, flags = {}) {
  const proto = p.store.get(id);
  if (proto.type !== 'prototype') throw new FwError('E_INPUT', `${id} is not a prototype`);
  if (!['ready', 'incubated'].includes(proto.state)) throw new FwError('E_STATE', `${id} is ${proto.state}; it must pass prototype-ready first (fw check prototype-ready ${id})`);
  const repoName = flags.repo || proto.fields.targetRepo;
  const repo = (p.cfg.repos || []).find((r) => r.component === repoName);
  if (!repo?.folder) throw new FwError('E_INPUT', `no code repo "${repoName}" with a folder in project/fw.config.json`);
  const dest = path.resolve(p.root, repo.folder);
  const src = path.resolve(p.root, proto.fields.workspace || path.join('prototypes', id));
  const plan = [];
  for (const line of String(proto.sections.Conformance || '').split('\n')) {
    const m = line.match(/^\s*[-*]\s*(keep|refactor|rewrite)\s*:\s*(\S+)(?:\s*->\s*(\S+))?/i);
    if (m) plan.push({ grade: m[1].toLowerCase(), from: m[2], to: m[3] || m[2] });
  }
  if (!plan.length) throw new FwError('E_INPUT', `${id} has no graded components in its Conformance section ("- keep: <path> -> <target>")`);
  const moving = plan.filter((x) => x.grade !== 'rewrite');
  const branch = flags.branch || `incubate/${id.toLowerCase()}`;
  const out = { prototype: id, repo: repoName, branch, moved: [], rewrite: plan.filter((x) => x.grade === 'rewrite').map((x) => x.from), baselines: [] };
  if (flags.dryRun) return { ...out, plan };
  const g = spawnSync('git', ['checkout', '-b', branch], { cwd: dest, encoding: 'utf8' });
  if (g.status !== 0 && !/already exists/.test(g.stderr)) throw new FwError('E_GIT', `could not create ${branch} in ${dest}: ${g.stderr.trim()}`);
  for (const m of moving) {
    const from = path.join(src, m.from);
    if (!exists(from)) throw new FwError('E_NOT_FOUND', `${m.from} not found in ${src}`);
    const to = path.join(dest, m.to);
    ensureDir(path.dirname(to));
    const text = readText(from);
    const tag = /\.(css|scss)$/.test(to) ? `/* incubated from ${id} (${m.grade}) */\n` : /\.(html|vue|svelte)$/.test(to) ? `<!-- incubated from ${id} (${m.grade}) -->\n` : `// incubated from ${id} (${m.grade})\n`;
    atomicWrite(to, tag + text);
    out.moved.push(`${m.from} -> ${m.to}`);
  }
  const shots = path.join(src, 'screenshots');
  if (exists(shots)) for (const f of listFiles(shots)) {
    const to = path.join(dest, 'tests', 'visual', 'baselines', id, path.relative(shots, f));
    ensureDir(path.dirname(to));
    fs.copyFileSync(f, to);
    out.baselines.push(path.relative(dest, to));
  }
  await p.gates.transition(id, 'incubated', { comment: `incubated into ${repoName} on ${branch}` }).catch(() => null);
  p.ledger.append({ type: 'prototype.incubated', item: id, data: out });
  out.next = `In ${repoName}: review the branch, run the tests, commit with the requirement tags, push and open the pull request. Then freeze ${id}: fw move ${id} frozen.`;
  return out;
}
