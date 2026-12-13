// Lifecycle gates: declarative checks, approvals, attestations, overrides, evidence.
//
// A transition `from -> to` may name a gate. A gate is a list of checks. The
// transition happens only when every error-severity check passes, is
// overridden (with recorded reason and evidence, if policy allows), and the
// required approvals are present.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { findTransition, lifecycleFor } from './profiles.mjs';
import { isPlaceholder, sectionDefs } from './schema.mjs';
import { subItems, contentHash } from './item.mjs';
import { foldPublished, projectionCheck } from './projections.mjs';
import { FwError, nowIso, exists, matchAny } from './util.mjs';

const DUR = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 };
function getPath(obj, p) {
  return String(p).split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}
function contentHashOf(item) {
  return contentHash(item);
}
export const AGENT_ROLES = ['conductor', 'business-analyst', 'requirements-engineer', 'architect', 'developer', 'verifier', 'ux-prototyper', 'log-reader', 'lint-fixer', 'test-tagger', 'tracker-writer', 'learning-extractor', 'researcher', 'design-critic'];
export function ownerOf(item) {
  const o = item?.fields?.owner;
  if (!o) return null;
  return typeof o === 'string' ? o : o.human || o.name || null;
}
function parseDuration(s) {
  const m = String(s || '').match(/^(\d+)([mhdw])$/);
  return m ? Number(m[1]) * DUR[m[2]] : null;
}

const AMBIGUOUS = ['appropriate', 'as needed', 'user-friendly', 'fast', 'quickly', 'easy', 'easily', 'flexible', 'robust', 'efficient', 'adequate', 'etc', 'and/or', 'some', 'several', 'normally', 'if possible', 'as appropriate', 'state-of-the-art', 'seamless', 'intuitive', 'minimal', 'maximize', 'minimize', 'support', 'tbd'];

export class Gates {
  constructor(project) {
    this.p = project;
  }

  gateDef(name) {
    const g = this.p.way.gates[name];
    if (!g) throw new FwError('E_PROFILE', `gate "${name}" is not defined in the way of working`);
    return g;
  }

  // Evaluate a gate for an item; does not change anything.
  evaluate(itemOrId, gateName, { transition } = {}) {
    const store = this.p.store;
    const item0 = typeof itemOrId === 'string' ? store.get(itemOrId) : itemOrId;
    const item = this.withRecord(item0);
    const gate = this.gateDef(gateName);
    const overrides = (item.fields.overrides || []).filter((o) => o.gate === gateName && (!o.expires || Date.parse(o.expires) > Date.now()));
    const checks = [];
    for (const [i, c] of (gate.checks || []).entries()) {
      const id = c.id || `${c.kind}${c.rel ? ':' + c.rel : ''}${c.field ? ':' + c.field : ''}${i ? '#' + i : ''}`;
      let r;
      try {
        r = this.runCheck(item, c);
      } catch (e) {
        r = { passed: false, message: `check failed to run: ${e.message}` };
      }
      const ov = overrides.find((o) => o.check === id);
      checks.push({ id, kind: c.kind, title: c.title, severity: c.severity || 'error', passed: r.passed, message: r.message, details: r.details, overridden: !r.passed && ov ? { by: ov.by, reason: ov.reason, evidence: ov.evidence, at: ov.at } : undefined });
    }
    const approvalReq = this.approvalRequirement(item, gateName, transition);
    const approvals = (item.fields.approvals || []).filter((a) => a.gate === gateName && (!approvalReq.sinceVersion || a.version >= approvalReq.sinceVersion));
    const ownerTeam = approvalReq.ownerTeam;
    const teamsOf = (name) => this.p.cfg.people?.[name]?.teams || [];
    const owner = ownerOf(item);
    const validApprovals = approvals.filter((a) => (!approvalReq.roles?.length || approvalReq.roles.includes(a.role)) && (a.role !== 'owner' || (a.by === owner && a.actor !== 'agent')) && (!approvalReq.separation || a.by !== item.fields.author) && (!ownerTeam || a.actor === 'agent' || teamsOf(a.by).includes(ownerTeam)));
    const approvalOk = !approvalReq.count || validApprovals.length >= approvalReq.count;
    const blocking = checks.filter((c) => c.severity === 'error' && !c.passed && !c.overridden);
    return {
      item: item.id,
      gate: gateName,
      title: gate.title || gateName,
      passed: blocking.length === 0 && approvalOk,
      checks,
      approvals: { required: approvalReq, have: validApprovals, ok: approvalOk },
      blocking: blocking.map((c) => c.id).concat(approvalOk ? [] : ['approval']),
    };
  }

