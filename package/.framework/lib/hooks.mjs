// Canonical hook handling, shared by every harness adapter.
//
// Canonical events:
//   session.start  prompt.submit  tool.before  tool.after  compact.before
//   subagent.start  subagent.stop  agent.stop  session.end
// A handler returns:
//   { decision: allow|deny|ask, reason, context, systemMessage, block, blockReason }
import fs from 'node:fs';
import path from 'node:path';
import { tryOpenProject } from './project.mjs';
import { buildContext } from './context.mjs';
import { findIds } from './ids.mjs';
import { extractCorrectionSignals } from './preferences.mjs';
import { lintText, loadIgnores } from '../design/lint.mjs';
import { ensureDir, exists, readJson, writeJsonAtomic, nowIso, sha256, toPosix, matchAny, readText, appendLine, atomicWrite } from './util.mjs';
import { contextPack, facts } from './pack.mjs';
import { unseen, pending, startWatchDetached } from './evidence.mjs';
import { managedDrift } from './install.mjs';
import { spawnSync } from 'node:child_process';
import { VERSION, findRoot, loadConfig, isCentral, centralProjects } from './config.mjs';

// Secrets shaped like tokens never reach the model or the ledger.
const TOKEN_RX = [/\b(?:ghp|gho|ghs|github_pat|glpat|xox[abp])_[A-Za-z0-9_]{16,}\b/g, /\bsk-[A-Za-z0-9]{20,}\b/g, /\bAKIA[0-9A-Z]{16}\b/g, /\b[A-Za-z0-9+/]{40,}={0,2}\b/g, /(?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi];
export function redact(text) {
  let t = String(text || '');
  for (const rx of TOKEN_RX) t = t.replace(rx, '[redacted]');
  return t;
}

const MAX_CONTEXT = 9000;
const PREF_STATEMENT = /\b(?:always|never|from now on|going forward|i (?:prefer|like|want you to|hate|don'?t like)|we (?:use|prefer|always|never|don'?t)|please (?:don'?t|do not|stop|always)|stop using|don'?t ever|use \w[\w.-]* instead of)\b/i;

function clip(s, n = MAX_CONTEXT) {
  if (!s) return s;
  return s.length > n ? s.slice(0, n - 60) + '\n… (truncated; run fw context <ID> --for <role> for more)' : s;
}

// In a central spec repo the agent usually starts at the repository root. The
// project an event belongs to comes from FW_PROJECT, the files a tool touches,
// a --project or FW_PROJECT in a shell command, or what this session used last.
export function projectFor(ev) {
  if (ev.project) return ev.project;
  if (process.env.FW_PROJECT) return undefined;
  let found;
  try {
    found = findRoot(ev.cwd || process.cwd());
  } catch {
    return undefined;
  }
  if (!found || found.spoke) return undefined;
  const cfg = loadConfig(found.root);
  if (!isCentral(cfg)) return undefined;
  const kids = centralProjects(found.root, cfg);
  const memo = path.join(found.root, '.fw-cache', 'sessions', `${String(ev.sessionId || 'none').replace(/[^A-Za-z0-9._-]/g, '_')}.project`);
  let key;
  for (const f of ev.tool?.paths || []) {
    const abs = path.resolve(ev.cwd || found.root, f);
    const k = kids.find((c) => abs === c.root || abs.startsWith(c.root + path.sep));
    if (k) {
      key = k.key;
      break;
    }
  }
  const cmd = ev.tool?.command;
  if (!key && cmd) {
    const m = cmd.match(/--project[= ]+([A-Za-z0-9_-]+)|FW_PROJECT=([A-Za-z0-9_-]+)/);
    const hit = m && (m[1] || m[2]);
    key = (hit && kids.find((c) => c.key.toLowerCase() === hit.toLowerCase())?.key) || kids.find((c) => toPosix(cmd).includes(`${toPosix(path.relative(found.root, c.root))}/`) || toPosix(cmd).endsWith(toPosix(path.relative(found.root, c.root))))?.key;
  }
  if (key) {
    try {
      ensureDir(path.dirname(memo));
      fs.writeFileSync(memo, key);
    } catch {
      /* remembering is optional */
    }
    return key;
  }
  return readText(memo, '').trim() || undefined;
}

export async function handleEvent(ev) {
  let project;
  try {
    project = tryOpenProject({ cwd: ev.cwd || process.cwd(), session: ev.sessionId, harness: ev.harness, role: ev.role, actor: { kind: 'agent', role: ev.role }, project: projectFor(ev) });
  } catch (e) {
    return { decision: 'allow', systemMessage: `fw: ${e.message}` };
  }
  if (!project) return { decision: 'allow' };
  try {
    switch (ev.event) {
      case 'session.start':
        return onSessionStart(project, ev);
      case 'prompt.submit':
        return onPrompt(project, ev);
      case 'tool.before':
        return await onToolBefore(project, ev);
      case 'tool.after':
        return onToolAfter(project, ev);
      case 'subagent.start':
        return onSubagentStart(project, ev);
      case 'agent.stop':
        return onStop(project, ev);
      case 'subagent.stop':
        return onSubagentStop(project, ev);
      case 'session.end':
        return await onSessionEnd(project, ev);
      case 'compact.before':
        return onPreCompact(project, ev);
      default:
        return { decision: 'allow' };
    }
  } catch (e) {
    // A hook must never wedge the agent: fail open, but say so.
    try {
      project.ledger.append({ type: 'hook.error', data: { event: ev.event, harness: ev.harness, error: e.message } });
    } catch {
      /* ignore */
    }
    return { decision: 'allow', systemMessage: `fw hook error (${ev.event}): ${e.message}` };
  }
}

// ---------- sessions ----------

function sessionFile(p, sid) {
  return path.join(p.paths.sessions, `${String(sid).replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
}

export function touchSession(p, ev, patch = {}) {
  ensureDir(p.paths.sessions);
  const f = sessionFile(p, p.session);
  let s = {};
  try {
    s = readJson(f);
  } catch {
    s = { session: p.session, harness: ev.harness, started: nowIso(), actor: p.actor.name, host: p.actor.host, cwd: ev.cwd, pid: process.ppid };
  }
  Object.assign(s, { lastSeen: nowIso(), ...patch });
  writeJsonAtomic(f, s);
  return s;
}

function sessionState(p) {
  try {
    return readJson(sessionFile(p, p.session));
  } catch {
    return {};
  }
}

function roleOf(p, ev) {
  return ev.role || sessionState(p).role || p.actor.role || null;
}

function sessionContext(p, ev, { compact = false } = {}) {
  const s = p.summary();
  const st = sessionState(p);
  const role = roleOf(p, ev);
  const L = [];
  L.push(`fw ${VERSION} hub "${s.project.name}" (${s.project.key}) · ${s.way.documents} / ${s.way.methodology} / ${s.way.team} / ${s.way.topology} · autonomy ${p.cfg.autonomy?.level || 'A0'}${p.cfg.autonomy?.killSwitch ? ' · KILL SWITCH ON' : ''} · session ${p.session}${role ? ` · role ${role}` : ''}.`);
  if (isCentral(p.cfg)) L.push(`Central spec repo with projects: ${centralProjects(p.root, p.cfg).map((c) => `${c.key} (${toPosix(path.relative(p.root, c.root))})`).join(', ') || 'none yet (fw project new <KEY>)'}. Work in one project: run fw inside its folder, add --project <key>, or set FW_PROJECT=<key>. This root's own memory holds what every project shares.`);
  if (p.cfg.federation?.role === 'child' && p.federation.parentRoot()) L.push(`Project ${s.project.key} of ${p.cfg.federation.parent.key}: shared items are readable as ${p.cfg.federation.parent.key}:<ID> (fw show, fw search --federated).`);
  L.push(`Memory: ${s.stats.items} items (${Object.entries(s.stats.byType).map(([t, n]) => `${n} ${t}`).join(', ') || 'none yet'}). Start with \`fw context <ID> --for <role>\`; read more with \`fw show\`, \`fw query trace\`, \`fw search\`; change memory only with \`fw propose\`; check with \`fw check <gate> <ID>\`. Never edit memory/ledger, .framework or .fw-cache.`);
  const item = st.item && p.index.get(st.item);
  if (item && role) {
    try {
      L.push('\n' + contextPack(p, item.id, { role, budget: p.cfg.models?.contextBudget?.[String(role).replace(/-strong$/, '')] || p.cfg.models?.contextBudget?.default || 3000 }).text);
    } catch {
      /* a pack is optional at start */
    }
  }
  const idx = p.index.ensure();
  const findings = idx.all().filter((r) => r.type === 'finding' && r.state === 'open').slice(0, 5);
  if (findings.length) L.push(`Open findings: ${findings.map((f) => `${f.id} [${f.fields?.cause || '?'}] ${f.title}`).join('; ')}.`);
  const scratch = readText(path.join(p.paths.scratch, `${p.session.replace(/[^A-Za-z0-9._-]/g, '_')}.md`), '');
  if (compact && scratch) L.push(`\nWorking memory before compaction:\n${scratch.split('\n').slice(0, 30).join('\n')}`);
  const ho = p.ledger.read({ type: 'handoff', limit: 1 }).at(-1);
  if (!compact && ho && Date.now() - Date.parse(ho.ts) < 7 * 86400e3) L.push(`\nLast hand-off (${ho.actor?.role || ho.actor?.name}, ${ho.ts.slice(0, 16)}): ${ho.data?.summary || ''}`);
  for (const d of unseen(p, p.session)) L.push(`\nNew build result:\n${d.digest}`);
  const runs = p.runs.list({ state: ['running', 'escalated'] }).filter((r) => r.actor === p.actor.name || r.sessions?.includes(p.session)).slice(0, 2);
  for (const r of runs) L.push(`\nOpen run ${r.id} for ${r.item} (${r.state}). Hand-off:\n${readText(path.join(p.runs.dir, r.id, 'handoff.md'), '').split('\n').slice(0, compact ? 30 : 15).join('\n')}`);
  const prefs = p.prefs.render(p.prefs.resolve({ role }));
  if (prefs) L.push('\n' + prefs);
  try {
    const drift = managedDrift(p.root);
    if (drift.changed.length) L.push(`\nWarning: ${drift.changed.length} managed framework file(s) were edited locally (${drift.changed.slice(0, 3).join(', ')}). Move changes into project/overlays; fw doctor explains.`);
    if (drift.version && drift.version !== VERSION) L.push(`Warning: framework.lock says ${drift.version}, the engine is ${VERSION}. Run fw upgrade.`);
  } catch {
    /* no lock: framework repo or vendored engine */
  }
  const pol = p.policy.p;
  const limits = [pol.tools?.deny?.length && `denied tools: ${pol.tools.deny.join(', ')}`, pol.paths?.deny?.length && `denied paths: ${pol.paths.deny.join(', ')}`, pol.network?.allow?.length && `network limited to ${pol.network.allow.join(', ')}`].filter(Boolean);
  if (limits.length) L.push(`\nGuardrails: ${limits.join('; ')}. fw policy explains.`);
  return L.join('\n');
}

function onSessionStart(p, ev) {
  touchSession(p, ev, { source: ev.source });
  if (process.env.CLAUDE_ENV_FILE) {
    try {
      fs.appendFileSync(process.env.CLAUDE_ENV_FILE, `export FW_SESSION=${p.session}\nexport FW_HARNESS=${ev.harness}\n`);
    } catch {
      /* optional */
    }
  }
  processCorrections(p);
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ev.cwd || p.root, encoding: 'utf8' }).stdout?.trim();
  p.ledger.append({ type: 'session.started', data: { harness: ev.harness, source: ev.source, cwd: ev.cwd, role: roleOf(p, ev), model: ev.raw?.model || ev.raw?.modelName || process.env.FW_MODEL, framework: VERSION, branch } });
  return { decision: 'allow', context: clip(sessionContext(p, ev, { compact: ev.source === 'compact' })) };
}

function onPrompt(p, ev) {
  touchSession(p, ev, { lastPrompt: nowIso() });
  processCorrections(p);
  const parts = [];
  const prefixes = Object.values(p.way.types).map((t) => t.prefix);
  const ids = findIds(ev.prompt || '', prefixes).slice(0, 6);
  // Aliases: tracker keys and document IDs named in the prompt.
  const idx = p.index.ensure();
  for (const tok of String(ev.prompt || '').match(/\b[A-Z][A-Z0-9]+-\d+\b|\b\d{3,}-\d{3,}\b/g) || []) {
    const hit = idx.all().find((r) => r.aliases && JSON.stringify(r.aliases).includes(`"${tok}"`));
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
  }
  if (ev.prompt) p.ledger.append({ type: 'prompt.intent', data: { text: redact(ev.prompt).slice(0, 300), ids } });
  if (ids.length) {
    const role = roleOf(p, ev) || 'developer';
    for (const id of ids.slice(0, 2)) {
      try {
        parts.push(contextPack(p, id, { role, budget: 900 }).text);
      } catch {
        /* unknown id */
      }
    }
  }
  if (ev.prompt && PREF_STATEMENT.test(ev.prompt) && p.cfg.preferences?.enabled !== false) {
    parts.push('fw: this message may state a lasting preference. If it is one (not just for this task), record it with fw prefer "<statement>" --scope user|project. Guardrails may refuse unsafe preferences.');
  }
  const red = redact(ev.prompt || '');
  return { decision: 'allow', context: parts.length ? clip(parts.join('\n\n')) : undefined, prompt: red !== (ev.prompt || '') ? red : undefined };
}

// ---------- tools ----------

function relToRoot(p, file) {
  const base = p.spoke?.path || p.root;
  const abs = path.isAbsolute(file) ? file : path.resolve(ev_cwd(p) || base, file);
  return { abs, rel: toPosix(path.relative(p.root, abs)), relSpoke: toPosix(path.relative(base, abs)) };
}
let _cwd = null;
function ev_cwd() {
  return _cwd;
}

function isMemoryPath(p, abs) {
  const rel = path.relative(p.paths.memory, abs);
  return !rel.startsWith('..') && !path.isAbsolute(rel) && abs.endsWith('.md');
}

async function onToolBefore(p, ev) {
  _cwd = ev.cwd;
  const t = ev.tool || {};
  touchSession(p, ev, { lastTool: t.name, lastToolAt: nowIso() });
  const files = (t.paths || []).map((f) => relToRoot(p, f));
  // The agent's first command registers its role and item for this session.
  const m = t.kind === 'shell' && String(t.command || '').match(/\bfw(?:\.mjs)?\s+context\s+(\S+)(?:.*?--for\s+(\S+))?/);
  if (m) touchSession(p, ev, { item: m[1], ...(m[2] ? { role: m[2] } : {}) });
  const role = roleOf(p, ev) || 'unknown';
  // Publishing is a dry run unless --apply is given, so only that form asks.
  const cmdText = String(t.command || '');
  const decisive = /\bfw(?:\.mjs)?\s+(override|approve|kill|upgrade)\b/.test(cmdText) || (/\bfw(?:\.mjs)?\s+publish\b/.test(cmdText) && /--apply\b/.test(cmdText));
  if (t.kind === 'shell' && decisive && !/--dry-run/.test(cmdText) && p.actor.kind === 'agent') {
    const what = String(t.command).match(/\bfw(?:\.mjs)?\s+(\w+)/)[1];
    if (process.env.FW_UNATTENDED === '1') return { decision: 'deny', reason: `fw: unattended runs never ${what}; the decision is queued for a person (fw queue)` };
    return { decision: 'ask', reason: `fw: "${what}" changes something outside memory or a gate decision; a person confirms` };
  }
  const verdict = p.policy.decideTool({ kind: t.kind, name: t.name, command: t.command, paths: files.map((f) => f.abs), url: t.url, server: t.server, role });
  if (verdict.decision !== 'allow') {
    p.ledger.append({ type: 'policy.' + verdict.decision, data: { tool: t.name, rule: verdict.rule, reason: verdict.reason, paths: files.map((f) => f.rel).slice(0, 5), command: t.command?.slice(0, 200) } });
    return { decision: verdict.decision, reason: `fw policy: ${verdict.reason}` };
  }
  if (t.kind === 'write') {
    for (const f of files) {
      if (isMemoryPath(p, f.abs)) {
        const mode = p.policy.memoryMode(role);
        if (mode === 'deny') return { decision: 'deny', reason: `fw: memory files are changed with fw propose only. ${f.rel}` };
        if (mode === 'propose') return { decision: 'deny', reason: `fw: change memory with fw propose (field-level patch, rendered by fw), not by editing ${f.rel}` };
        if (mode === 'lock') {
          const id = path.basename(f.abs, '.md');
          const r = p.locks.tryAcquire(id, { id: p.session, session: p.session, actor: p.actor.name, ts: Date.now() }, { minutes: p.cfg.memory?.lockMinutes || 30, purpose: `direct edit (${ev.harness})` });
          if (!r.ok && !compatibleHolder(p, r.holder)) return { decision: 'deny', reason: `fw: ${id} is locked by ${r.holder.actor} (session ${r.holder.session}) until ${r.holder.expiresAt}${r.holder.purpose ? ` for ${r.holder.purpose}` : ''}. Wait, ask them, or propose your change with fw propose --review.` };
        }
      } else {
        const w = p.runs.checkWrite(f.relSpoke, { session: p.session, role });
        if (w.decision !== 'allow') return { decision: w.decision, reason: `fw: ${w.reason}` };
      }
    }
  }
  return { decision: 'allow' };
}

function compatibleHolder(p, holder) {
  if (!holder) return true;
  if (holder.session === p.session) return true;
  // The same person's MCP server and harness hooks may carry different session ids.
  return String(holder.session || '').startsWith('mcp:') && holder.actor === p.actor.name && holder.host === p.actor.host;
}

function onToolAfter(p, ev) {
  _cwd = ev.cwd;
  const t = ev.tool || {};
  const notes = [];
  let block = false;
  if (t.kind === 'write') {
    for (const f of (t.paths || []).map((x) => relToRoot(p, x))) {
      if (isMemoryPath(p, f.abs)) {
        const r = p.store.adopt(f.abs, { via: `direct-edit:${ev.harness}` });
        if (r.errors?.length) {
          notes.push(`fw: ${f.rel} is not a valid memory item: ${r.errors.join('; ')}. Fix it so other agents can read it.`);
          block = true;
        } else if (r.changed && r.item) notes.push(`fw recorded ${r.item.id} v${r.item.version}${r.warnings?.length ? ` (warnings: ${r.warnings.join('; ')})` : ''}.`);
        continue;
      }
      if (!exists(f.abs)) continue;
      recordAgentWrite(p, f.abs);
      const designMode = p.cfg.design?.hook || 'warn';
      if (designMode !== 'off' && matchAny(f.relSpoke, p.cfg.design?.uiGlobs || ['**/*.{html,htm,css,scss,jsx,tsx,vue,svelte,astro}'])) {
        try {
          const text = readText(f.abs);
          const findings = lintText(f.relSpoke, text, { ignores: loadIgnores(p.spoke?.path || p.root), globalReducedMotion: globalReducedMotion(p) }).filter((x) => !x.justified && x.tier !== 'finish');
          if (findings.length) {
            const floor = findings.filter((x) => x.tier === 'floor');
            notes.push(`fw design check on ${f.relSpoke}:\n${findings.slice(0, 8).map((x) => `- [${x.tier}] ${x.rule} line ${x.line}: ${x.message}. Fix: ${x.fix}`).join('\n')}${findings.length > 8 ? `\n… ${findings.length - 8} more (fw design check ${f.relSpoke})` : ''}\nFloor findings must be fixed; reflex findings need a fix or a stated reason (fw-design-ok <rule>: <reason>).`);
            if (designMode === 'block' && floor.length) block = true;
          }
        } catch {
          /* lint is advisory */
        }
      }
      const pf = p.prefs.checkFiles([f.abs]);
      if (pf.length) {
        notes.push(`fw preferences (must) violated in ${f.relSpoke}:\n${pf.slice(0, 5).map((x) => `- line ${x.line}: ${x.statement}`).join('\n')}`);
        block = true;
      }
    }
    // Heartbeat: extend this session's checkout locks while it is active.
    for (const l of p.locks.heldBy(p.session)) {
      if (!l.transient) p.locks.tryAcquire(l.id, { id: l.owner, session: p.session, actor: p.actor.name, ts: l.ts }, { minutes: p.cfg.memory?.lockMinutes || 30, purpose: l.purpose });
    }
  }
  if (t.kind === 'shell' && /\bgit\s+push\b/.test(String(t.command || ''))) {
    try {
      const dir = ev.cwd || p.spoke?.path || p.root;
      const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
      const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
      const repo = p.spoke?.component || (p.cfg.repos || []).find((r) => r.folder && path.resolve(p.root, r.folder) === path.resolve(dir))?.component;
      if (repo && commit && (p.cfg.evidence?.sources || []).length) {
        startWatchDetached(p, { repo, commit, branch, session: p.session });
        touchSession(p, ev, { pushed: { repo, commit, at: nowIso() } });
        notes.push(`fw: watching the build of ${repo} ${commit.slice(0, 7)}; the result arrives at your next step (or run fw evidence wait ${commit.slice(0, 7)}).`);
      }
    } catch {
      /* the pre-push git hook starts the watcher too */
    }
  }
  for (const d of unseen(p, p.session)) notes.push(`New build result:\n${d.digest}`);
  const files = (t.paths || []).map((x) => toPosix(String(x)));
  const st0 = sessionState(p);
  touchSession(p, ev, { lastTool: t.name, lastToolAt: nowIso(), lastFile: t.paths?.[0], touched: [...new Set([...(st0.touched || []), ...files])].slice(-60) });
  p.ledger.append({ type: 'tool.used', item: st0.item, data: { tool: t.name, kind: t.kind, files: files.slice(0, 10), command: t.command ? redact(t.command).slice(0, 200) : undefined } });
  const context = notes.length ? clip(notes.join('\n\n')) : undefined;
  return { decision: 'allow', context, block: block && !!context, blockReason: block ? context : undefined };
}

let _grm = null;
function globalReducedMotion(p) {
  if (_grm !== null) return _grm;
  try {
    const { listFiles } = { listFiles: (d) => fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))) };
    const base = p.spoke?.path || p.root;
    _grm = listFiles(base).filter((f) => /\.(css|scss)$/.test(f) && !/node_modules|\.git/.test(f)).slice(0, 200).some((f) => /prefers-reduced-motion/.test(readText(f, '')));
  } catch {
    _grm = false;
  }
  return _grm;
}

