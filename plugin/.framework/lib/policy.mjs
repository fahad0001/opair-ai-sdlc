// Guardrails: layered, declarative policy evaluated in hooks, the MCP server,
// the CLI and connectors.
//
// Out of the box the framework allows everything except writing its own internal files
// directly. Organisations and teams add restrictions in layers:
//
//   built-in defaults
//   < organisation   FW_ORG_POLICY=<file or URL-free path>, or ~/.config/fw/policy.yaml
//   < project        project/policy.yaml              (committed)
//   < team           project/teams/<team>/policy.yaml (selected by FW_TEAM or config)
//   < local          project/policy.local.yaml        (gitignored; may only tighten when org enforces)
//
// A layer may list keys in `enforce`. For an enforced key, later layers can
// only tighten: deny/ask/readonly lists are unioned, allow lists intersected,
// booleans and limits keep the stricter value. Unenforced keys are overridden
// normally, except deny/ask/readonly lists, which always accumulate.
import os from 'node:os';
import path from 'node:path';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { exists, readText, isObj, clone, matchAny, matchCommand, getPath, toPosix, FwError } from './util.mjs';
import { FRAMEWORK_DIR } from './config.mjs';

export const DEFAULT_POLICY = {
  policy: 1,
  mode: 'open', // open | guarded | strict  (informational; presets set the rules)
  enforce: [],
  tools: { deny: [], ask: [], allow: [] },
  paths: {
    deny: [],
    ask: [],
    // Managed framework files, the ledger and the cache are written by fw only.
    readonly: ['memory/ledger/**', 'memory/baselines/**', '.fw-cache/**', '**/memory/ledger/**', '**/memory/baselines/**', '**/.fw-cache/**', '.framework/**', '.githooks/**', '.github/agents/**', '.github/skills/**', '.github/hooks/**', '.github/instructions/fw-*', '.github/prompts/fw-*', '.claude/agents/**', '.claude/commands/fw-*', '.claude/skills/**', '.opencode/agents/**', '.opencode/commands/fw-*', '.opencode/plugins/fw*', '.codex/agents/**', '.agents/skills/**'],
    // Personal tokens: only fw reads .env.
    readDeny: ['.env', '**/.env', '**/.env.*'],
  },
  // Commands that would print tokens never run from an agent.
  shell: { deny: ['*cat *.env*', '*type *.env*', '*Get-Content *.env*', '*gc *.env*', 'printenv*', 'env', 'env |*', '*Get-ChildItem env:*', '*gci env:*', '*dir env:*', 'set', '*echo $*TOKEN*', '*echo %*TOKEN*%*'], ask: [], allow: [] },
  network: { allow: [], deny: [] },
  mcp: { allow: [], deny: [] },
  memory: { directEdits: 'propose', requireProposal: [] },
  // v4 write scopes. Each role changes memory through fw propose, limited to
  // its memory types; file writes are limited to its paths. People are not
  // limited here; organisations add their own limits in policy layers.
  roles: {
    conductor: { tools: { deny: ['write'] }, memoryTypes: [] },
    'business-analyst': { tools: { deny: ['write'] }, memoryTypes: ['feature', 'knowledge', 'risk'] },
    'requirements-engineer': { tools: { deny: ['write'] }, memoryTypes: ['requirement', 'test'] },
    architect: { tools: { deny: ['write'] }, memoryTypes: ['decision', 'design', 'test', 'rule', 'knowledge', 'requirement'], requirementFields: ['designImpact'] },
    developer: { paths: { deny: ['memory/**', 'project/**', 'prototypes/**'] }, memoryTypes: ['test', 'knowledge', 'learning'] },
    verifier: { tools: { deny: ['write'] }, memoryTypes: ['finding'] },
    'ux-prototyper': { write: ['prototypes/**', 'DESIGN.md', '**/DESIGN.md'], memoryTypes: ['prototype', 'decision'] },
    'log-reader': { tools: { deny: ['write'] }, memoryTypes: [] },
    researcher: { tools: { deny: ['write'] }, memoryTypes: [] },
    'design-critic': { tools: { deny: ['write'] }, memoryTypes: [] },
    'tracker-writer': { tools: { deny: ['write'] }, memoryTypes: [] },
    'learning-extractor': { tools: { deny: ['write'] }, memoryTypes: ['learning'] },
    'lint-fixer': { paths: { deny: ['memory/**', 'project/**'] }, memoryTypes: [] },
    'test-tagger': { write: ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', '**/__tests__/**', '**/e2e/**'], memoryTypes: ['test'] },
    // A session no framework agent registered (plain agent mode). Open by default;
    // the guarded, strict and regulated presets make it read-only, as v4 suggests.
    unknown: {},
  },
  approvals: { separationOfDuties: null, humansOnly: [] },
  overrides: { allowed: true, forbid: [], requireRole: [], requireEvidence: true, expiresDays: 0 },
  models: { allow: [], deny: [] },
  connectors: { allow: [], deny: [], dryRunOnly: false, allowWrite: true },
  checks: { scripts: true, timeoutSec: 120 },
  data: { redact: [], blockSecretsInMemory: false },
  session: { releaseLocksOnEnd: true },
  dashboard: { allowRemote: false, actions: true },
  // Agent CLIs, agent SDKs and the MCP server. All allowed; set one to false, or
  // list "cli:<name>" / "sdk:<name>" in allow or deny (globs work: "sdk:*").
  runtime: { cli: true, sdk: true, mcp: true, allow: [], deny: [] },
};

const UNION = new Set(['deny', 'ask', 'readonly', 'readDeny', 'forbid', 'requireProposal', 'redact', 'locked', 'humansOnly']);
const INTERSECT = new Set(['allow']);
const STRICTER_BOOL = { 'overrides.allowed': false, 'connectors.dryRunOnly': true, 'connectors.allowWrite': false, 'checks.scripts': false, 'overrides.requireEvidence': true, 'dashboard.allowRemote': false, 'dashboard.actions': false, 'data.blockSecretsInMemory': true, 'runtime.cli': false, 'runtime.sdk': false, 'runtime.mcp': false };
const DIRECT_EDIT_RANK = { deny: 0, propose: 1, lock: 2, allow: 3 };

function enforcedPrefix(enforced, keyPath) {
  return enforced.some((e) => keyPath === e || keyPath.startsWith(e + '.') || e.startsWith(keyPath + '.'));
}

function mergeLayer(base, over, enforced, prefix = '') {
  const out = clone(base) || {};
  for (const [k, v] of Object.entries(over || {})) {
    if (k === 'enforce' || k === 'extends') continue;
    const key = prefix ? `${prefix}.${k}` : k;
    const locked = enforced.some((e) => key === e || key.startsWith(e + '.'));
    const b = out[k];
    if (isObj(v) && isObj(b)) {
      out[k] = mergeLayer(b, v, enforced, key);
    } else if (Array.isArray(v) && UNION.has(k)) {
      out[k] = [...new Set([...(b || []), ...v])];
    } else if (Array.isArray(v) && INTERSECT.has(k)) {
      if (locked && Array.isArray(b) && b.length) out[k] = v.length ? b.filter((x) => v.includes(x)) : b;
      else out[k] = v.slice();
    } else if (locked) {
      if (key in STRICTER_BOOL) out[k] = b === STRICTER_BOOL[key] || v === STRICTER_BOOL[key] ? STRICTER_BOOL[key] : b;
      else if (key === 'memory.directEdits') out[k] = DIRECT_EDIT_RANK[v] < DIRECT_EDIT_RANK[b] ? v : b;
      else if (typeof b === 'number' && typeof v === 'number') out[k] = b === 0 ? v : v === 0 ? b : Math.min(b, v);
      // other enforced scalars keep the lower layer's value
    } else {
      out[k] = clone(v);
    }
  }
  return out;
}

export function loadPolicyLayers({ root, team, extraLayers = [] }) {
  const layers = [{ name: 'default', policy: DEFAULT_POLICY }];
  const orgFile = process.env.FW_ORG_POLICY || path.join(os.homedir(), '.config', 'fw', 'policy.yaml');
  // A layer may start from a preset (`extends: guarded`): the preset chain is
  // inserted just before the layer that names it.
  const presets = (name, seen = new Set()) => {
    if (!name || seen.has(name)) return [];
    seen.add(name);
    const f = path.join(FRAMEWORK_DIR, 'policies', `${name}.yaml`);
    if (!exists(f)) throw new FwError('E_POLICY', `unknown policy preset "${name}" (open, guarded, strict, regulated)`);
    const pol = yamlParse(readText(f)) || {};
    return [...presets(pol.extends, seen), { name: `preset:${name}`, file: f, policy: pol }];
  };
  const add = (name, file) => {
    if (file && exists(file)) {
      let pol;
      try {
        pol = yamlParse(readText(file)) || {};
      } catch (e) {
        throw new FwError('E_POLICY', `${file}: ${e.message}`);
      }
      layers.push(...presets(pol.extends), { name, file, policy: pol });
    }
  };
  add('organisation', orgFile);
  for (const l of extraLayers) layers.push(l); // e.g. federation parent policy
  if (root) {
    add('project', path.join(root, 'project', 'policy.yaml'));
    const t = team || process.env.FW_TEAM;
    if (t) add(`team:${t}`, path.join(root, 'project', 'teams', t, 'policy.yaml'));
    add('local', path.join(root, 'project', 'policy.local.yaml'));
  }
  return layers;
}

export function composePolicy(layers) {
  let eff = {};
  let enforced = [];
  for (const l of layers) {
    eff = mergeLayer(eff, l.policy, enforced);
    enforced = [...new Set([...enforced, ...(l.policy.enforce || [])])];
  }
  eff.enforce = enforced;
  eff.__layers = layers.map((l) => ({ name: l.name, file: l.file }));
  return eff;
}

// Canonical tool kinds used by adapters: shell, read, write, search, web, mcp, agent, other.
export class Policy {
  constructor(effective, { root, role, installRoot } = {}) {
    this.p = effective;
    this.root = root;
    this.role = role;
    // A project of a central spec repo: managed files sit at the repository root.
    this.installRoot = installRoot && installRoot !== root ? installRoot : null;
  }

  // The path relative to the project and, for a path outside it, relative to the
  // installation root too, so protected root files stay protected from a project.
  relPaths(p) {
    const rp = this.relPath(p);
    if (!this.installRoot || !rp.startsWith('..')) return [rp];
    const abs = path.isAbsolute(p) ? p : path.resolve(this.root || process.cwd(), p);
    return [rp, toPosix(path.relative(this.installRoot, abs)) || '.'];
  }

  roleRules(role = this.role) {
    return (role && this.p.roles?.[role]) || {};
  }

  relPath(p) {
    if (!p) return p;
    const abs = path.isAbsolute(p) ? p : path.resolve(this.root || process.cwd(), p);
    return toPosix(path.relative(this.root || process.cwd(), abs)) || '.';
  }

  // Returns { decision: allow|deny|ask, reason, rule }
  decideTool({ kind, name, command, paths = [], url, server, role = this.role }) {
    const P = this.p;
    const rr = this.roleRules(role);
    const deny = (rule, reason) => ({ decision: 'deny', rule, reason });
    const ask = (rule, reason) => ({ decision: 'ask', rule, reason });
    const toolDeny = [...(P.tools?.deny || []), ...(rr.tools?.deny || [])];
    const toolAsk = [...(P.tools?.ask || []), ...(rr.tools?.ask || [])];
    const toolAllow = rr.tools?.allow?.length ? rr.tools.allow : P.tools?.allow || [];
    const names = [name, kind, server && `mcp:${server}`].filter(Boolean);
    let m = names.find((n) => toolDeny.some((d) => matchCommand(n, [d])));
    if (m) return deny('tools.deny', `the "${m}" tool is denied by policy${role ? ` for role ${role}` : ''}`);
    if (toolAllow.length && !names.some((n) => toolAllow.some((a) => matchCommand(n, [a])))) return deny('tools.allow', `"${name}" is not in the allowed tools list`);
    if (kind === 'shell' && command) {
      const sd = matchCommand(command, [...(P.shell?.deny || []), ...(rr.shell?.deny || [])]);
      if (sd) return deny('shell.deny', `command matches denied pattern ${sd}`);
      const sa = rr.shell?.allow?.length ? rr.shell.allow : P.shell?.allow || [];
      if (sa.length && !matchCommand(command, sa)) return deny('shell.allow', 'command is not in the allowed commands list');
      const sk = matchCommand(command, [...(P.shell?.ask || []), ...(rr.shell?.ask || [])]);
      if (sk) return ask('shell.ask', `command matches ${sk}, which needs confirmation`);
    }
    if (kind === 'mcp' && server) {
      if ((P.mcp?.deny || []).includes(server)) return deny('mcp.deny', `MCP server "${server}" is denied by policy`);
      if (P.mcp?.allow?.length && !P.mcp.allow.includes(server) && server !== 'fw') return deny('mcp.allow', `MCP server "${server}" is not allowed`);
    }
    if (kind === 'web' && url) {
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        host = String(url);
      }
      const hit = (list) => list.find((d) => host === d || host.endsWith('.' + d) || matchCommand(host, [d]));
      if (hit(P.network?.deny || [])) return deny('network.deny', `${host} is denied by policy`);
      if (P.network?.allow?.length && !hit(P.network.allow)) return deny('network.allow', `${host} is not in the allowed domains`);
    }
    for (const raw of paths) {
      const cands = this.relPaths(raw);
      const rp = cands[0];
      const isWrite = kind === 'write';
      const first = (globs) => {
        for (const c of cands) {
          const g = matchAny(c, globs);
          if (g) return [c, g];
        }
        return null;
      };
      const pd = first([...(P.paths?.deny || []), ...(rr.paths?.deny || [])]);
      if (pd) return deny('paths.deny', `${pd[0]} matches denied path ${pd[1]}`);
      if (!isWrite) {
        const rd = first(P.paths?.readDeny || []);
        if (rd) return deny('paths.readDeny', `${rd[0]} may not be read (${rd[1]})`);
      }
      if (isWrite) {
        const ro = first(P.paths?.readonly || []);
        if (ro) return deny('paths.readonly', `${ro[0]} is read-only (${ro[1]}); ${/(^|\/)memory\//.test(ro[0]) ? 'change memory with fw propose' : 'change it outside the agent'}`);
        if (rr.write?.length && !matchAny(rp, rr.write)) return deny(`roles.${role}.write`, `role ${role} may write only ${rr.write.join(', ')}`);
        const pa = matchAny(rp, [...(P.paths?.ask || []), ...(rr.paths?.ask || [])]);
        if (pa) return ask('paths.ask', `${rp} matches ${pa}, which needs confirmation`);
      }
    }
    if (toolAsk.length) {
      m = names.find((n) => toolAsk.some((d) => matchCommand(n, [d])));
      if (m) return ask('tools.ask', `the "${m}" tool needs confirmation`);
    }
    return { decision: 'allow' };
  }

  canOverride(check, { role, evidence } = {}) {
    const o = this.p.overrides || {};
    if (!o.allowed) return { ok: false, reason: 'overrides are disabled by policy' };
    if ((o.forbid || []).includes(check)) return { ok: false, reason: `check "${check}" may not be overridden` };
    if (o.requireRole?.length && !o.requireRole.includes(role)) return { ok: false, reason: `only ${o.requireRole.join(', ')} may override` };
    if (o.requireEvidence && !evidence) return { ok: false, reason: 'an override needs evidence (a link, file or explanation of how the risk is covered)' };
    return { ok: true };
  }

  memoryMode(role = this.role) {
    if ((this.p.memory?.requireProposal || []).includes(role)) return 'propose';
    return this.roleRules(role).memory || this.p.memory?.directEdits || 'lock';
  }

  connectorAllowed(name, { write } = {}) {
    const c = this.p.connectors || {};
    if ((c.deny || []).includes(name)) return { ok: false, reason: `connector ${name} is denied by policy` };
    if (c.allow?.length && !c.allow.includes(name)) return { ok: false, reason: `connector ${name} is not allowed` };
    if (write && (c.dryRunOnly || c.allowWrite === false)) return { ok: false, dryRun: true, reason: 'connectors may only dry-run under this policy' };
    return { ok: true };
  }

  modelAllowed(model) {
    const m = this.p.models || {};
    if ((m.deny || []).some((d) => matchCommand(model, [d]))) return false;
    if (m.allow?.length) return m.allow.some((a) => matchCommand(model, [a]));
    return true;
  }

  explain() {
    const P = this.p;
    const lines = [`Policy mode: ${P.mode}. Layers: ${P.__layers.map((l) => l.name).join(' < ')}.`];
    const list = (label, v) => v?.length && lines.push(`- ${label}: ${v.join(', ')}`);
    list('Denied tools', P.tools?.deny);
    list('Tools needing confirmation', P.tools?.ask);
    list('Denied commands', P.shell?.deny);
    list('Commands needing confirmation', P.shell?.ask);
    list('Allowed commands only', P.shell?.allow);
    list('Denied paths', P.paths?.deny);
    list('Read-only paths', P.paths?.readonly);
    list('Allowed domains only', P.network?.allow);
    list('Denied domains', P.network?.deny);
    list('Denied MCP servers', P.mcp?.deny);
    list('Enforced by a lower layer', P.enforce);
    lines.push(`- Memory direct edits: ${P.memory?.directEdits}; overrides ${P.overrides?.allowed ? 'allowed' + (P.overrides.requireEvidence ? ' with evidence' : '') : 'disabled'}`);
    const rr = this.roleRules();
    if (this.role && Object.keys(rr).length) lines.push(`- Role ${this.role}: ${JSON.stringify(rr)}`);
    return lines.join('\n');
  }

  get(key) {
    return getPath(this.p, key);
  }
}