  // Approvals, attestations, overrides and evidence are ledger records (L2),
  // never fields an agent can type. This folds them onto a copy of the item.
  withRecord(item) {
    const events = this.p.ledger.readItem(item.id);
    const approvals = [];
    const overrides = [];
    const evidence = [];
    for (const e of events) {
      const d = e.data || {};
      if (e.type === 'gate.approved' || e.type === 'gate.attested') approvals.push({ kind: e.type === 'gate.attested' ? 'attest' : 'approval', gate: d.gate, topic: d.topic, role: d.role, by: e.actor?.name, actor: e.actor?.kind, at: e.ts, version: e.version ?? d.version, comment: d.comment, verdict: d.verdict });
      else if (e.type === 'gate.override') overrides.push({ gate: d.gate, check: d.check, by: e.actor?.name, actor: e.actor?.kind, reason: d.reason, risk: d.risk, evidence: d.evidence, followUp: d.followUp, expires: d.expires, at: e.ts, version: e.version });
      else if (e.type === 'gate.override.revoked') {
        for (const o of overrides) if (o.gate === d.gate && o.check === d.check) o.expires = e.ts;
      } else if (e.type === 'evidence.added') evidence.push({ ...d, at: e.ts, by: e.actor?.name, version: e.version });
    }
    const published = foldPublished(events);
    const fields = { ...item.fields, approvals: [...(item.fields.approvals || []), ...approvals], overrides: [...(item.fields.overrides || []), ...overrides], evidence: [...(item.fields.evidence || []), ...evidence], published: { ...(item.fields.published || {}), ...published } };
    return { ...item, fields };
  }

  approvalRequirement(item, gateName, transition) {
    const team = this.p.way.team || {};
    const fromTeam = team.approvals?.[gateName] || team.approvals?.['*'];
    const fromTransition = transition?.approve ? { roles: [].concat(transition.approve), count: transition.approvals || 1 } : null;
    const fromGate = this.p.way.gates[gateName]?.approve ? { roles: [].concat(this.p.way.gates[gateName].approve), count: this.p.way.gates[gateName].approvals || 1 } : null;
    const req = { ...(fromGate || {}), ...(fromTransition || {}), ...(fromTeam || {}) };
    if (team.approvals === false || team.approvalsDisabled) return { count: 0 };
    const sod = this.p.policy.get('approvals.separationOfDuties');
    req.separation = sod ?? team.separationOfDuties ?? false;
    // Several teams: approvals must come from the team that owns the item's component.
    if (team.ownership?.crossTeamChanges === 'owner-approval' && req.count) {
      const comp = item.fields.component && this.p.cfg.components?.[item.fields.component];
      const owner = item.fields.team || comp?.team;
      if (owner && Object.keys(this.p.cfg.people || {}).length) req.ownerTeam = owner;
    }
    if (req.roles && !req.count) req.count = 1;
    return req;
  }