function onSubagentStart(p, ev) {
  const run = p.runs.activeFor({ session: p.session });
  const st = sessionState(p);
  const role = ev.role;
  let text;
  if (st.item && p.index.get(st.item)) text = contextPack(p, st.item, { role: role || st.role, budget: 1500 }).text;
  else text = buildContext(p, { query: ev.prompt || '', role, budget: 1500, include: { run, preferences: p.prefs.resolve({ role }).preferences } }).markdown;
  p.ledger.append({ type: 'subagent.started', item: st.item, data: { role } });
  return { decision: 'allow', context: clip(`${text}\nYou are a helper: act only inside the caller's scope, return a short summary, do not call other agents.`, 4000) };
}

// Definition-of-done check. Blocks with a reason while the active item's
// criteria lack tests, validation fails, prototype claims are open or a pushed
// build is still running. A second refusal in a row is let through and logged.
function onStop(p, ev) {
  const st = sessionState(p);
  const run = p.runs.stopCheck({ session: p.session, cwd: ev.cwd, stopHookActive: ev.stopHookActive });
  const reasons = [];
  if (run.block) reasons.push(run.reason);
  const role = roleOf(p, ev);
  const rec = st.item && p.index.get(st.item);
  if (rec) {
    try {
      const item = p.store.get(rec.id);
      const f = facts(p, item);
      if (['developer', 'developer-strong'].includes(role) && ['designed', 'built'].includes(item.state) && f.untested.length) reasons.push(`${item.id}: ${f.untested.map((u) => u.key).join(', ')} have no tagged test`);
      if (['requirements-engineer', 'requirements-engineer-strong'].includes(role) && item.state === 'draft' && !f.criteria.some((c) => c.key.startsWith('AC'))) reasons.push(`${item.id} has no acceptance criteria`);
      if (f.claimsOpen && ['requirements-engineer', 'ux-prototyper'].includes(String(role).replace(/-strong$/, ''))) reasons.push(`${f.claimsOpen} prototype claim(s) are still unresolved`);
      const streak = Math.max(...Object.keys(p.way.gates).map((g) => p.gates.failureStreak(item.id, g)), 0);
      const n = p.cfg.models?.escalateAfterFailures ?? 2;
      if (streak >= n) {
        p.ledger.append({ type: 'escalation.recommended', item: item.id, data: { streak, role } });
        run.message = `${run.message ? run.message + ' ' : ''}A gate failed ${streak} times in a row for ${item.id}: recommend switching to ${String(role || 'the role').replace(/-strong$/, '')}-strong in the agent picker${streak > n ? ', or hand it to a person (fw queue)' : ''}.`;
      }
    } catch {
      /* item may be mid-edit */
    }
  }
  const bad = p.index.refresh().problems.filter((x) => (st.touched || []).some((t) => String(x.path).endsWith(path.basename(t))));
  if (bad.length) reasons.push(`invalid memory files: ${bad.map((x) => `${x.path} (${x.problem})`).join('; ')}`);
  const watching = pending(p).filter((w) => !st.pushed || w.commit === st.pushed.commit);
  if (watching.length) reasons.push(`the build of ${watching[0].repo} ${watching[0].commit.slice(0, 7)} is still running: run fw evidence wait ${watching[0].commit.slice(0, 7)} and act on the digest`);
  const refused = st.stopRefusals || 0;
  if (reasons.length && refused < 1 && !ev.stopHookActive) {
    touchSession(p, ev, { stopRefusals: refused + 1, lastStop: nowIso() });
    p.ledger.append({ type: 'stop.refused', item: st.item, data: { reasons } });
    return { decision: 'allow', block: true, blockReason: `Not done yet: ${reasons.join(' · ')}` };
  }
  if (reasons.length) p.ledger.append({ type: 'stop.let-through', item: st.item, data: { reasons } });
  touchSession(p, ev, { stopRefusals: 0, lastStop: nowIso() });
  writeHandoff(p, ev, st, role);
  return { decision: 'allow', systemMessage: run.message };
}

