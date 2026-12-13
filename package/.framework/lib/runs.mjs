// Autonomy: contracts, runs, receipts, area leases, briefs, review packs,
// human decisions and accepted-work metrics.
//
// The idea: an agent's "done" is a claim; a receipt is evidence. A run binds a
// work item to a contract (goal, editable scope, protected acceptance files,
// verify commands, budgets, decisions reserved for humans). `fw verify`
// executes the verify commands itself, records a receipt with hashes of what
// was checked, and detects edits to the acceptance tests or verifier. The stop
// hook keeps an agent working while its run has no passing receipt and budget
// remains, and escalates with a handoff when the budget is spent or the run
// stalls (same failure, no new change).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { parse as yamlParse, stringify as yamlStringify } from './vendor/yaml.mjs';
import { subItems } from './item.mjs';
import { Git } from './git.mjs';
import { FwError, ensureDir, exists, readJson, writeJsonAtomic, atomicWrite, nowIso, randomToken, listFiles, matchAny, toPosix, sha256, redact, readText } from './util.mjs';

const FORMATIONS = {
  solo: { seats: ['builder'], note: 'one agent; the verifier is a script, not a person' },
  pair: { seats: ['builder', 'reviewer'], note: 'builder + reviewer with clean context (contract, diff, receipts only)' },
  squad: { seats: ['lead', 'researcher', 'builder', 'reviewer', 'verifier'], note: 'lead plans and briefs; researchers read only; one builder writes; reviewer and verifier judge' },
  swarm: { seats: ['lead', 'researcher*', 'builder per area', 'reviewer', 'verifier'], note: 'one squad per leased area; parallel reading, single-threaded writing per area' },
};
const LEVEL_MAX_FORMATION = { A0: 'solo', A1: 'pair', A2: 'squad', A3: 'swarm' };
const FORMATION_ORDER = ['solo', 'pair', 'squad', 'swarm'];