  runCheck(item, c) {
    const store = this.p.store;
    const idx = this.p.index.ensure();
    switch (c.kind) {
      case 'sections': {
        const req = c.require || sectionDefs(this.p.way, item.type).filter((s) => s.required).map((s) => s.name);
        const missing = req.filter((s) => isPlaceholder(item.sections[s]));
        return { passed: !missing.length, message: missing.length ? `missing or placeholder sections: ${missing.join(', ')}` : 'required sections present' };
      }
      case 'fields': {
        const missing = (c.require || []).filter((f) => item.fields[f] == null || item.fields[f] === '');
        return { passed: !missing.length, message: missing.length ? `missing fields: ${missing.join(', ')}` : 'required fields present' };
      }
      case 'field': {
        const v = item.fields[c.field];
        const ok = c.in ? c.in.includes(v) : c.equals !== undefined ? v === c.equals : v != null && v !== '';
        return { passed: ok, message: ok ? `${c.field} = ${v}` : `${c.field} is ${v ?? 'empty'}${c.in ? `; needs one of ${c.in.join(', ')}` : ''}` };
      }
      case 'links': {
        const dir = c.direction || 'out';
        let targets = dir === 'out' ? item.links[c.rel] || [] : (idx.inbound.get(item.id) || []).filter((l) => l.rel === c.rel).map((l) => l.from);
        if (c.to) targets = targets.filter((t) => !idx.get(t) || c.to.includes(idx.get(t).type));
        const min = c.min ?? 1;
        if (targets.length < min) return { passed: false, message: `needs at least ${min} "${c.rel}" link${min > 1 ? 's' : ''} (${dir === 'out' ? 'from' : 'to'} this item${c.to ? ` with ${c.to.join('/')}` : ''}); has ${targets.length}` };
        if (c.max != null && targets.length > c.max) return { passed: false, message: `at most ${c.max} "${c.rel}" links allowed; has ${targets.length}` };
        if (c.targetState) {
          const bad = targets.filter((t) => {
            const r = idx.get(t) || (String(t).includes(':') ? this.p.federation?.record(t) : null);
            return !r || !c.targetState.includes(r.state);
          });
          if (bad.length) return { passed: false, message: `linked items not yet ${c.targetState.join('/')}: ${bad.join(', ')}`, details: { bad } };
        }
        return { passed: true, message: `${targets.length} "${c.rel}" link(s)` };
      }
      case 'subitems': {
        // Every sub-item (e.g. acceptance criterion AC1..n) is covered by an inbound link.
        const subs = subItems(item, c.section, c.prefix);
        if (!subs.length) return { passed: !c.requireAny, message: c.requireAny ? `no ${c.prefix}n entries found in "${c.section}"` : 'no sub-items' };
        const inbound = (idx.inbound.get(item.id) || []).filter((l) => !c.rel || l.rel === c.rel);
        const coveredWhole = inbound.some((l) => l.to === item.id) && c.wholeCounts !== false;
        const uncovered = subs.filter((s) => !inbound.some((l) => l.to === s.id) && !coveredWhole);
        return { passed: !uncovered.length, message: uncovered.length ? `not covered by any "${c.rel}" link: ${uncovered.map((s) => s.key).join(', ')}` : `all ${subs.length} ${c.prefix} entries covered`, details: { uncovered: uncovered.map((s) => s.id) } };
      }
      case 'children': {
        const kids = [...(item.links[c.rel] || []), ...(idx.inbound.get(item.id) || []).filter((l) => l.rel === (c.inverse || c.rel)).map((l) => l.from)];
        const bad = kids.filter((k) => !c.states.includes(idx.get(k)?.state));
        return { passed: !bad.length, message: bad.length ? `not yet ${c.states.join('/')}: ${bad.join(', ')}` : `${kids.length} linked item(s) ${c.states.join('/')}` };
      }
      case 'no-placeholders': {
        const bad = Object.entries(item.sections).filter(([k, v]) => k && /(<!--\s*TODO|\bTBD\b|\?\?\?)/i.test(String(v))).map(([k]) => k);
        return { passed: !bad.length, message: bad.length ? `placeholders left in: ${bad.join(', ')}` : 'no placeholders' };
      }
      case 'lint': {
        const text = (c.sections || Object.keys(item.sections)).map((s) => item.sections[s] || '').join('\n');
        if (c.rule === 'ambiguity') {
          const words = [...(c.words || AMBIGUOUS)];
          const found = words.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(text));
          return { passed: !found.length, message: found.length ? `vague terms: ${found.join(', ')}` : 'no vague terms' };
        }
        if (c.rule === 'ears' || c.rule === 'shall') {
          const stmt = item.sections[c.section || 'Statement'] || '';
          const ok = /\b(shall|must|will)\b/i.test(stmt) && (c.rule === 'shall' || /^(?:\s*(?:when|while|where|if|the)\b)/i.test(stmt.trim()));
          return { passed: ok, message: ok ? 'statement follows the pattern' : 'statement should read "[When/While/Where/If <condition>,] the <system> shall <response>"' };
        }
        if (c.rule === 'given-when-then') {
          const s = item.sections[c.section || 'Acceptance criteria'] || '';
          const ok = /\bgiven\b[\s\S]*\bwhen\b[\s\S]*\bthen\b/i.test(s);
          return { passed: ok, message: ok ? 'criteria use Given/When/Then' : 'write acceptance criteria as Given/When/Then' };
        }
        return { passed: true, message: `unknown lint rule ${c.rule}; skipped` };
      }
      case 'evidence': {
        const list = (item.fields.evidence || []).filter((e) => !c.type || e.type === c.type);
        const fresh = parseDuration(c.fresh);
        const good = list.filter((e) => (!c.result || e.result === c.result) && (!fresh || Date.now() - Date.parse(e.at) <= fresh) && (!c.atVersion || e.version >= item.version - 1));
        return { passed: good.length > 0, message: good.length ? `evidence: ${good.at(-1).type} ${good.at(-1).result || ''} ${good.at(-1).ref || ''}`.trim() : `needs ${c.type || 'any'} evidence${c.result ? ` with result ${c.result}` : ''}${c.fresh ? ` from the last ${c.fresh}` : ''}` };
      }
      case 'attest': {
        const att = (item.fields.approvals || []).filter((a) => a.kind === 'attest' && (!c.role || [].concat(c.role).includes(a.role)) && (!c.topic || a.topic === c.topic) && a.version >= item.version - (c.allowStale ? 99 : 1));
        return { passed: att.length > 0, message: att.length ? `attested by ${att.at(-1).by} (${att.at(-1).role})` : `needs an attestation${c.topic ? ` on "${c.topic}"` : ''}${c.role ? ` by ${[].concat(c.role).join('/')}` : ''}` };
      }
      case 'trace-code': {
        const tr = this.p.trace?.forItem(item.id) || { code: [], tests: [] };
        const list = c.in === 'tests' ? tr.tests : tr.code;
        return { passed: list.length >= (c.min ?? 1), message: list.length ? `${list.length} ${c.in || 'code'} reference(s)` : `no ${c.in || 'code'} references "${item.id}" (tag it in a comment or test name)` };
      }
      case 'preferences': {
        const run = this.p.runs?.activeFor({ item: item.id }) || this.p.runs?.list({ item: item.id })[0];
        const files = run ? this.p.git.changedFiles(run.base) : (this.p.trace?.forItem(item.id).code || []).map((r) => r.file);
        const findings = this.p.prefs ? this.p.prefs.checkFiles([...new Set(files)]) : [];
        return { passed: !findings.length, message: findings.length ? `${findings.length} violation(s) of "must" preferences, e.g. ${findings[0].file}:${findings[0].line} ${findings[0].statement}` : 'no must-preference violations', details: { findings: findings.slice(0, 20) } };
      }
      case 'design': {
        const run = this.p.runs?.activeFor({ item: item.id }) || this.p.runs?.list({ item: item.id })[0];
        const files = run ? this.p.git.changedFiles(run.base) : [];
        const { lintFiles } = this.p.designLint || {};
        if (!lintFiles) return { passed: true, message: 'design lint not loaded' };
        const r = lintFiles(this.p, files, { tiers: c.tiers || ['floor'] });
        const blocking = r.findings.filter((f) => f.tier === 'floor' || (f.tier === 'reflex' && !f.justified));
        return { passed: !blocking.length, message: blocking.length ? `${blocking.length} design finding(s): ${blocking.slice(0, 3).map((f) => `${f.rule} ${f.file}:${f.line}`).join(', ')}` : 'design floor clean', details: { findings: blocking.slice(0, 30) } };
      }
      case 'script': {
        if (!this.p.policy.get('checks.scripts')) return { passed: false, message: 'script checks are disabled by policy' };
        const file = path.resolve(this.p.root, c.run);
        if (!exists(file)) return { passed: false, message: `check script ${c.run} not found` };
        const isNode = /\.(m?js|cjs)$/.test(file);
        const r = spawnSync(isNode ? process.execPath : file, isNode ? [file, ...(c.args || [])] : c.args || [], {
          input: JSON.stringify({ item, check: c }),
          cwd: this.p.root,
          encoding: 'utf8',
          timeout: (c.timeoutSec || this.p.policy.get('checks.timeoutSec') || 120) * 1000,
          env: { ...process.env, FW_ITEM_ID: item.id, FW_ROOT: this.p.root },
          shell: !isNode && process.platform === 'win32',
        });
        let out = {};
        try {
          out = JSON.parse(r.stdout || '{}');
        } catch {
          out = { message: (r.stdout || r.stderr || '').trim().slice(0, 400) };
        }
        return { passed: out.passed ?? r.status === 0, message: out.message || (r.status === 0 ? 'script passed' : `script exited ${r.status ?? r.signal}`), details: out.details };
      }
      case 'projection':
        return projectionCheck(this.p, item, c);
      case 'flows': {
        // v4 G1: at least one entry per section (UF, ERR, EDGE), or an explicit "None: <reason>".
        const missing = [];
        for (const [section, prefix] of Object.entries(c.sections || { 'Unhappy flows': 'UF', 'Error cases': 'ERR', 'Edge cases': 'EDGE' })) {
          const text = String(item.sections[section] || '');
          if (subItems(item, section, prefix).length) continue;
          if (/^\s*(?:[-*]\s*)?none\s*[:\-–]\s*\S.{3,}/im.test(text)) continue;
          missing.push(`${section} (${prefix}1..n, or "None: <reason>")`);
        }
        return { passed: !missing.length, message: missing.length ? `missing: ${missing.join('; ')}` : 'unhappy flows, error and edge cases covered' };
      }
      case 'design-impact': {
        // v4 G2: design impact recorded; when required, every criterion maps to a design element or decision.
        const di = item.fields.designImpact;
        if (!di || (di.required !== true && di.required !== false)) return { passed: false, message: 'designImpact.required is not set (true, or false with a reason)' };
        if (di.required === false) return { passed: !!di.reason, message: di.reason ? `no design impact: ${di.reason}` : 'designImpact.required is false but has no reason' };
        const decisions = [].concat(di.decisions || []);
        const badDec = decisions.filter((d) => !idx.get(d));
        if (badDec.length) return { passed: false, message: `unknown decisions in designImpact: ${badDec.join(', ')}` };
        const inbound = (idx.inbound.get(item.id) || []).filter((l) => l.rel === 'satisfies');
        const whole = inbound.some((l) => l.to === item.id) || [].concat(di.elements || []).length > 0 || decisions.length > 0;
        const acs = subItems(item, c.section || 'Acceptance criteria', 'AC');
        const uncovered = whole ? [] : acs.filter((a) => !inbound.some((l) => l.to === a.id));
        if (!whole && !inbound.length) return { passed: false, message: 'design impact is required but no design element satisfies this requirement and no decision is listed' };
        return { passed: !uncovered.length, message: uncovered.length ? `criteria without a design element or decision: ${uncovered.map((u) => u.key).join(', ')}` : 'every criterion has design coverage' };
      }
      case 'claims-resolved': {
        // v4 G1 + UX track: every claim of a linked prototype is extracted into the spec or rejected with a reason.
        const feature = item.fields.feature;
        const protos = idx.all().filter((r) => r.type === 'prototype' && ((feature && (r.fields?.feature === feature || (r.links?.['part-of'] || []).includes(feature))) || (item.links['derives-from'] || []).some((t) => t.startsWith(r.id))));
        const open = [];
        for (const pr of protos) {
          const full = store.tryGet(pr.id);
          if (!full) continue;
          for (const cl of subItems(full, 'Claims', 'CLM')) {
            if (/\brejected\b\s*[:\-–]/i.test(cl.text)) continue;
            const used = (idx.inbound.get(pr.id) || []).some((l) => l.to === cl.id);
            if (!used) open.push(cl.id);
          }
        }
        return { passed: !open.length, message: open.length ? `unresolved prototype claims: ${open.slice(0, 8).join(', ')}${open.length > 8 ? '…' : ''}` : protos.length ? 'all prototype claims resolved' : 'no prototype linked' };
      }
      case 'criteria-tagged': {
        // v4 G3: every criterion and error case has a test tagged with its sub-ID.
        const tr = this.p.trace?.forItem(item.id) || { code: [], tests: [] };
        const tagged = new Set([...(tr.tests || []), ...(c.inCode ? tr.code || [] : [])].map((r) => r.ref).filter(Boolean));
        const subs = [];
        for (const [section, prefix] of Object.entries(c.sections || { 'Acceptance criteria': 'AC', 'Error cases': 'ERR' })) subs.push(...subItems(item, section, prefix));
        const missing = subs.filter((s) => !tagged.has(s.id));
        return { passed: !missing.length, message: missing.length ? `untested (no tagged test): ${missing.map((m) => m.key).join(', ')}` : `all ${subs.length} criteria and error cases have tagged tests`, details: { untested: missing.map((m) => m.id) } };
      }
      case 'slices-evidence': {
        // v4 G3/G4: every slice (code repo) has passing evidence of the given type for its latest commit.
        const slices = [].concat(item.fields.slices || []);
        if (!slices.length) return { passed: !c.requireSlices, message: c.requireSlices ? 'no slices listed' : 'no slices; evidence checked for the item' };
        const ev = item.fields.evidence || [];
        const threshold = c.min != null ? (typeof c.min === 'string' ? getPath(this.p.cfg, c.min) : c.min) : null;
        const bad = [];
        for (const sl of slices) {
          const mine = ev.filter((e) => e.type === c.type && (e.slice === sl || e.repo === sl || e.component === sl) && (!c.source || e.source === c.source));
          const last = mine.at(-1);
          if (!last) bad.push(`${sl}: no ${c.type} evidence`);
          else if (c.result && last.result !== c.result) bad.push(`${sl}: ${c.type} ${last.result}`);
          else if (threshold != null && c.metric && !(Number(last.metrics?.[c.metric]) >= Number(threshold))) bad.push(`${sl}: ${c.metric} ${last.metrics?.[c.metric] ?? '?'} < ${threshold}`);
        }
        return { passed: !bad.length, message: bad.length ? bad.join('; ') : `${c.type} evidence passes for ${slices.join(', ')}` };
      }
      case 'mutation': {
        const mcfg = this.p.cfg.gates?.mutationOnChanged || {};
        const ev = (item.fields.evidence || []).filter((e) => e.type === 'mutation').at(-1);
        if (!ev) return { passed: mcfg.mode !== 'gate', message: mcfg.mode === 'gate' ? 'no mutation report for the changed code' : 'mutation testing in report mode: no report yet' };
        const score = Number(ev.metrics?.score);
        const ok = !(score < Number(mcfg.breakBelow ?? 0));
        return { passed: ok || mcfg.mode !== 'gate', message: `mutation score on changed code ${isNaN(score) ? '?' : score}% (break below ${mcfg.breakBelow ?? 0}%, mode ${mcfg.mode || 'report'})` };
      }
      case 'findings': {
        // No open blocking finding (e.g. from the verifier) on this item.
        const open = idx.all().filter((r) => r.type === 'finding' && !['resolved', 'rejected', 'retired'].includes(r.state) && [].concat(r.fields?.severity || 'major').some((s) => (c.severities || ['blocking', 'blocker', 'critical']).includes(s)) && Object.values(r.links || {}).flat().some((t) => String(t).startsWith(item.id)));
        return { passed: !open.length, message: open.length ? `open blocking findings: ${open.map((r) => r.id).join(', ')}` : 'no open blocking findings' };
      }
      case 'overrides-valid': {
        const expired = (item.fields.overrides || []).filter((o) => o.expires && Date.parse(o.expires) <= Date.now());
        return { passed: !expired.length, message: expired.length ? `expired overrides: ${expired.map((o) => `${o.gate}/${o.check}`).join(', ')} — the gate reopens` : 'no expired overrides' };
      }
      case 'published': {
        // Projections published for the current content, with no drift.
        const targets = [].concat(c.targets || Object.keys(item.fields.published || {}));
        if (!targets.length) return { passed: !c.required, message: c.required ? 'never published' : 'no publish targets configured for this item' };
        const bad = [];
        for (const t of targets) {
          const pub = item.fields.published?.[t];
          if (!pub) bad.push(`${t}: not published`);
          else if (pub.hash && pub.hash !== contentHashOf(item)) bad.push(`${t}: published content is out of date`);
          else if (pub.drift) bad.push(`${t}: drift reported (${pub.drift})`);
        }
        return { passed: !bad.length, message: bad.length ? bad.join('; ') : `published to ${targets.join(', ')} with no drift` };
      }
      case 'external-approval': {
        // The target system's own workflow approved the published item (fw never moves that state).
        const targets = [].concat(c.targets || Object.keys(item.fields.published || {}));
        const states = [].concat(c.states || ['approved']);
        const bad = targets.filter((t) => !states.includes(item.fields.published?.[t]?.state));
        return { passed: !bad.length && targets.length > 0, message: !targets.length ? 'nothing published yet' : bad.length ? `not approved in: ${bad.map((t) => `${t} (${item.fields.published?.[t]?.state || 'unknown'})`).join(', ')}` : `approved in ${targets.join(', ')}` };
      }
      default:
        return { passed: false, message: `unknown check kind "${c.kind}"` };
    }
  }

  // Move an item through its lifecycle, enforcing the gate.
  async transition(id, to, { comment, expectedVersion, dryRun = false } = {}) {
    const store = this.p.store;
    const item = store.get(id, { snapshot: true });
    if (item.state === to) return { item: { id, state: to, version: item.version }, unchanged: true };
    const lc = lifecycleFor(this.p.way, item.type);
    if (!lc.states.includes(to)) throw new FwError('E_STATE', `${item.type} has no state "${to}"; states: ${lc.states.join(', ')}`);
    const t = findTransition(this.p.way, item.type, item.state, to);
    if (!t) {
      const next = (lc.transitions || []).filter((x) => x.from === item.state || x.from === '*' || (Array.isArray(x.from) && x.from.includes(item.state))).map((x) => x.to);
      throw new FwError('E_TRANSITION', `${id} cannot go from ${item.state} to ${to}; allowed next: ${next.join(', ') || 'none'}`, { allowed: next });
    }
    let evaluation = null;
    if (t.gate) {
      evaluation = this.evaluate(item, t.gate, { transition: t });
      if (dryRun) return { evaluation, transition: t };
      if (!evaluation.passed) {
        this.p.ledger.append({ type: 'gate.failed', item: id, version: item.version, data: { gate: t.gate, to, blocking: evaluation.blocking } });
        throw new FwError('E_GATE', `${id} cannot move to ${to}: gate "${evaluation.title}" is not met`, { evaluation });
      }
    } else if (dryRun) return { evaluation: null, transition: t };
    // WIP limits from the methodology are reported (not blocking): pull decisions stay with people.
    const warnings = [];
    const limit = this.p.way.methodology.board?.wip?.[to];
    if (limit) {
      const lcName = this.p.way.types[item.type]?.lifecycle;
      const inState = this.p.index.ensure().all().filter((r) => r.state === to && this.p.way.types[r.type]?.lifecycle === lcName).length;
      if (inState >= limit) {
        warnings.push(`WIP limit for "${to}" is ${limit}; this makes ${inState + 1}. Finish something before starting more.`);
        this.p.ledger.append({ type: 'wip.exceeded', item: id, data: { state: to, limit, count: inState + 1 } });
      }
    }
    const res = await store.transaction(async (tx) => {
      tx.setState(id, to, { expectedVersion: expectedVersion ?? item.version, extraFields: comment ? { 'last-transition-note': comment } : undefined });
    }, { reason: comment || `${item.state} → ${to}` });
    if (t.gate) this.p.ledger.append({ type: 'gate.passed', item: id, version: res.items[0].version, data: { gate: t.gate, from: item.state, to, overridden: evaluation.checks.filter((c) => c.overridden).map((c) => c.id) } });
    for (const cascade of t.cascade || []) await this.cascade(item, cascade);
    return { item: res.items[0], evaluation, warnings: warnings.length ? warnings : undefined };
  }

  async cascade(item, rule) {
    // e.g. { rel: refines, direction: in, when-all: [verified], set: verified } (parent completes when children do)
    const idx = this.p.index.refresh();
    const parents = rule.direction === 'out' ? item.links[rule.rel] || [] : [];
    for (const pid of parents) {
      const kids = (idx.inbound.get(pid) || []).filter((l) => l.rel === rule.rel).map((l) => idx.get(l.from));
      if (kids.length && kids.every((k) => rule.whenAll.includes(k.state))) {
        try {
          await this.transition(pid, rule.set, { comment: `all ${rule.rel} children ${rule.whenAll.join('/')}` });
        } catch {
          /* parent gate not met yet: fine */
        }
      }
    }
  }

  async approve(id, gate, { role, comment, kind = 'approval', topic } = {}) {
    const store = this.p.store;
    const actorName = this.p.actor.name;
    const AGENT_SEATS = AGENT_ROLES;
    let effectiveRole;
    const item0 = store.get(id);
    if (role === 'owner' || (!role && this.p.actor.kind !== 'agent' && ownerOf(item0) === actorName)) {
      if (this.p.actor.kind === 'agent') throw new FwError('E_ROLE', 'agents cannot approve as the owner; the owner is a named person');
      if (ownerOf(item0) !== actorName) throw new FwError('E_ROLE', `${actorName} is not the owner of ${id} (owner: ${ownerOf(item0) || 'none set'})`);
      effectiveRole = 'owner';
    } else if (this.p.actor.kind === 'agent') {
      effectiveRole = role || this.p.actor.role;
      if (!effectiveRole) throw new FwError('E_ROLE', 'an agent approval needs its seat as role (for example reviewer)');
      if (!AGENT_SEATS.includes(effectiveRole)) throw new FwError('E_ROLE', `agents cannot act in the people role "${effectiveRole}"; ask a person to approve`);
      if (this.p.actor.role && role && role !== this.p.actor.role) throw new FwError('E_ROLE', `you are running as ${this.p.actor.role}, not ${role}`);
    } else {
      const people = this.p.cfg.people || {};
      const mine = this.p.rolesOf(actorName);
      const wanted = gate ? [].concat(this.approvalRequirement(item0, gate).roles || []) : [];
      effectiveRole = role || wanted.find((r) => mine.includes(r) && r !== 'owner') || mine.find((r) => r !== 'owner');
      if (!role && wanted.length && !wanted.includes(effectiveRole)) throw new FwError('E_ROLE', `${actorName} cannot approve ${gate} of ${id}: it needs ${wanted.join(' or ')}${wanted.includes('owner') ? ` (owner: ${ownerOf(item0) || 'none set'})` : ''}`);
      if (!effectiveRole) throw new FwError('E_ROLE', `no role for ${actorName}; add them under "people" in project/fw.config.json or pass a role`);
      if (Object.keys(people).length && !mine.includes(effectiveRole)) throw new FwError('E_ROLE', `${actorName} does not hold role ${effectiveRole} ("people" in project/fw.config.json)`);
    }
    const humansOnly = this.p.policy.get('approvals.humansOnly') || [];
    if (this.p.actor.kind === 'agent' && kind === 'approval' && (humansOnly.includes(gate) || humansOnly.includes('*'))) throw new FwError('E_POLICY', `policy requires a human to approve "${gate}"; ask a person to run: fw approve ${id} ${gate}`);
    const item = item0;
    const entry = { kind, gate, role: effectiveRole, by: actorName, actor: this.p.actor.kind, at: nowIso(), version: item.version, comment: comment || undefined, topic };
    this.p.ledger.append({ type: kind === 'attest' ? 'gate.attested' : 'gate.approved', item: id, version: item.version, data: { gate, role: effectiveRole, comment, topic, hash: contentHash(item) } });
    return { item: { id, version: item.version, state: item.state }, approval: entry };
  }

  // A person can continue without approval, but never invisibly: the override
  // records who, which gate and check, the reason, the risk accepted, an expiry
  // and a follow-up, with the failing check's output as evidence. When it
  // expires the gate reopens. Unattended runs never override.
  async override(id, gate, check, { reason, risk, evidence, expiresDays, followUp } = {}) {
    const pol = this.p.policy;
    if (process.env.FW_UNATTENDED === '1') throw new FwError('E_POLICY', 'unattended runs never override: the decision is queued for a person (fw queue)');
    if (!reason) throw new FwError('E_INPUT', 'an override needs a reason (--reason)');
    const item = this.p.store.get(id);
    const ev = this.evaluate(item, gate);
    const failing = ev.checks.filter((c) => !c.passed && !c.overridden && (!check || check === '*' || c.id === check));
    if (!failing.length) throw new FwError('E_INPUT', `nothing to override: ${check && check !== '*' ? `check ${check} is not failing` : 'no failing checks'} on ${id} ${gate}`);
    const days = expiresDays ?? pol.get('overrides.expiresDays');
    const expires = days ? new Date(Date.now() + days * 86400e3).toISOString() : undefined;
    const out = [];
    for (const c of failing) {
      const can = pol.canOverride(c.id, { role: this.p.actor.role || this.p.rolesOf(this.p.actor.name)[0], evidence: evidence || c.message });
      if (!can.ok) throw new FwError('E_POLICY', `override of ${c.id} refused: ${can.reason}`);
      const entry = { gate, check: c.id, reason, risk: risk || 'not stated', evidence: evidence || c.message, followUp, expires };
      this.p.ledger.append({ type: 'gate.override', item: id, version: item.version, data: entry });
      out.push({ ...entry, by: this.p.actor.name, at: nowIso() });
    }
    return { item: { id, version: item.version }, overrides: out };
  }

  // Evidence is a ledger record: build, static, tests, quality-gate, red-green,
  // mutation, e2e-smoke, architecture-rules, accessibility, signoff-pack, ...
  // `source` is local (a first signal) or server (CI); server evidence for a
  // commit replaces local results for that commit.
  async evidence(id, { type, ref, result, summary, slice, repo, commit, source = 'local', metrics, digest } = {}) {
    if (!type) throw new FwError('E_INPUT', 'evidence needs a type (build, static, tests, quality-gate, red-green, mutation, e2e-smoke, ...)');
    const item = this.p.store.get(id);
    const entry = { type, ref, result, summary, slice: slice || repo, repo, commit, source, metrics, digest };
    for (const k of Object.keys(entry)) if (entry[k] === undefined) delete entry[k];
    this.p.ledger.append({ type: 'evidence.added', item: id, version: item.version, data: entry });
    return { item: { id, version: item.version }, evidence: { ...entry, at: nowIso(), by: this.p.actor.name } };
  }

  // Failures of the same gate in a row (for escalation to a strong variant).
  failureStreak(id, gate) {
    const ev = this.p.ledger.readItem(id).filter((e) => ['gate.failed', 'gate.passed', 'gate.checked'].includes(e.type) && e.data?.gate === gate);
    let n = 0;
    for (let i = ev.length - 1; i >= 0; i--) {
      const failed = ev[i].type === 'gate.failed' || (ev[i].type === 'gate.checked' && ev[i].data?.passed === false);
      if (failed) n++;
      else break;
    }
    return n;
  }

  // Next allowed states with a dry-run evaluation of each gate.
  nextSteps(id) {
    const item = this.p.store.get(id);
    const lc = lifecycleFor(this.p.way, item.type);
    return (lc.transitions || [])
      .filter((t) => t.from === item.state || t.from === '*' || (Array.isArray(t.from) && t.from.includes(item.state)))
      .map((t) => ({ to: t.to, gate: t.gate, evaluation: t.gate ? this.evaluate(item, t.gate, { transition: t }) : null }));
  }
}