function writeHandoff(p, ev, st, role) {
  let next = '';
  try {
    if (st.item && p.index.get(st.item)) next = contextPack(p, st.item, { role, budget: 800 }).next?.next || '';
  } catch {
    /* optional */
  }
  const summary = [st.item && `item ${st.item}`, role && `role ${role}`, st.touched?.length && `files: ${st.touched.slice(-8).join(', ')}`, next && `next: ${next}`].filter(Boolean).join(' · ');
  p.ledger.append({ type: 'handoff', item: st.item, data: { summary, files: st.touched?.slice(-20), next } });
}

function onSubagentStop(p, ev) {
  const st = sessionState(p);
  const summary = redact(String(ev.raw?.last_assistant_message || ev.raw?.result || ev.raw?.output || '')).slice(0, 600);
  p.ledger.append({ type: 'subagent.stopped', item: st.item, data: { role: ev.role, summary: summary || undefined } });
  return { decision: 'allow' };
}

// Working-memory summary before compaction, built from the transcript file the
// hook receives; saved to the scratch file and the ledger, loaded back next time.
function onPreCompact(p, ev) {
  const st = sessionState(p);
  const tp = ev.raw?.transcript_path || ev.raw?.transcriptPath;
  const decisions = [];
  const questions = [];
  if (tp && exists(tp)) {
    try {
      const lines = readText(tp).split('\n').filter(Boolean).slice(-400);
      for (const l of lines) {
        let txt = '';
        try {
          const j = JSON.parse(l);
          const c = j.message?.content ?? j.content ?? j.text;
          txt = Array.isArray(c) ? c.map((x) => x.text || '').join(' ') : String(c || '');
        } catch {
          txt = l;
        }
        for (const sentence of txt.split(/(?<=[.!?])\s+/)) {
          if (/\b(decided|we will|chose|going with|agreed)\b/i.test(sentence) && decisions.length < 8) decisions.push(sentence.trim().slice(0, 200));
          if (/\?\s*$/.test(sentence) && sentence.length > 20 && questions.length < 5) questions.push(sentence.trim().slice(0, 200));
        }
      }
    } catch {
      /* best effort */
    }
  }
  const md = [`# Working memory (${nowIso().slice(0, 16)})`, st.item ? `Item: ${st.item}` : '', st.role ? `Role: ${st.role}` : '', st.touched?.length ? `Files touched: ${st.touched.slice(-20).join(', ')}` : '', decisions.length ? `Decisions:\n${decisions.map((d) => `- ${redact(d)}`).join('\n')}` : '', questions.length ? `Open questions:\n${questions.map((q) => `- ${redact(q)}`).join('\n')}` : ''].filter(Boolean).join('\n');
  ensureDir(p.paths.scratch);
  atomicWrite(path.join(p.paths.scratch, `${p.session.replace(/[^A-Za-z0-9._-]/g, '_')}.md`), md + '\n');
  p.ledger.append({ type: 'session.compacted', item: st.item, data: { decisions: decisions.length, questions: questions.length, files: st.touched?.length || 0 } });
  return { decision: 'allow', context: clip(sessionContext(p, ev, { compact: true })) };
}