// The per-user key that signs receipts. Created once, atomically: the key is
// written to a temporary file and linked into place, so a process that starts
// at the same moment reads either nothing or the whole key, never a part of it.
function receiptKey() {
  const dir = process.env.FW_KEY_HOME || path.join(os.homedir(), '.config', 'fw');
  const f = path.join(dir, 'receipt.key');
  const read = () => {
    try {
      return readText(f).trim() || null;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  const have = read();
  if (have) return have;
  ensureDir(dir);
  const k = crypto.randomBytes(32).toString('hex');
  const tmp = `${f}.${process.pid}.${randomToken(4)}`;
  fs.writeFileSync(tmp, k, { mode: 0o600 });
  try {
    fs.linkSync(tmp, f);
    return k;
  } catch (e) {
    if (e.code !== 'EEXIST') {
      // No hard links on this file system: fall back to an exclusive create.
      try {
        fs.writeFileSync(f, k, { mode: 0o600, flag: 'wx' });
        return k;
      } catch {
        /* someone else created it */
      }
    }
    for (let i = 0; i < 100; i++) {
      const other = read();
      if (other) return other;
      const until = Date.now() + 10;
      while (Date.now() < until) { /* wait for the other process to finish writing */ }
    }
    throw new FwError('E_KEY', `${f} exists but is empty; delete it and run the command again`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function hmac(obj) {
  return crypto.createHmac('sha256', receiptKey()).update(JSON.stringify(obj)).digest('hex');
}

export class Runs {
  constructor(project) {
    this.p = project;
    this.dir = project.paths.runs;
    this.cacheDir = path.join(project.paths.cache, 'runs');
    this.git = new Git(project.spoke?.path || project.root);
  }

  // ---------- contracts ----------

  contract(id) {
    const item = this.p.store.get(id);
    const sec = item.sections.Contract || '';
    const m = sec.match(/```ya?ml\s*\n([\s\S]*?)```/);
    let c = {};
    if (m) {
      try {
        c = yamlParse(m[1]) || {};
      } catch (e) {
        throw new FwError('E_FORMAT', `${id}: the Contract block is not valid YAML: ${e.message}`);
      }
    }
    const acs = subItems(item, 'Acceptance criteria', 'AC').map((a) => `${a.key}: ${a.text}`);
    const defaults = this.p.cfg.autonomy || {};
    const comp = item.fields.component && this.p.cfg.components?.[item.fields.component];
    return {
      item: id,
      goal: c.goal || item.title,
      scope: c.scope || item.fields.scope || (comp?.paths ? [].concat(comp.paths).map((p) => (p.includes('*') ? p : `${p.replace(/\/$/, '')}/**`)) : []),
      protected: c.protected || item.fields.protected || [],
      inputDomain: c.inputDomain || c['input-domain'] || '',
      acceptance: c.acceptance || (acs.length ? acs : (item.sections.Goal ? [item.sections.Goal] : [])),
      verify: [].concat(c.verify || item.fields.verify || this.p.cfg.verify?.default || []),
      budget: { attempts: defaults.budgets?.attempts ?? 3, minutes: defaults.budgets?.minutes ?? 45, ...(c.budget || {}) },
      decisions: c.decisions || defaults.humanDecisions || [],
      doneWhen: c.doneWhen || c['done-when'] || ['receipt:pass'],
      formation: c.formation,
      size: c.size,
    };
  }

  async setContract(id, patch) {
    const cur = this.contract(id);
    const next = { ...cur, ...patch, budget: { ...cur.budget, ...(patch.budget || {}) } };
    delete next.item;
    for (const k of Object.keys(next)) if (next[k] === undefined || (Array.isArray(next[k]) && !next[k].length && !['acceptance', 'verify'].includes(k))) delete next[k];
    const block = '```yaml\n' + yamlStringify(next, { lineWidth: 0 }) + '```';
    const item = this.p.store.get(id);
    await this.p.store.update(id, { sections: { Contract: block } }, { expectedVersion: item.version, merge: 'auto', reason: 'contract updated' });
    return this.contract(id);
  }

  sizeOf(contract) {
    if (contract.size) return contract.size;
    const n = contract.acceptance.length;
    const s = contract.scope.length;
    if (n <= 1 && s <= 1) return 'trivial';
    if (n <= 3 && s <= 2) return 'small';
    if (n <= 8 && s <= 5) return 'medium';
    return 'large';
  }

  formationFor(contract) {
    const level = this.p.cfg.autonomy?.byPriority?.[this.p.index.get(contract.item || '')?.priority] || this.p.cfg.autonomy?.level || 'A0';
    const maxLevel = this.p.policy.get('autonomy.max');
    const cap = [LEVEL_MAX_FORMATION[level], maxLevel && LEVEL_MAX_FORMATION[maxLevel]].filter(Boolean).sort((a, b) => FORMATION_ORDER.indexOf(a) - FORMATION_ORDER.indexOf(b))[0];
    let f = contract.formation || this.p.cfg.autonomy?.formation;
    if (!f || f === 'auto') {
      const size = this.sizeOf(contract);
      f = (this.p.cfg.autonomy?.effort || []).find((e) => e.when === size)?.formation || 'pair';
    }
    const allowed = this.p.way.team.autonomy?.formations;
    if (allowed && !allowed.includes(f)) f = allowed.filter((x) => FORMATION_ORDER.indexOf(x) <= FORMATION_ORDER.indexOf(f)).at(-1) || allowed[0];
    if (FORMATION_ORDER.indexOf(f) > FORMATION_ORDER.indexOf(cap)) f = cap;
    return { formation: f, ...FORMATIONS[f], size: this.sizeOf(contract), level, cap };
  }

  // ---------- runs ----------

  file(runId) {
    return path.join(this.dir, runId, 'run.json');
  }

  list({ state, item } = {}) {
    if (!exists(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .filter((d) => exists(path.join(this.dir, d, 'run.json')))
      .map((d) => readJson(path.join(this.dir, d, 'run.json')))
      .filter((r) => (!state || [].concat(state).includes(r.state)) && (!item || r.item === item))
      .sort((a, b) => b.started.localeCompare(a.started));
  }

  get(runId) {
    const f = this.file(runId);
    if (!exists(f)) throw new FwError('E_NOT_FOUND', `run ${runId} not found`);
    return readJson(f);
  }

  save(run) {
    run.updated = nowIso();
    writeJsonAtomic(this.file(run.id), run);
    return run;
  }

  activeFor({ session, item, cwd } = {}) {
    const running = this.list({ state: ['running'] });
    if (item) return running.find((r) => r.item === item) || null;
    return running.find((r) => session && r.sessions?.includes(session)) || running.find((r) => !r.sessions?.length || (r.actor === this.p.actor.name && r.host === os.hostname() && (!cwd || r.cwd === cwd))) || null;
  }

  async start(id, { formation, session, budget } = {}) {
    const existing = this.activeFor({ item: id });
    if (existing) {
      if (session && !existing.sessions.includes(session)) {
        existing.sessions.push(session);
        this.save(existing);
      }
      return { run: existing, resumed: true };
    }
    let contract = this.contract(id);
    if (budget) contract = { ...contract, budget: { ...contract.budget, ...budget } };
    if (!contract.verify.length) throw new FwError('E_CONTRACT', `${id} has no verify command. Set one: fw contract ${id} --verify "<command that proves it works>" (or verify.default in config)`);
    if (!contract.acceptance.length) throw new FwError('E_CONTRACT', `${id} has no acceptance criteria; write them before starting a run ("I will accept this change when ...")`);
    const plan = this.formationFor({ ...contract, formation: formation || contract.formation });
    const runId = `R-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomToken(3)}`;
    const run = {
      id: runId,
      item: id,
      state: 'running',
      started: nowIso(),
      actor: this.p.actor.name,
      host: os.hostname(),
      cwd: this.p.spoke?.path || this.p.root,
      sessions: [session || this.p.session],
      formation: plan.formation,
      level: plan.level,
      contract,
      base: this.git.head(),
      branch: this.git.branch(),
      protectedHashes: this.hashFiles(contract.protected),
      attempts: [],
      notes: [],
      decisions: [],
      interventions: 0,
      stopBlocks: 0,
    };
    ensureDir(path.join(this.dir, runId));
    this.save(run);
    this.writeHandoff(run);
    this.p.ledger.append({ type: 'run.started', item: id, data: { run: runId, formation: plan.formation, budget: contract.budget } });
    return { run, plan };
  }

  hashFiles(globs = []) {
    if (!globs.length) return {};
    const base = this.p.spoke?.path || this.p.root;
    const out = {};
    for (const f of listFiles(base, { filter: (p) => matchAny(toPosix(path.relative(base, p)), globs) && !/node_modules|\.git\//.test(p) })) {
      try {
        out[toPosix(path.relative(base, f))] = sha256(fs.readFileSync(f));
      } catch {
        /* unreadable */
      }
    }
    return out;
  }

  // Execute the contract's verify commands and record a receipt.
  async verify(id, { timeoutSec = 600, commands } = {}) {
    const run = this.activeFor({ item: id });
    const contract = run?.contract || this.contract(id);
    const cmds = commands || contract.verify;
    if (!cmds.length) throw new FwError('E_CONTRACT', `${id} has no verify command`);
    const cwd = this.p.spoke?.path || this.p.root;
    const attempt = (run?.attempts.length || 0) + 1;
    const rdir = path.join(this.cacheDir, run?.id || 'adhoc');
    ensureDir(rdir);
    const before = { scope: this.hashFiles(contract.scope), protected: this.hashFiles(contract.protected) };
    const results = [];
    for (const [i, cmd] of cmds.entries()) {
      const logFile = path.join(rdir, `${id}-a${attempt}-${i + 1}.log`);
      results.push({ command: cmd, ...(await runCommand(cmd, { cwd, logFile, timeoutSec })) });
    }
    const after = { scope: this.hashFiles(contract.scope), protected: this.hashFiles(contract.protected) };
    const changedDuring = JSON.stringify(before) !== JSON.stringify(after);
    const tamperedSinceStart = run ? JSON.stringify(run.protectedHashes) !== JSON.stringify(after.protected) : false;
    const passed = results.every((r) => r.exitCode === 0 && !r.timedOut) && !changedDuring && !tamperedSinceStart;
    const fingerprint = sha256(results.map((r) => `${r.exitCode}|${normalizeTail(r.tail)}`).join('\n')).slice(0, 16);
    const receipt = {
      kind: 'fw-receipt',
      version: 1,
      item: id,
      run: run?.id,
      attempt,
      at: nowIso(),
      actor: this.p.actor.name,
      host: os.hostname(),
      git: { head: this.git.head(), branch: this.git.branch(), changed: this.git.changedFiles(run?.base).slice(0, 200) },
      results: results.map((r) => ({ command: r.command, exitCode: r.exitCode, timedOut: r.timedOut, ms: r.ms, log: toPosix(path.relative(this.p.root, r.logFile)), logSha: r.logSha, tail: redact(r.tail, this.p.policy.get('data.redact') || []) })),
      hashes: { scope: sha256(JSON.stringify(after.scope)).slice(0, 16), protected: sha256(JSON.stringify(after.protected)).slice(0, 16) },
      integrity: { changedDuringVerification: changedDuring, acceptanceChangedSinceRunStart: tamperedSinceStart },
      fingerprint,
      verdict: passed ? 'pass' : 'fail',
    };
    receipt.hmac = hmac(receipt);
    const rfile = path.join(run ? path.join(this.dir, run.id) : rdir, 'receipts', `${id}-a${attempt}.json`);
    writeJsonAtomic(rfile, receipt);
    let analysis = null;
    if (run) {
      const prev = run.attempts.at(-1);
      run.attempts.push({ n: attempt, at: receipt.at, verdict: receipt.verdict, fingerprint, scopeHash: receipt.hashes.scope, receipt: toPosix(path.relative(this.p.root, rfile)) });
      analysis = this.analyse(run);
      if (passed) run.lastPass = receipt.at;
      this.save(run);
      this.writeHandoff(run);
      void prev;
    }
    try {
      await this.p.gates.evidence(id, { type: 'verify', result: receipt.verdict, ref: toPosix(path.relative(this.p.root, rfile)), summary: passed ? `all ${cmds.length} verify command(s) passed` : summarizeFailure(receipt) });
    } catch {
      /* the item may be locked; the receipt still stands */
    }
    this.p.ledger.append({ type: 'run.verified', item: id, data: { run: run?.id, attempt, verdict: receipt.verdict, fingerprint } });
    return { receipt, file: toPosix(path.relative(this.p.root, rfile)), analysis };
  }

  analyse(run) {
    const a = run.attempts;
    const budget = run.contract.budget;
    const elapsedMin = (Date.now() - Date.parse(run.started)) / 60000;
    const last = a.at(-1);
    const prev = a.at(-2);
    const sameFailure = last && prev && last.verdict === 'fail' && prev.verdict === 'fail' && last.fingerprint === prev.fingerprint;
    const noChange = sameFailure && last.scopeHash === prev.scopeHash;
    const fails = a.filter((x) => x.verdict === 'fail').length;
    return {
      attemptsUsed: a.length,
      attemptsLeft: Math.max(0, (budget.attempts || 3) - fails),
      minutesUsed: Math.round(elapsedMin),
      overTime: budget.minutes ? elapsedMin > budget.minutes : false,
      stalled: !!noChange || (sameFailure && a.filter((x) => x.fingerprint === last.fingerprint).length >= 3),
      repeated: !!sameFailure,
      passed: last?.verdict === 'pass',
    };
  }

  // Decide what happens when an agent tries to stop.
  stopCheck({ session, cwd, stopHookActive } = {}) {
    if (this.p.cfg.autonomy?.stopLoop === false) return { block: false };
    const run = this.activeFor({ session, cwd });
    if (!run) return { block: false };
    const pending = this.pendingDecisions(run);
    if (pending.length) return { block: false, message: `Run ${run.id} (${run.item}) is waiting for a human decision: ${pending.map((d) => `${d.id} ${d.title}`).join('; ')}.` };
    const an = this.analyse(run);
    if (an.passed) return { block: false, message: `Run ${run.id}: verification passed. Finish it with: fw run finish ${run.item}` };
    const lastBlockAt = run.lastStopBlock;
    const newReceiptSinceBlock = run.attempts.at(-1) && lastBlockAt && run.attempts.at(-1).at > lastBlockAt;
    if (an.attemptsLeft <= 0 || an.overTime || an.stalled || (stopHookActive && !newReceiptSinceBlock && run.stopBlocks > 0) || run.stopBlocks > (run.contract.budget.attempts || 3) + 1) {
      const reason = an.attemptsLeft <= 0 ? 'attempt budget spent' : an.overTime ? 'time budget spent' : an.stalled ? 'stalled: the same failure repeated without new changes' : 'the agent stopped again without producing new evidence';
      this.escalate(run, reason);
      return { block: false, message: `Run ${run.id} escalated (${reason}). Handoff: memory/runs/${run.id}/handoff.md` };
    }
    run.stopBlocks = (run.stopBlocks || 0) + 1;
    run.lastStopBlock = nowIso();
    this.save(run);
    const last = run.attempts.at(-1);
    const what = last ? `the last verification failed (attempt ${last.n}; see ${last.receipt})` : 'there is no verification receipt yet';
    return {
      block: true,
      reason: `Not done yet: run ${run.id} for ${run.item} has no passing receipt — ${what}. ${an.attemptsLeft} attempt(s) left. Run \`fw verify ${run.item}\` after fixing. If you are blocked by a missing decision or information, record it with \`fw run block ${run.item} --reason "<what is missing>"\` and stop.`,
    };
  }

  pendingDecisions(run) {
    return (run.decisions || []).map((id) => this.p.index.get(id)).filter((r) => r && r.state === 'proposed');
  }

  escalate(run, reason) {
    run.state = 'escalated';
    run.ended = nowIso();
    run.escalation = reason;
    this.save(run);
    this.writeHandoff(run);
    this.p.ledger.append({ type: 'run.escalated', item: run.item, data: { run: run.id, reason } });
    return run;
  }

  async block(id, reason, { decision } = {}) {
    const run = this.activeFor({ item: id });
    if (!run) throw new FwError('E_NOT_FOUND', `no running run for ${id}`);
    run.notes.push({ at: nowIso(), by: this.p.actor.name, kind: 'blocked', text: reason });
    if (decision) {
      const d = await this.p.store.create({ type: 'decision', title: decision.title || `Decision needed for ${id}`, fields: { 'human-decision': 'yes', scope: decision.scope || 'product' }, links: { 'relates-to': [id] }, sections: { Context: reason, Options: decision.options || 'Option A: …\nOption B: …' } });
      run.decisions.push(d.id);
    }
    this.save(run);
    this.escalate(run, `blocked: ${reason}`);
    return run;
  }

  note(id, text, kind = 'note') {
    const run = this.activeFor({ item: id }) || this.list({ item: id })[0];
    if (!run) throw new FwError('E_NOT_FOUND', `no run for ${id}`);
    run.notes.push({ at: nowIso(), by: this.p.actor.name, kind, text });
    this.save(run);
    this.writeHandoff(run);
    return run;
  }

  async finish(id, { accept = true, reason } = {}) {
    const run = this.activeFor({ item: id }) || this.list({ item: id, state: ['escalated'] })[0];
    if (!run) throw new FwError('E_NOT_FOUND', `no open run for ${id}`);
    const an = this.analyse(run);
    if (accept && !an.passed) throw new FwError('E_GATE', `run ${run.id} has no passing receipt; it cannot be accepted. Verify first, or finish with --abandon`);
    for (const need of run.contract.doneWhen || []) {
      if (!accept) break;
      if (need === 'receipt:pass') continue;
      const [kind, val] = need.split(':');
      const item = this.p.store.get(id);
      if (kind === 'attest' && !(item.fields.approvals || []).some((a) => a.kind === 'attest' && (!val || a.topic === val) && a.at >= run.started)) throw new FwError('E_GATE', `done-when needs an attestation "${val}" (for example a clean-context review) recorded during this run`);
      if (kind === 'evidence' && !(item.fields.evidence || []).some((e) => e.type === val && e.result === 'pass' && e.at >= run.started)) throw new FwError('E_GATE', `done-when needs passing ${val} evidence from this run`);
    }
    run.state = accept ? 'accepted' : 'abandoned';
    run.ended = nowIso();
    if (reason) run.notes.push({ at: run.ended, by: this.p.actor.name, kind: 'finish', text: reason });
    this.save(run);
    this.writeHandoff(run);
    this.releaseLeases(run.id);
    this.p.ledger.append({ type: accept ? 'run.accepted' : 'run.abandoned', item: id, data: { run: run.id, attempts: run.attempts.length, minutes: Math.round((Date.parse(run.ended) - Date.parse(run.started)) / 60000) } });
    return run;
  }

  writeHandoff(run) {
    const an = this.analyse(run);
    const changed = this.git.changedFiles(run.base).slice(0, 50);
    const lines = [
      `# Handoff · ${run.item} · run ${run.id}`,
      '',
      `Status: **${run.state}**${run.escalation ? ` — ${run.escalation}` : ''}. Formation: ${run.formation}. Attempts: ${an.attemptsUsed} (${an.attemptsLeft} left), ${an.minutesUsed} min.`,
      '',
      `Goal: ${run.contract.goal}`,
      '',
      '## Acceptance',
      ...run.contract.acceptance.map((a) => `- ${a}`),
      '',
      '## Evidence',
      ...(run.attempts.length ? run.attempts.map((a) => `- attempt ${a.n}: **${a.verdict}** · ${a.at} · ${a.receipt}`) : ['- no receipt yet']),
      '',
      '## Changed files',
      ...(changed.length ? changed.map((f) => `- ${f}`) : ['- none detected']),
      '',
      '## Decisions and notes',
      ...(run.decisions.length ? run.decisions.map((d) => `- decision needed: ${d}`) : []),
      ...(run.notes.length ? run.notes.map((n) => `- ${n.kind} (${n.by}, ${n.at.slice(0, 16)}): ${n.text}`) : ['- none']),
      '',
      '## Next action',
      run.state === 'accepted' ? '- Merge or release as your process requires.' : run.state === 'escalated' ? '- A person decides: resolve the blocker or decision above, then `fw run start ' + run.item + '` to resume.' : an.passed ? `- Ask for review if the contract requires it, then \`fw run finish ${run.item}\`.` : `- Fix the failing acceptance and run \`fw verify ${run.item}\`.`,
      '',
    ];
    atomicWrite(path.join(this.dir, run.id, 'handoff.md'), lines.join('\n'));
  }

  // ---------- area leases: one writer per area ----------

  leaseId(glob) {
    return `area.${sha256(glob).slice(0, 12)}`;
  }

  async claim(glob, { run, minutes = 120, purpose } = {}) {
    const g = toPosix(glob);
    const others = this.leases().filter((l) => l.session !== this.p.session && !l.expired && globsOverlap(l.glob, g));
    if (others.length) throw new FwError('E_LEASED', `${g} overlaps ${others.map((o) => `${o.glob} (held by ${o.actor}, session ${o.session})`).join(', ')}. One writer per area: coordinate with the lead or pick another area.`, { holders: others });
    const owner = { id: this.p.session, session: this.p.session, actor: this.p.actor.name, ts: Date.now() };
    const lock = await this.p.locks.acquire(this.leaseId(g), owner, { minutes, purpose: purpose || `area ${g}${run ? ' for ' + run : ''}`, waitDie: false, timeoutMs: 0 });
    const meta = path.join(this.p.paths.locks, `${this.leaseId(g)}.area.json`);
    writeJsonAtomic(meta, { glob: g, run, session: this.p.session, actor: this.p.actor.name, at: nowIso() });
    return { glob: g, lock };
  }

  leases() {
    const out = [];
    for (const l of this.p.locks.list()) {
      if (!l.id.startsWith('area.')) continue;
      let meta = {};
      try {
        meta = readJson(path.join(this.p.paths.locks, `${l.id}.area.json`));
      } catch {
        continue;
      }
      out.push({ ...meta, id: l.id, actor: l.actor, session: l.session, expiresAt: l.expiresAt, expired: l.expired });
    }
    return out;
  }

  release(glob) {
    const id = this.leaseId(toPosix(glob));
    this.p.locks.release(id, this.p.session);
    fs.rmSync(path.join(this.p.paths.locks, `${id}.area.json`), { force: true });
  }

  releaseLeases(runId) {
    for (const l of this.leases()) if (l.run === runId) {
      try {
        this.p.locks.release(l.id, l.session, { force: true, by: this.p.session });
      } catch {
        /* gone */
      }
      fs.rmSync(path.join(this.p.paths.locks, `${l.id}.area.json`), { force: true });
    }
  }

  // Is this write allowed given leases and the active run's protected files?
  checkWrite(relPath, { session, role } = {}) {
    const rp = toPosix(relPath);
    for (const l of this.leases()) {
      if (l.expired || l.session === session) continue;
      if (matchAny(rp, [l.glob])) return { decision: 'deny', reason: `${rp} is in area ${l.glob}, leased to ${l.actor} (session ${l.session}) until ${l.expiresAt}. One writer per area: ask the lead to reassign, or work elsewhere.` };
    }
    if (this.p.cfg.autonomy?.protectAcceptance !== false) {
      const run = this.activeFor({ session });
      if (run && matchAny(rp, run.contract.protected || []) && role !== 'verifier' && this.p.actor.kind !== 'human') {
        return { decision: 'deny', reason: `${rp} is acceptance material for run ${run.id} (tests or verifier). The builder fixes behaviour, not the judge. If the test itself is wrong, record it: fw run block ${run.item} --reason "test is wrong because ..."` };
      }
    }
    return { decision: 'allow' };
  }

  // ---------- delegation and review ----------

  brief({ item, role = 'researcher', task, output, tools, boundary, doneWhen, budget } = {}) {
    const run = item ? this.activeFor({ item }) : null;
    const c = run?.contract || (item ? this.contract(item) : null);
    const lines = [
      `# Brief: ${role}${item ? ` for ${item}` : ''}`,
      `TASK       ${task || '(one sentence: what to find or build)'}`,
      `OUTPUT     ${output || (role === 'researcher' ? `findings appended with: fw run note ${item || '<item>'} "..." (sources, facts, open questions)` : 'the exact artefact the lead will merge')}`,
      `TOOLS      ${tools || (role === 'researcher' ? 'read, search, web; no edits' : role === 'reviewer' ? 'read the contract, the diff and the receipts; no edits' : 'edit within scope, run tests')}`,
      `BOUNDARY   ${boundary || (role === 'builder' ? `edit only ${(c?.scope || []).join(', ') || 'the leased area'}; never edit ${(c?.protected || []).join(', ') || 'acceptance tests'}` : 'do not edit files; do not repeat work listed in the run notes')}`,
      `DONE WHEN  ${doneWhen || (role === 'builder' ? `fw verify ${item} passes` : role === 'reviewer' ? `findings recorded and attested with fw attest ${item} review --role verifier` : 'the output exists and answers the task')}`,
      `BUDGET     ${budget || (c ? `${c.budget.minutes} min, stop and report when spent` : 'stop and report when stuck')}`,
    ];
    if (c) lines.push('', 'Contract goal: ' + c.goal, 'Acceptance:', ...c.acceptance.map((a) => `- ${a}`));
    const text = lines.join('\n');
    if (run) {
      const f = path.join(this.dir, run.id, 'briefs', `${Date.now()}-${role}.md`);
      atomicWrite(f, text + '\n');
    }
    return text;
  }

  reviewPack(id) {
    const run = this.activeFor({ item: id }) || this.list({ item: id })[0];
    const c = run?.contract || this.contract(id);
    const diff = this.git.diff(run?.base, c.scope.map((g) => g.replace(/\/\*\*.*$/, '').replace(/\*.*$/, '')).filter(Boolean));
    const receipts = (run?.attempts || []).slice(-2).map((a) => {
      try {
        return readJson(path.join(this.p.root, a.receipt));
      } catch {
        return null;
      }
    }).filter(Boolean);
    return [
      `# Review pack · ${id}${run ? ` · run ${run.id}` : ''}`,
      'You see only the contract, the diff and the receipts — not the builder\'s conversation. Judge the change against the contract.',
      '',
      '## Contract',
      `Goal: ${c.goal}`,
      ...c.acceptance.map((a) => `- ${a}`),
      c.inputDomain ? `Input domain: ${c.inputDomain}` : '',
      '',
      '## Receipts',
      ...(receipts.length ? receipts.map((r) => `- attempt ${r.attempt}: ${r.verdict} · ${r.results.map((x) => `\`${x.command}\` → ${x.exitCode}`).join(', ')}${r.integrity.acceptanceChangedSinceRunStart ? ' · ACCEPTANCE FILES CHANGED' : ''}`) : ['- none']),
      '',
      '## Diff',
      '```diff',
      diff || '(no diff available: not a git repository, or nothing changed)',
      '```',
      '',
      `Record findings with \`fw run note ${id} "..."\` and your verdict with \`fw attest ${id} review --role verifier\` (pass) or explain what blocks acceptance.`,
    ].filter((l) => l !== undefined).join('\n');
  }

  metrics() {
    const runs = this.list();
    const done = runs.filter((r) => r.state !== 'running');
    const accepted = runs.filter((r) => r.state === 'accepted');
    const minutes = accepted.map((r) => (Date.parse(r.ended) - Date.parse(r.started)) / 60000).sort((a, b) => a - b);
    return {
      runs: runs.length,
      running: runs.filter((r) => r.state === 'running').length,
      accepted: accepted.length,
      escalated: runs.filter((r) => r.state === 'escalated').length,
      abandoned: runs.filter((r) => r.state === 'abandoned').length,
      acceptanceRate: done.length ? Math.round((100 * accepted.length) / done.length) : null,
      attemptsPerAccepted: accepted.length ? Math.round((10 * accepted.reduce((s, r) => s + r.attempts.length, 0)) / accepted.length) / 10 : null,
      medianMinutes: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)]) : null,
      stopBlocks: runs.reduce((s, r) => s + (r.stopBlocks || 0), 0),
      byFormation: Object.fromEntries(FORMATION_ORDER.map((f) => [f, runs.filter((r) => r.formation === f).length])),
    };
  }
}

function normalizeTail(t) {
  return String(t || '').replace(/\d+(\.\d+)?\s*m?s\b/g, '').replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z?\b/g, '').replace(/0x[0-9a-f]+/gi, '').replace(/\s+/g, ' ').trim();
}

function summarizeFailure(receipt) {
  const bad = receipt.results.filter((r) => r.exitCode !== 0 || r.timedOut);
  if (receipt.integrity.acceptanceChangedSinceRunStart) return 'acceptance tests or verifier changed during the run';
  if (receipt.integrity.changedDuringVerification) return 'files changed while verification ran';
  return bad.map((r) => `\`${r.command}\` ${r.timedOut ? 'timed out' : `exited ${r.exitCode}`}`).join('; ');
}

export function globsOverlap(a, b) {
  const lit = (g) => g.split(/[*?{[]/)[0].replace(/\/$/, '');
  const la = lit(a);
  const lb = lit(b);
  return !la || !lb || la === lb || la.startsWith(lb + '/') || lb.startsWith(la + '/');
}

function runCommand(cmd, { cwd, logFile, timeoutSec }) {
  return new Promise((resolve) => {
    ensureDir(path.dirname(logFile));
    const out = fs.openSync(logFile, 'w');
    const t0 = Date.now();
    const child = spawn(cmd, { cwd, shell: true, stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env, CI: process.env.CI || '1', FW_VERIFY: '1' } });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }, timeoutSec * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.closeSync(out);
      const text = readText(logFile, '');
      resolve({ exitCode: code ?? -1, timedOut, ms: Date.now() - t0, logFile, logSha: sha256(text).slice(0, 16), tail: text.split(/\r?\n/).slice(-30).join('\n') });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      try {
        fs.closeSync(out);
      } catch {
        /* closed */
      }
      resolve({ exitCode: -1, timedOut, ms: Date.now() - t0, logFile, logSha: '', tail: e.message });
    });
  });
}

export { FORMATIONS };
