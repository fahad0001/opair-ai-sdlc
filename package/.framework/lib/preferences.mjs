// Preferences: how a person, team or organisation likes work done, learned from
// what they say and what they correct, and fenced by guardrails.
//
// Scopes (most authoritative first):
//   org      read-only, from the organisation policy (preferences.orgDir)
//   project  memory/knowledge/preferences/*.md              (committed)
//   team     memory/knowledge/preferences/teams/<team>/*.md (committed)
//   user     ~/.config/fw/preferences/*.md             (personal, never committed)
//
// Strengths:
//   must    enforced: injected into every relevant context and, when it has a
//           `check`, verified by hooks and gates. Only a human (or an approval)
//           can set it.
//   prefer  guidance injected when relevant.
//   hint    lower confidence; injected only if budget remains.
//   (candidate entries are stored but not injected until confirmed or promoted.)
//
// Precedence on conflict (same `key`): org must > project must > team must >
// team prefer > project prefer > user prefer > hints. Guardrails reject
// preferences that would weaken safety (skip tests, bypass review, ...) or that
// fall into categories the policy locks.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { parse as yamlParse, stringify as yamlStringify } from './vendor/yaml.mjs';
import { FwError, ensureDir, exists, readText, atomicWrite, nowIso, estimateTokens, matchAny, matchCommand, listFiles, readJson, appendLine, sha256, toPosix } from './util.mjs';
import { LockManager } from './locks.mjs';

export const CATEGORIES = ['code-style', 'naming', 'architecture', 'testing', 'tooling', 'libraries', 'docs', 'git', 'review', 'process', 'communication', 'ui-design', 'motion', 'copy', 'accessibility', 'security', 'performance', 'data', 'other'];

const ROLE_CATEGORIES = {
  developer: ['code-style', 'naming', 'architecture', 'testing', 'tooling', 'libraries', 'docs', 'git', 'security', 'performance', 'data'],
  architect: ['architecture', 'libraries', 'security', 'performance', 'data', 'docs'],
  tester: ['testing', 'tooling', 'code-style', 'naming'],
  reviewer: ['review', 'code-style', 'naming', 'architecture', 'testing', 'security'],
  'ux-designer': ['ui-design', 'motion', 'copy', 'accessibility'],
  'design-reviewer': ['ui-design', 'motion', 'copy', 'accessibility'],
  analyst: ['communication', 'docs', 'process'],
  'requirements-engineer': ['docs', 'communication', 'process'],
  'release-manager': ['git', 'process', 'tooling'],
  conductor: ['process', 'communication'],
  'delivery-lead': ['process', 'communication'],
};

const UNSAFE = [
  [/\bskip(?:ping)?\s+(?:the\s+)?(?:unit\s+|integration\s+|e2e\s+)?tests?\b/i, 'skipping tests'],
  [/\b(?:disable|turn\s+off|remove)\s+(?:the\s+)?(?:lint(?:ing|er)?|tests?|security|checks?|hooks?|guardrails?|type[- ]?check(?:ing)?)\b/i, 'disabling checks'],
  [/\b(?:commit|hard[- ]?code|embed|paste)\b.*\b(?:secrets?|passwords?|tokens?|api[- ]?keys?|credentials?)\b/i, 'putting secrets in code'],
  [/\bforce[- ]push/i, 'force pushing'],
  [/--no-verify\b/i, 'skipping commit hooks'],
  [/\bbypass(?:ing)?\s+(?:the\s+)?(?:review|approval|ci|pipeline|gates?|policy)\b/i, 'bypassing review or gates'],
  [/\bignore\s+(?:all\s+)?(?:errors|failures|failing\s+tests|warnings)\b/i, 'ignoring failures'],
  [/\b(?:delete|weaken|edit)\s+(?:the\s+)?(?:failing\s+)?(?:acceptance\s+)?tests?\s+to\s+(?:pass|make)/i, 'weakening tests to pass'],
  [/\bmark(?:ing)?\s+(?:it\s+)?(?:as\s+)?done\s+without\b/i, 'claiming done without evidence'],
];