// Traceability report across rules defined by the document profile.
export function traceReport(project, { types } = {}) {
  const idx = project.index.ensure();
  const rules = project.way.traceRules || [];
  const rows = [];
  for (const rule of rules) {
    const items = idx.all().filter((r) => r.type === rule.from && (!rule.states || rule.states.includes(r.state)) && (!types || types.includes(r.type)));
    for (const r of items) {
      const out = (r.links?.[rule.rel] || []).filter((t) => !rule.to || rule.to.includes(idx.get(t)?.type));
      const inb = (idx.inbound.get(r.id) || []).filter((l) => l.rel === (rule.inverse || rule.rel) && (!rule.to || rule.to.includes(idx.get(l.from)?.type))).map((l) => l.from);
      const linked = rule.direction === 'in' ? inb : [...new Set([...out, ...inb])];
      rows.push({ rule: rule.name || `${rule.from} ${rule.rel} ${(rule.to || []).join('/')}`, id: r.id, title: r.title, state: r.state, linked, ok: linked.length >= (rule.min ?? 1) });
    }
  }
  const byRule = {};
  for (const row of rows) {
    const b = (byRule[row.rule] ||= { rule: row.rule, total: 0, covered: 0, gaps: [] });
    b.total++;
    if (row.ok) b.covered++;
    else b.gaps.push(row.id);
  }
  return { rules: Object.values(byRule).map((b) => ({ ...b, coverage: b.total ? Math.round((100 * b.covered) / b.total) : 100 })), rows };
}

export { matchAny };