async function onSessionEnd(p, ev) {
  touchSession(p, ev, { ended: nowIso(), reason: ev.reason });
  if (p.policy.get('session.releaseLocksOnEnd') !== false) p.locks.releaseAll(p.session, { by: 'session-end' });
  try {
    await p.prefs.learnFromSignals();
  } catch {
    /* best effort */
  }
  p.ledger.append({ type: 'session.ended', data: { harness: ev.harness, reason: ev.reason } });
  return { decision: 'allow' };
}

// ---------- preference learning from human corrections ----------

function writesIndex(p) {
  return path.join(p.paths.cache, 'agent-writes', 'index.json');
}

function recordAgentWrite(p, abs) {
  try {
    const st = fs.statSync(abs);
    if (st.size > 300_000) return;
    const text = fs.readFileSync(abs, 'utf8');
    const h = sha256(text).slice(0, 20);
    const dir = path.join(p.paths.cache, 'agent-writes');
    ensureDir(path.join(dir, 'blobs'));
    fs.writeFileSync(path.join(dir, 'blobs', h), text);
    let idx = {};
    try {
      idx = readJson(writesIndex(p));
    } catch {
      idx = {};
    }
    idx[abs] = { hash: h, at: nowIso(), session: p.session };
    const keys = Object.keys(idx);
    if (keys.length > 300) for (const k of keys.sort((a, b) => idx[a].at.localeCompare(idx[b].at)).slice(0, keys.length - 300)) delete idx[k];
    writeJsonAtomic(writesIndex(p), idx);
  } catch {
    /* best effort */
  }
}

export function processCorrections(p) {
  if (p.cfg.preferences?.enabled === false || (p.prefs.cfg.learning || 'observe') !== 'observe') return [];
  let idx;
  try {
    idx = readJson(writesIndex(p));
  } catch {
    return [];
  }
  const found = [];
  let changed = false;
  for (const [abs, e] of Object.entries(idx)) {
    if (Date.now() - Date.parse(e.at) > 14 * 86400e3) {
      delete idx[abs];
      changed = true;
      continue;
    }
    if (!exists(abs)) continue;
    let cur;
    try {
      cur = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const h = sha256(cur).slice(0, 20);
    if (h === e.hash) continue;
    const before = readText(path.join(p.paths.cache, 'agent-writes', 'blobs', e.hash), null);
    if (before !== null) {
      const sigs = extractCorrectionSignals(abs, before, cur);
      for (const s of sigs) {
        p.prefs.addSignal({ ...s, file: toPosix(path.relative(p.root, abs)) });
        found.push(s);
      }
    }
    delete idx[abs];
    changed = true;
  }
  if (changed) writeJsonAtomic(writesIndex(p), idx);
  return found;
}

export { appendLine };