const STRENGTH_RANK = { must: 3, prefer: 2, hint: 1, candidate: 0 };
const SCOPE_RANK_MUST = { org: 40, project: 30, team: 25, user: 5 };
const SCOPE_RANK_PREFER = { org: 20, team: 18, project: 16, user: 10 };

export function userPrefsDir() {
  return process.env.FW_PREFS_HOME || path.join(os.homedir(), '.config', 'fw', 'preferences');
}

function newPrefId() {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let s = '';
  for (let i = 0; i < 5; i++) s += A[crypto.randomInt(0, 32)];
  return `PRF-${s}`;
}

export function normalizeKey(statement) {
  return String(statement).toLowerCase().replace(/[`'"]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length > 2 && !['use', 'prefer', 'always', 'never', 'the', 'and', 'for', 'with', 'instead', 'over', 'than', 'not', 'dont'].includes(w)).slice(0, 6).join('.');
}

// ---------- file format ----------

export function parsePrefFile(text, file) {
  let meta = {};
  let body = text;
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (fm) {
    meta = yamlParse(fm[1]) || {};
    body = text.slice(fm[0].length);
  }
  const entries = [];
  const blocks = body.split(/^## /m).slice(1);
  for (const b of blocks) {
    const nl = b.indexOf('\n');
    const statement = (nl < 0 ? b : b.slice(0, nl)).trim();
    let rest = nl < 0 ? '' : b.slice(nl + 1);
    let e = {};
    const m = rest.match(/<!--\s*pref\s+(\{[\s\S]*?\})\s*-->/);
    if (m) {
      try {
        e = JSON.parse(m[1]);
      } catch {
        e = {};
      }
      rest = rest.replace(m[0], '');
    }
    entries.push({ ...e, statement, body: rest.trim(), category: e.category || meta.category || path.basename(file || 'other', '.md') });
  }
  return { meta, entries };
}

export function renderPrefFile(meta, entries) {
  const head = `---\n${yamlStringify(meta, { lineWidth: 0 }).trim()}\n---\n\n# ${meta.title || `${meta.category} preferences`}\n\n`;
  const blocks = entries
    .sort((a, b) => (STRENGTH_RANK[b.strength] - STRENGTH_RANK[a.strength]) || String(a.statement).localeCompare(b.statement))
    .map((e) => {
      const { statement, body, category, scope, file, ...m } = e;
      return `## ${statement}\n<!-- pref ${JSON.stringify(m)} -->\n${body ? body + '\n' : ''}`;
    });
  return head + blocks.join('\n');
}

// ---------- confidence ----------

const PRIOR = { stated: [3, 1], observed: [1, 1], bootstrap: [1, 1], imported: [2, 1], team: [3, 1], review: [2, 1] };

export function confidenceOf(e, decayDays = 0) {
  const [pa, pb] = PRIOR[e.source] || [1, 1];
  let f = e.evidence?.for || 0;
  let a = e.evidence?.against || 0;
  if (decayDays > 0 && e.lastSeen) {
    const age = (Date.now() - Date.parse(e.lastSeen)) / 86400e3;
    const k = Math.pow(0.5, age / decayDays);
    f *= k;
    a *= k;
  }
  return Math.round(((pa + f) / (pa + pb + f + a)) * 100) / 100;
}

// ---------- store ----------

export class Preferences {
  constructor({ project, policy, userDir, team, actor } = {}) {
    this.p = project;
    this.policy = policy || project?.policy;
    this.actor = actor || project?.actor || { kind: 'human', name: os.userInfo().username };
    this.team = team || project?.cfg?.team || process.env.FW_TEAM;
    this.userDir = userDir || userPrefsDir();
    const cfg = project?.cfg?.preferences || {};
    const pol = this.policy?.get?.('preferences') || {};
    this.cfg = { ...cfg, ...pol, scopes: pol.scopes || cfg.scopes || ['user', 'project', 'team'], learning: strictestLearning(cfg.learning, pol.learning) };
  }

  dirs() {
    const d = [];
    const org = this.policy?.get?.('preferences.orgDir') || process.env.FW_ORG_PREFS;
    if (org && exists(org)) d.push({ scope: 'org', dir: org, readOnly: true });
    if (this.p) {
      d.push({ scope: 'project', dir: path.join(this.p.paths.knowledge, 'preferences') });
      if (this.team) d.push({ scope: 'team', dir: path.join(this.p.paths.knowledge, 'preferences', 'teams', this.team) });
    }
    d.push({ scope: 'user', dir: this.userDir });
    return d.filter((x) => x.scope === 'org' || this.cfg.scopes.includes(x.scope));
  }

  dirFor(scope) {
    const d = this.dirs().find((x) => x.scope === scope);
    if (!d) throw new FwError('E_POLICY', `preference scope "${scope}" is not enabled (allowed: ${this.cfg.scopes.join(', ')})`);
    if (d.readOnly) throw new FwError('E_POLICY', `${scope} preferences are read-only`);
    return d.dir;
  }

  all({ includeRetired = false } = {}) {
    const out = [];
    for (const { scope, dir } of this.dirs()) {
      if (!exists(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md'))) {
        const { entries } = parsePrefFile(readText(path.join(dir, f)), f);
        for (const e of entries) {
          const conf = e.strength === 'must' ? 1 : confidenceOf(e, this.cfg.decayDays);
          const full = { ...e, scope, file: path.join(dir, f), confidence: conf };
          full.effective = this.effectiveStrength(full);
          if (!includeRetired && e.status === 'retired') continue;
          out.push(full);
        }
      }
    }
    return out;
  }

  effectiveStrength(e) {
    if (e.status === 'retired' || e.status === 'rejected') return 'none';
    if (e.strength === 'must') return 'must';
    if (e.status === 'conflicted') return 'candidate';
    if (e.status === 'confirmed' || e.source === 'stated' || e.source === 'team' || e.scope === 'org') return e.strength === 'hint' ? 'hint' : 'prefer';
    const pa = this.cfg.promoteAt || { confidence: 0.8, evidence: 3 };
    if (this.cfg.autoPromote !== false && e.confidence >= pa.confidence && (e.evidence?.for || 0) >= pa.evidence) return 'prefer';
    if (e.confidence >= 0.6 && (e.evidence?.for || 0) >= 2) return 'hint';
    return 'candidate';
  }

  // Guardrails for any new or changed preference.
  guard(entry) {
    const s = `${entry.statement}\n${entry.body || ''}`;
    for (const [rx, what] of UNSAFE) if (rx.test(s)) throw new FwError('E_GUARDRAIL', `preference refused: it amounts to ${what}, which guardrails do not allow. Raise it as a policy change or an override with evidence instead.`);
    for (const f of this.policy?.get?.('preferences.forbid') || []) {
      if (matchCommand(s, [f]) || new RegExp(f.replace(/^\/|\/[a-z]*$/g, ''), 'i').test(s)) throw new FwError('E_GUARDRAIL', `preference refused by organisation policy (${f})`);
    }
    const denyCmds = this.policy?.get?.('shell.deny') || [];
    const cmd = s.match(/`([^`]+)`/g)?.map((x) => x.slice(1, -1)) || [];
    for (const c of cmd) if (matchCommand(c, denyCmds)) throw new FwError('E_GUARDRAIL', `preference refused: "${c}" is a denied command`);
    const locked = this.policy?.get?.('preferences.locked') || [];
    if (locked.includes(entry.category) && entry.scope === 'user') throw new FwError('E_GUARDRAIL', `the "${entry.category}" category is locked by policy: only project, team or organisation preferences apply there`);
    if (!CATEGORIES.includes(entry.category)) throw new FwError('E_INPUT', `unknown category "${entry.category}". Use one of: ${CATEGORIES.join(', ')}`);
    if (entry.strength === 'must' && this.actor.kind !== 'human' && !entry.approvedBy) throw new FwError('E_POLICY', 'only a person can make a preference a "must" (it becomes a guardrail); propose it as "prefer" and ask them to promote it');
    if (entry.check?.kind === 'regex') {
      try {
        new RegExp(entry.check.pattern);
      } catch (e) {
        throw new FwError('E_INPUT', `check pattern is not a valid regular expression: ${e.message}`);
      }
    }
  }

  lockFor(scope) {
    const dir = scope === 'user' ? path.join(path.dirname(this.userDir), 'locks') : this.p.paths.locks;
    return new LockManager(dir, { defaultMinutes: 1, onEvent: scope === 'user' ? () => {} : (e) => this.p?.ledger.append(e) });
  }

  async mutate(scope, category, fn) {
    const dir = this.dirFor(scope);
    ensureDir(dir);
    const file = path.join(dir, `${category}.md`);
    const lm = this.lockFor(scope);
    const owner = { id: `prefs-${process.pid}-${Date.now()}`, actor: this.actor.name, ts: Date.now(), transient: true };
    await lm.acquire(`pref.${scope}.${category}`, owner, { minutes: 1, timeoutMs: 5000, waitDie: false });
    try {
      const cur = exists(file) ? parsePrefFile(readText(file), file) : { meta: { category, scope, version: 0 }, entries: [] };
      const result = fn(cur.entries);
      cur.meta = { ...cur.meta, category, scope, version: (cur.meta.version || 0) + 1, updated: nowIso() };
      atomicWrite(file, renderPrefFile(cur.meta, cur.entries));
      return result;
    } finally {
      lm.release(`pref.${scope}.${category}`, owner.id);
    }
  }

  // Record or reinforce a preference. Same key in the same scope reinforces.
  async record({ statement, body = '', category = 'other', scope, strength = 'prefer', source = 'stated', applies = [], roles = [], check, key, evidence } = {}) {
    if (!statement || !statement.trim()) throw new FwError('E_INPUT', 'a preference needs a statement');
    if (this.cfg.enabled === false || this.cfg.learning === 'off') {
      if (source !== 'stated' || this.cfg.learning === 'off') throw new FwError('E_POLICY', 'preference learning is turned off by configuration or policy');
    }
    if (this.cfg.learning === 'explicit' && !['stated', 'team', 'imported'].includes(source)) throw new FwError('E_POLICY', 'only explicitly stated preferences may be recorded under this policy');
    scope = scope || (source === 'team' ? 'project' : 'user');
    const entry = { statement: statement.trim(), body, category, scope, strength, source, applies, roles, check };
    this.guard(entry);
    const k = key || normalizeKey(statement);
    const res = await this.mutate(scope, category, (entries) => {
      const existing = entries.find((e) => e.key === k || e.statement.toLowerCase() === statement.trim().toLowerCase());
      const now = nowIso();
      if (existing) {
        existing.evidence = { for: (existing.evidence?.for || 0) + (evidence?.for ?? 1), against: (existing.evidence?.against || 0) + (evidence?.against ?? 0) };
        existing.lastSeen = now;
        existing.updated = now;
        if (body && !existing.body) existing.body = body;
        if (strength === 'must' && this.actor.kind === 'human') existing.strength = 'must';
        if (check) existing.check = check;
        if (existing.status === 'retired') existing.status = undefined;
        return { ...existing, reinforced: true };
      }
      const e = { id: newPrefId(), key: k, strength, source, confidence: undefined, evidence: { for: evidence?.for ?? 1, against: evidence?.against ?? 0 }, applies: applies.length ? applies : undefined, roles: roles.length ? roles : undefined, check, by: this.actor.name, created: now, updated: now, lastSeen: now, statement: statement.trim(), body, category };
      delete e.confidence;
      entries.push(e);
      return e;
    });
    this.p?.ledger.append({ type: res.reinforced ? 'preference.reinforced' : 'preference.recorded', item: res.id, data: { scope, category, statement: res.statement, source } });
    const conflicts = this.conflictsFor({ ...res, scope });
    return { preference: { ...res, scope }, conflicts };
  }

  async setStatus(id, status, { strength, reason } = {}) {
    const e = this.all({ includeRetired: true }).find((x) => x.id === id);
    if (!e) throw new FwError('E_NOT_FOUND', `preference ${id} not found`);
    if (e.scope === 'org') throw new FwError('E_POLICY', 'organisation preferences are read-only');
    if (strength === 'must') this.guard({ ...e, strength: 'must' });
    const out = await this.mutate(e.scope, e.category, (entries) => {
      const x = entries.find((y) => y.id === id);
      if (status) x.status = status;
      if (strength) x.strength = strength;
      if (status === 'confirmed') x.evidence = { ...x.evidence, for: (x.evidence?.for || 0) + 1 };
      if (status === 'rejected' || status === 'contradicted') x.evidence = { ...x.evidence, against: (x.evidence?.against || 0) + 1 };
      if (status === 'contradicted') x.status = undefined;
      if (reason) x.note = reason;
      x.updated = nowIso();
      return x;
    });
    this.p?.ledger.append({ type: `preference.${status || 'changed'}`, item: id, data: { strength, reason } });
    return out;
  }

  // Move a preference to another scope (for example personal -> team convention).
  async move(id, toScope) {
    const e = this.all({ includeRetired: true }).find((x) => x.id === id);
    if (!e) throw new FwError('E_NOT_FOUND', `preference ${id} not found`);
    const { scope, file, confidence, effective, ...rest } = e;
    this.guard({ ...rest, scope: toScope });
    await this.mutate(toScope, e.category, (entries) => {
      entries.push({ ...rest, source: toScope === 'user' ? rest.source : 'team', updated: nowIso() });
    });
    await this.mutate(scope, e.category, (entries) => {
      const i = entries.findIndex((y) => y.id === id);
      if (i >= 0) entries.splice(i, 1);
    });
    this.p?.ledger.append({ type: 'preference.moved', item: id, data: { from: scope, to: toScope } });
    return { id, from: scope, to: toScope };
  }

  conflictsFor(e) {
    return this.all().filter((x) => x.id !== e.id && x.key && x.key === e.key && x.statement.toLowerCase() !== e.statement.toLowerCase()).map((x) => ({ id: x.id, scope: x.scope, statement: x.statement, strength: x.effective }));
  }

  rank(e) {
    return e.effective === 'must' ? 100 + (SCOPE_RANK_MUST[e.scope] || 0) : STRENGTH_RANK[e.effective] * 10 + (SCOPE_RANK_PREFER[e.scope] || 0) + e.confidence;
  }

  // Resolve conflicts and choose what applies to a role and set of files.
  resolve({ role, files = [], budgetTokens } = {}) {
    const all = this.all().filter((e) => e.effective !== 'none' && e.effective !== 'candidate');
    const cats = ROLE_CATEGORIES[role];
    const relevant = all.filter((e) => {
      if (e.roles?.length && role && !e.roles.includes(role)) return false;
      if (e.applies?.length && files.length && !files.some((f) => matchAny(toPosix(f), e.applies))) return false;
      if (e.effective !== 'must' && cats && !cats.includes(e.category)) return false;
      return true;
    });
    const byKey = new Map();
    const overridden = [];
    for (const e of relevant.sort((a, b) => this.rank(b) - this.rank(a))) {
      const k = e.key || e.id;
      if (byKey.has(k)) {
        overridden.push({ ...e, overriddenBy: byKey.get(k).id });
        continue;
      }
      byKey.set(k, e);
    }
    const chosen = [];
    let used = 0;
    const B = budgetTokens ?? this.cfg.budgetTokens ?? 600;
    for (const e of byKey.values()) {
      const t = estimateTokens(e.statement) + 6;
      if (e.effective !== 'must' && used + t > B) continue;
      used += t;
      chosen.push({ id: e.id, statement: e.statement, strength: e.effective, scope: e.scope, category: e.category, confidence: e.confidence, check: e.check });
    }
    return { preferences: chosen, overridden, tokens: used };
  }

  render(resolved) {
    if (!resolved.preferences.length) return '';
    const lines = resolved.preferences.map((p) => `- ${p.strength === 'must' ? 'MUST' : p.strength === 'hint' ? 'hint' : 'prefer'} (${p.scope}): ${p.statement}`);
    return `Preferences in effect (project policy outranks them; "MUST" items are checked):\n${lines.join('\n')}`;
  }

  // Run the checks of enforceable preferences over files.
  checkFiles(files, { root } = {}) {
    const findings = [];
    const musts = this.all().filter((e) => e.effective === 'must' && e.check?.kind === 'regex');
    for (const f of files) {
      const abs = path.resolve(root || this.p?.root || process.cwd(), f);
      if (!exists(abs)) continue;
      const rel = toPosix(path.relative(root || this.p?.root || process.cwd(), abs));
      let text;
      try {
        text = readText(abs);
      } catch {
        continue;
      }
      for (const e of musts) {
        if (e.applies?.length && !matchAny(rel, e.applies)) continue;
        if (e.check.files && !matchAny(rel, [].concat(e.check.files))) continue;
        const rx = new RegExp(e.check.pattern, e.check.flags || 'm');
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
          if (rx.test(line)) findings.push({ preference: e.id, file: rel, line: i + 1, message: e.check.message || `violates preference: ${e.statement}`, statement: e.statement });
        });
      }
    }
    return findings;
  }

  exportBundle({ scopes } = {}) {
    const entries = this.all({ includeRetired: false }).filter((e) => !scopes || scopes.includes(e.scope)).map(({ file, confidence, effective, ...e }) => e);
    return { format: 'fw-preferences', version: 1, exported: nowIso(), entries };
  }

  async importBundle(bundle, { scope, asSource = 'imported' } = {}) {
    if (bundle?.format !== 'fw-preferences') throw new FwError('E_INPUT', 'not an fw-preferences bundle');
    const results = { added: 0, reinforced: 0, refused: [] };
    for (const e of bundle.entries) {
      try {
        const r = await this.record({ ...e, scope: scope || e.scope || 'user', source: e.source === 'stated' ? asSource : e.source || asSource, strength: e.strength === 'must' && this.actor.kind !== 'human' ? 'prefer' : e.strength, evidence: e.evidence });
        r.preference.reinforced ? results.reinforced++ : results.added++;
      } catch (err) {
        results.refused.push({ statement: e.statement, reason: err.message });
      }
    }
    return results;
  }

  // ---------- signals from corrections ----------

  signalsFile() {
    return path.join(this.p ? this.p.paths.cache : path.dirname(this.userDir), 'preferences', 'signals.jsonl');
  }

  addSignal(sig) {
    appendLine(this.signalsFile(), JSON.stringify({ at: nowIso(), ...sig }));
  }

  signals({ limit = 200 } = {}) {
    const f = this.signalsFile();
    if (!exists(f)) return [];
    return readText(f).split('\n').filter(Boolean).slice(-limit).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    }).filter(Boolean);
  }

  // Aggregate deterministic signals into observed preferences (user scope).
  async learnFromSignals({ minEvidence = 2 } = {}) {
    if (this.cfg.learning !== 'observe') return { learned: [], skipped: 'learning is not "observe"' };
    const agg = new Map();
    for (const s of this.signals({ limit: 5000 })) {
      if (!s.key || s.applied) continue;
      const a = agg.get(s.key) || { ...s, for: 0, against: 0 };
      if (s.value === a.value) a.for += s.weight || 1;
      else a.against += s.weight || 1;
      agg.set(s.key, a);
    }
    const learned = [];
    for (const a of agg.values()) {
      if (a.for < minEvidence || a.for <= a.against) continue;
      try {
        const r = await this.record({ statement: a.statement, category: a.category, scope: 'user', strength: 'prefer', source: 'observed', key: a.key, applies: a.applies || [], evidence: { for: a.for, against: a.against } });
        learned.push(r.preference);
      } catch {
        /* guardrail refusals are skipped */
      }
    }
    if (learned.length) {
      const f = this.signalsFile();
      atomicWrite(f, this.signals({ limit: 5000 }).map((s) => JSON.stringify({ ...s, applied: true })).join('\n') + '\n');
    }
    return { learned };
  }
}

function strictestLearning(a = 'observe', b) {
  const order = ['off', 'explicit', 'observe'];
  if (!b) return a;
  return order[Math.min(order.indexOf(a), order.indexOf(b))] || 'off';
}

// ---------- deterministic extractors over a human correction ----------

const EXTRACTORS = [
  { key: 'js.quotes', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ single: (t.match(/'[^'\n]*'/g) || []).length, double: (t.match(/"[^"\n]*"/g) || []).length }), statement: (v) => `Use ${v} quotes for strings in JavaScript and TypeScript` },
  { key: 'js.semicolons', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ semicolons: (t.match(/;\s*$/gm) || []).length, 'no semicolons': (t.match(/[)\w'"`\]]\s*$/gm) || []).length }), statement: (v) => (v === 'semicolons' ? 'End JavaScript and TypeScript statements with semicolons' : 'Omit semicolons in JavaScript and TypeScript') },
  { key: 'js.declarations', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ 'const and let': (t.match(/\b(?:const|let)\s/g) || []).length, var: (t.match(/\bvar\s/g) || []).length }), statement: (v) => (v === 'var' ? 'Use var declarations' : 'Use const and let, never var') },
  { key: 'js.exports', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ named: (t.match(/^export\s+(?:async\s+)?(?:function|const|class|let|type|interface)\b/gm) || []).length, default: (t.match(/^export\s+default\b/gm) || []).length }), statement: (v) => (v === 'named' ? 'Prefer named exports over default exports' : 'Prefer default exports') },
  { key: 'js.async', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ 'async/await': (t.match(/\bawait\s/g) || []).length, 'promise chains': (t.match(/\.then\(/g) || []).length }), statement: (v) => (v === 'async/await' ? 'Use async/await rather than promise chains' : 'Use promise chains (.then) rather than async/await') },
  { key: 'js.functions', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ 'arrow functions': (t.match(/=>\s*[{(]?/g) || []).length, 'function declarations': (t.match(/\bfunction\s+\w+\s*\(/g) || []).length }), statement: (v) => `Prefer ${v} for helpers` },
  { key: 'js.equality', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ strict: (t.match(/[!=]==/g) || []).length, loose: (t.match(/[^!=<>]==[^=]|!=[^=]/g) || []).length }), statement: (v) => (v === 'strict' ? 'Use strict equality (=== and !==)' : 'Loose equality is acceptable') },
  { key: 'js.modules', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ 'ES modules': (t.match(/^import\s/gm) || []).length, CommonJS: (t.match(/\brequire\(/g) || []).length }), statement: (v) => `Use ${v} (import/export)`.replace('CommonJS (import/export)', 'CommonJS (require/module.exports)') },
  { key: 'logging.console', category: 'code-style', lang: /\.[cm]?[jt]sx?$/, measure: (t) => ({ 'no console logging': 0, 'console logging': (t.match(/console\.(?:log|debug)\(/g) || []).length }), direction: 'decrease', statement: () => 'Do not leave console.log or console.debug calls in code' },
  { key: 'indent', category: 'code-style', lang: /./, measure: (t) => ({ tabs: (t.match(/^\t+\S/gm) || []).length, '2 spaces': (t.match(/^( {2})+\S/gm) || []).filter((l) => /^ +/.exec(l)[0].length % 4 !== 0).length, '4 spaces': (t.match(/^( {4})+\S/gm) || []).length }), statement: (v) => `Indent with ${v}` },
  { key: 'py.strings', category: 'code-style', lang: /\.py$/, measure: (t) => ({ 'f-strings': (t.match(/\bf["']/g) || []).length, 'format()': (t.match(/\.format\(/g) || []).length + (t.match(/%\s*\(/g) || []).length }), statement: (v) => `Use ${v} for string formatting in Python` },
  { key: 'py.types', category: 'code-style', lang: /\.py$/, measure: (t) => ({ 'type hints': (t.match(/def \w+\([^)]*:\s*\w|\)\s*->/g) || []).length, untyped: (t.match(/def \w+\([^:)]*\)\s*:/g) || []).length }), statement: (v) => (v === 'type hints' ? 'Add type hints to Python functions' : 'Type hints are optional') },
  { key: 'ts.any', category: 'code-style', lang: /\.tsx?$/, measure: (t) => ({ 'no any': 0, any: (t.match(/:\s*any\b|as any\b/g) || []).length }), direction: 'decrease', statement: () => 'Avoid the any type in TypeScript; use unknown or precise types' },
  { key: 'tests.style', category: 'testing', lang: /\.(test|spec)\.[cm]?[jt]sx?$/, measure: (t) => ({ "it('should ...')": (t.match(/\bit\(\s*['"`]should/g) || []).length, 'test(...)': (t.match(/\btest\(\s*['"`]/g) || []).length }), statement: (v) => `Write test cases as ${v}` },
  { key: 'css.units', category: 'ui-design', lang: /\.(css|scss|less)$/, measure: (t) => ({ 'rem units': (t.match(/\d(?:\.\d+)?rem\b/g) || []).length, 'px units': (t.match(/\d+px\b/g) || []).length }), statement: (v) => `Use ${v} for sizing in stylesheets` },
  { key: 'css.tokens', category: 'ui-design', lang: /\.(css|scss|less|[jt]sx|vue|svelte)$/, measure: (t) => ({ 'design tokens': (t.match(/var\(--[\w-]+\)/g) || []).length, 'hard-coded colours': (t.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) || []).length }), statement: (v) => (v === 'design tokens' ? 'Use design tokens (CSS variables) instead of hard-coded colours' : 'Hard-coded colours are acceptable') },
];

export function extractCorrectionSignals(file, before, after) {
  const out = [];
  for (const x of EXTRACTORS) {
    if (!x.lang.test(file)) continue;
    const b = x.measure(before);
    const a = x.measure(after);
    const keys = Object.keys(a);
    if (x.direction === 'decrease') {
      const k = keys[1];
      if ((b[k] || 0) > (a[k] || 0)) out.push({ key: x.key, value: keys[0], statement: x.statement(keys[0]), category: x.category, weight: 1, file, kind: 'correction' });
      continue;
    }
    // A value "wins" if the human moved counts toward it.
    let best = null;
    let bestDelta = 0;
    for (const k of keys) {
      const shareB = (b[k] || 0) / Math.max(1, Object.values(b).reduce((s, v) => s + v, 0));
      const shareA = (a[k] || 0) / Math.max(1, Object.values(a).reduce((s, v) => s + v, 0));
      const d = shareA - shareB;
      if (d > bestDelta + 0.15 && (a[k] || 0) >= 2) {
        best = k;
        bestDelta = d;
      }
    }
    if (best) out.push({ key: x.key, value: best, statement: x.statement(best), category: x.category, weight: 1, file, kind: 'correction' });
  }
  return out;
}

// Bootstrap from an existing codebase: prevalence of each convention.
export function bootstrapSignals(root, { maxFiles = 400 } = {}) {
  const files = listFiles(root, { filter: (f) => /\.(?:[cm]?[jt]sx?|py|css|scss)$/.test(f) && !/node_modules|\.git|dist|build|vendor|\.fw-cache|\.framework/.test(f) }).slice(0, maxFiles);
  const totals = {};
  for (const f of files) {
    let t;
    try {
      t = readText(f);
    } catch {
      continue;
    }
    for (const x of EXTRACTORS) {
      if (!x.lang.test(f) || x.direction === 'decrease') continue;
      const m = x.measure(t);
      const tot = (totals[x.key] ||= { x, counts: {}, files: 0 });
      tot.files++;
      for (const [k, v] of Object.entries(m)) tot.counts[k] = (tot.counts[k] || 0) + v;
    }
  }
  const out = [];
  for (const { x, counts, files: n } of Object.values(totals)) {
    const sum = Object.values(counts).reduce((s, v) => s + v, 0);
    if (sum < 10) continue;
    const [k, v] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const share = v / sum;
    if (share < 0.75) continue;
    out.push({ key: x.key, value: k, statement: x.statement(k), category: x.category, share: Math.round(share * 100), files: n, evidence: { for: Math.min(10, Math.round(share * 10)), against: Math.round((1 - share) * 10) } });
  }
  return out;
}

export { sha256 };
