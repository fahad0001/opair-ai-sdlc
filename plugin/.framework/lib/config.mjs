// Hub discovery, configuration and the v4 folder layout.
//
// A hub (the spec repo of a project) is the nearest folder with
// `project/fw.config.json`. A code repo (a spoke) holds `.fw/repo.json`, whose
// `specRepo` points at its hub. FW_ROOT overrides discovery.
//
//   <hub>/
//     .github/ .claude/ .opencode/ .codex/   managed: agents, skills, prompts, instructions, hooks
//     .framework/                            managed: fw engine, schemas, templates, workflows, framework.lock
//     .githooks/                             managed: pre-commit, commit-msg, pre-push
//     project/                               owned: fw.config.json, policy, overlays, mappings, profiles, connectors
//     memory/spec/                           owned: features, requirements, decisions, design, tests, prototypes
//     memory/knowledge/                      owned: project and per-component knowledge, rules, learnings
//     memory/ledger/                         owned: one JSONL file per item per session
//     prototypes/                            owned: prototype workspace
//     .fw-cache/                             not committed: graph index, locks, journals, evidence, dashboard
//     .env                                   not committed: personal tokens, read only by fw
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exists, readText, readJson, atomicWrite, FwError, deepMerge } from './util.mjs';

export const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const FRAMEWORK_DIR = path.resolve(ENGINE_DIR, '..');
export const VERSION = '4.0.0';
export const SCHEMA = 4;

