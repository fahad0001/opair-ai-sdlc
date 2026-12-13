// The retro job and the upstream channel (v4: learning becomes a scheduled job,
// not an agent). Deterministic counting here; the learning-extractor helper
// turns candidates into learning cards a person curates.
import path from 'node:path';
import { atomicWrite, ensureDir, nowIso, exists, readText, listFiles, toPosix } from './util.mjs';
import { managedDrift } from './install.mjs';

export async function retro(p, { since, apply = true } = {}) {
  const last = p.ledger.read({ type: 'retro.done' }).at(-1);
  const from = since || last?.ts || new Date(Date.now() - 14 * 86400e3).toISOString();
  const ev = p.ledger.read({ since: from });
  const by = (t) => ev.filter((e) => e.type === t);
  const failures = {};
  for (const e of [...by('gate.failed'), ...by('gate.checked').filter((x) => x.data?.passed === false)]) for (const b of e.data?.blocking || ['unknown']) failures[`${e.data?.gate}:${b}`] = (failures[`${e.data?.gate}:${b}`] || 0) + 1;
  const findings = p.index.all().filter((r) => r.type === 'finding' && String(r.created || '') >= from.slice(0, 10));
  const causes = {};
  for (const f of findings) causes[f.fields?.cause || 'other'] = (causes[f.fields?.cause || 'other'] || 0) + 1;
  const loops = {};
  for (const e of by('gate.checked')) if (e.data?.passed === false) loops[e.item] = (loops[e.item] || 0) + 1;
  const report = {
    since: from,
    gateFailures: Object.entries(failures).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => ({ check: k, count: n })),
    findingsByCause: causes,
    loopsPerItem: Object.entries(loops).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => ({ id, loops: n })),
    overrides: by('gate.override').map((e) => ({ item: e.item, gate: e.data?.gate, check: e.data?.check, reason: e.data?.reason, expires: e.data?.expires })),
    escalations: by('escalation.recommended').length,
    stopRefusals: by('stop.refused').length,
    letThrough: by('stop.let-through').length,
    unattendedRefusals: by('policy.deny').length,
  };
  const candidates = [];
  for (const g of report.gateFailures.filter((x) => x.count >= 3)) candidates.push({ title: `Recurring gate failure: ${g.check}`, what: `${g.check} failed ${g.count} times since ${from.slice(0, 10)}.`, diagnosis: 'could-not-detect' });
  for (const [cause, n] of Object.entries(causes)) if (n >= 3) candidates.push({ title: `Findings keep coming from ${cause}`, what: `${n} findings with cause ${cause}.`, diagnosis: cause === 'spec-gap' ? 'spec-unclear' : cause === 'test-gap' ? 'test-wrong' : 'other' });
  if (report.letThrough >= 3) candidates.push({ title: 'Agents finish with open definition-of-done items', what: `${report.letThrough} stops were let through after a refusal.`, diagnosis: 'could-not-see' });
  const created = [];
  if (apply) {
    for (const c of candidates) {
      const r = await p.store.create({ type: 'learning', title: c.title, fields: { scope: 'product', diagnosis: c.diagnosis, remedy: 'none' }, sections: { 'What happened': c.what, Remedy: 'To decide: the rule, test, hook, check or doc that makes this the last time.' } }, { reason: 'fw retro' });
      created.push(r.items?.[0]?.id || r.id);
    }
    p.ledger.append({ type: 'retro.done', data: { since: from, candidates: candidates.length } });
  }
  const file = path.join(p.paths.out, `retro-${nowIso().slice(0, 10)}.md`);
  ensureDir(path.dirname(file));
  atomicWrite(file, `# Retro since ${from.slice(0, 10)}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n\nLearning candidates: ${created.join(', ') || 'none'}\n`);
  return { ...report, learningCandidates: created, file };
}

// Framework-scoped learnings and overlay patches, bundled for the maintainers.
export function upstream(p) {
  const learnings = p.index.all().filter((r) => r.type === 'learning' && r.fields?.scope === 'framework' && r.state !== 'retired');
  const overlays = exists(p.paths.overlays) ? listFiles(p.paths.overlays).map((f) => ({ file: toPosix(path.relative(p.root, f)), text: readText(f).slice(0, 4000) })) : [];
  let drift = { changed: [] };
  try {
    drift = managedDrift(p.root);
  } catch {
    /* no lock */
  }
  const L = [`# Upstream feedback from ${p.cfg.project.key}`, '', `Generated ${nowIso().slice(0, 16)} · framework ${drift.version || '?'}`, '', '## Framework learnings', ''];
  for (const l of learnings) {
    const it = p.store.get(l.id);
    L.push(`### ${l.id} ${l.title}`, '', it.sections['What happened'] || '', '', `Remedy: ${it.sections.Remedy || ''}`, '');
  }
  if (!learnings.length) L.push('_None._', '');
  L.push('## Overlays', '');
  for (const o of overlays) L.push(`### ${o.file}`, '', '```', o.text, '```', '');
  if (drift.changed.length) L.push('## Local edits to managed files', '', ...drift.changed.map((f) => `- ${f}`), '');
  const file = path.join(p.paths.out, `upstream-${nowIso().slice(0, 10)}.md`);
  atomicWrite(file, L.join('\n'));
  p.ledger.append({ type: 'upstream.bundled', data: { learnings: learnings.length, overlays: overlays.length } });
  return { file, learnings: learnings.length, overlays: overlays.length, managedEdits: drift.changed.length };
}