export const DEFAULT_CONFIG = {
  schema: SCHEMA,
  project: { key: 'PROJ', name: 'Project', defaultArea: null },
  way: { documents: 'ieee', methodology: 'kanban', team: 'solo', topology: 'single-repo' },
  repos: [],
  components: {},
  federation: { role: 'standalone', children: [] },
  people: {},
  memory: { lockMinutes: 30 },
  ids: { length: 4 },
  verify: { default: [] },
  models: {
    tiers: {
      light: { copilot: [], claude: ['haiku'], opencode: [], codex: [] },
      standard: { copilot: [], claude: ['sonnet'], opencode: [], codex: [] },
      strong: { copilot: [], claude: ['opus'], opencode: [], codex: [] },
    },
    roles: {
      conductor: 'light',
      helpers: 'light',
      'business-analyst': 'standard',
      'requirements-engineer': 'standard',
      developer: 'standard',
      'ux-prototyper': 'standard',
      architect: 'strong',
      verifier: 'strong',
    },
    policy: { light: 'required', standard: 'required', strong: 'preferred' },
    escalateAfterFailures: 2,
    contextBudget: { developer: 4000, verifier: 6000, default: 3000 },
  },
  gates: { coverageMin: 85, mutationOnChanged: { mode: 'report', breakBelow: 70 }, verifyLoops: 3 },
  evidence: { watch: { pollSeconds: [30, 120], giveUpMinutes: 60, digestMaxBytes: 2048 }, sources: [], notify: ['dashboard'] },
  deliverables: {},
  connectors: {},
  embeddings: { provider: 'off', model: null, endpoint: null, command: null, dim: null },
  autonomy: {
    level: 'A0', // A0 assist, A1 propose, A2 execute, A3 deliver
    byPriority: { P0: 'A1' },
    formation: 'auto',
    effort: [
      { when: 'trivial', formation: 'solo', note: 'one fact or one-line fix: no team' },
      { when: 'small', formation: 'pair', note: 'builder plus a fresh-context verifier' },
      { when: 'medium', formation: 'squad', note: 'conductor, read-only researchers, one builder, verifier' },
      { when: 'large', formation: 'swarm', note: 'conductor plus one squad per slice, each slice leased to one builder' },
    ],
    budgets: { attempts: 3, minutes: 45, credits: null },
    killSwitch: false,
    humanDecisions: ['scope-change', 'new-dependency', 'public-api-change', 'data-migration', 'security-exception', 'spend', 'publish', 'irreversible'],
    stopLoop: true,
    protectAcceptance: true,
  },
  // Everything is on; switch a capability off here, or forbid it for everyone in policy (runtime).
  capabilities: { mcp: true, headless: true, sdk: true, hubCi: false, centralGraph: false },
  // Unattended runs through agent CLIs (fw run-agent) and agent SDKs (sdk/, fw run-agent --sdk).
  runtime: {
    defaultCli: null, // first installed harness that has a CLI when null
    followUps: 1, // SDK runs without a stop hook: how often the definition-of-done check may send the agent back
    cli: {
      claude: { permissionMode: 'acceptEdits', allowedTools: ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__fw'], maxTurns: null, model: null, extraArgs: [] },
      copilot: { allowAllTools: true, allowTools: [], model: null, extraArgs: [] },
      codex: { sandbox: 'workspace-write', model: null, extraArgs: [] },
      opencode: { model: null, extraArgs: [] },
    },
    sdk: {
      claude: { permissionMode: 'acceptEdits', allowedTools: ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__fw'], model: null },
      copilot: { model: null },
      codex: { sandboxMode: 'workspace-write', model: null },
      opencode: { model: null },
    },
    commands: {}, // replace a whole CLI command line: { "claude": "my-wrapper -p {prompt} --agent {agent}" }
  },
  trace: { code: [], tests: [], ignore: [] },
  preferences: { enabled: true, learning: 'observe', scopes: ['user', 'project', 'team'], autoPromote: true, promoteAt: { confidence: 0.8, evidence: 3 }, decayDays: 0, budgetTokens: 600 },
  design: { system: 'DESIGN.md', hook: 'warn', widths: [360, 390, 768, 1024, 1280, 1440], uiGlobs: ['**/*.{html,htm,css,scss,jsx,tsx,vue,svelte,astro}'] },
  harnesses: ['copilot'],
  dashboard: { port: 4870, host: '127.0.0.1' },
};

const CONFIG_REL = path.join('project', 'fw.config.json');
const LINK_REL = path.join('.fw', 'repo.json');

export function isHub(dir) {
  return exists(path.join(dir, CONFIG_REL));
}

// The folder whose .framework/ holds the engine for a hub: the hub itself, or
// the central spec repo above it (projects/<key>/ share one installation).
export function engineRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (exists(path.join(dir, '.framework', 'fw.mjs'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// A central spec repo: one repository, the framework installed once at its root,
// and one project per folder under projects/<key>/ (federation children).
export function isCentral(cfg) {
  return cfg?.way?.topology === 'central';
}

export function centralProjects(root, cfg = loadConfig(root)) {
  return (cfg.federation?.children || []).map((c) => ({ key: c.key, path: c.path, root: path.resolve(root, c.path) })).filter((c) => c.key && c.path);
}

export function childRoot(root, key, cfg = loadConfig(root)) {
  const k = String(key).toLowerCase();
  const c = centralProjects(root, cfg).find((x) => String(x.key).toLowerCase() === k);
  if (c && isHub(c.root)) return c.root;
  const guess = path.join(root, cfg.central?.projectsDir || 'projects', k);
  return isHub(guess) ? guess : null;
}

// A central root selects one of its projects: { project } (the --project flag),
// FW_PROJECT, or a code repo link's "project". Elsewhere the hub found is the hub.
function selectProject(root, key, { strict = false } = {}) {
  if (!key) return root;
  const cfg = loadConfig(root);
  if (!isCentral(cfg)) return root;
  const child = childRoot(root, key, cfg);
  if (child) return child;
  if (strict) throw new FwError('E_NO_PROJECT', `no project "${key}" in the central spec repo ${root}; projects: ${centralProjects(root, cfg).map((c) => c.key).join(', ') || 'none yet (fw project new <KEY>)'}`);
  return root;
}

export function findRoot(start = process.cwd(), { project } = {}) {
  const want = project || process.env.FW_PROJECT || null;
  if (process.env.FW_ROOT) {
    const r = path.resolve(process.env.FW_ROOT);
    if (!isHub(r)) throw new FwError('E_NO_PROJECT', `FW_ROOT=${r} has no ${CONFIG_REL}`);
    return { root: selectProject(r, want, { strict: true }), spoke: null };
  }
  let dir = path.resolve(start);
  for (;;) {
    if (isHub(dir)) return { root: selectProject(dir, want, { strict: !!want }), spoke: null };
    const link = path.join(dir, LINK_REL);
    if (exists(link)) {
      const l = readJson(link);
      const hub = path.resolve(dir, l.specRepo || l.hub || '..');
      if (!isHub(hub)) throw new FwError('E_HUB_MISSING', `${link} points to ${hub}, which has no ${CONFIG_REL}. Clone the spec repo next to this repo or fix "specRepo".`);
      return { root: selectProject(hub, want || l.project, { strict: !!want }), spoke: { path: dir, component: l.component, name: l.name || path.basename(dir), link: l } };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(root) {
  const file = path.join(root, CONFIG_REL);
  let raw;
  try {
    raw = JSON.parse(readText(file));
  } catch (e) {
    throw new FwError('E_CONFIG', `${file} is not valid JSON: ${e.message}`);
  }
  if (raw.schema && raw.schema !== SCHEMA) throw new FwError('E_CONFIG_VERSION', `${CONFIG_REL} declares schema ${raw.schema}; this engine reads schema ${SCHEMA}. Run "fw upgrade" to migrate.`);
  return deepMerge(DEFAULT_CONFIG, raw);
}

export function saveConfig(root, cfg) {
  atomicWrite(path.join(root, CONFIG_REL), JSON.stringify(cfg, null, 2) + '\n');
}

export function paths(root) {
  const project = path.join(root, 'project');
  const memory = path.join(root, 'memory');
  const cache = path.join(root, '.fw-cache');
  return {
    root,
    project,
    config: path.join(project, 'fw.config.json'),
    policy: path.join(project, 'policy.yaml'),
    policyLocal: path.join(project, 'policy.local.yaml'),
    profiles: path.join(project, 'profiles'),
    overlays: path.join(project, 'overlays'),
    mappings: path.join(project, 'mappings'),
    connectors: path.join(project, 'connectors'),
    checks: path.join(project, 'checks'),
    teams: path.join(project, 'teams'),
    memory,
    spec: path.join(memory, 'spec'),
    knowledge: path.join(memory, 'knowledge'),
    ledger: path.join(memory, 'ledger'),
    baselines: path.join(memory, 'baselines'),
    proposals: path.join(memory, 'proposals'),
    runs: path.join(memory, 'runs'),
    aliases: path.join(memory, 'aliases.csv'),
    prototypes: path.join(root, 'prototypes'),
    cache,
    index: path.join(cache, 'index.sqlite'),
    indexJson: path.join(cache, 'index.json'),
    locks: path.join(cache, 'locks'),
    tx: path.join(cache, 'tx'),
    sessions: path.join(cache, 'sessions'),
    scratch: path.join(cache, 'scratch'),
    history: path.join(cache, 'history'),
    evidence: path.join(cache, 'evidence'),
    out: path.join(cache, 'out'),
    framework: path.join(root, '.framework'),
    lock: path.join(root, '.framework', 'framework.lock'),
    env: path.join(root, '.env'),
  };
}

// Personal tokens live in the hub's gitignored .env and are read only by fw.
export function readEnv(root) {
  const out = {};
  const file = path.join(root, '.env');
  if (!exists(file)) return out;
  for (const line of readText(file).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

export function secret(root, name) {
  return process.env[name] ?? readEnv(root)[name];
}
