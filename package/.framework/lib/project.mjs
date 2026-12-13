// Opens an fw project: configuration, way of working, policy, memory store,
// ledger, locks, index, gates, federation, preferences and runs.
import path from 'node:path';
import os from 'node:os';
import { findRoot, loadConfig, paths as mkPaths, VERSION, isCentral, centralProjects, engineRoot } from './config.mjs';
import { composeWay } from './profiles.mjs';
import { loadPolicyLayers, composePolicy, Policy } from './policy.mjs';
import { Ledger } from './ledger.mjs';
import { LockManager } from './locks.mjs';
import { Index } from './index.mjs';
import { Store } from './store.mjs';
import { Gates } from './gates.mjs';
import { Federation } from './federation.mjs';
import { Trace } from './trace.mjs';
import { Git } from './git.mjs';
import { Runs } from './runs.mjs';
import { Preferences } from './preferences.mjs';
import { lintFiles } from '../design/lint.mjs';
import { FwError, ensureDir, userName, hostName, exists, randomToken, readJson } from './util.mjs';

export class Project {
  constructor({ root, spoke, session, actor, role, harness, testHooks }) {
    this.root = root;
    this.spoke = spoke;
    this.cfg = loadConfig(root);
    this.paths = mkPaths(root);
    this.version = VERSION;
    this.harness = harness || process.env.FW_HARNESS || 'cli';
    this.session = session || process.env.FW_SESSION || (this.harness === 'cli' ? `cli-${userName()}-${new Date().toISOString().slice(0, 10)}` : `${this.harness}-${userName()}-${process.pid}-${randomToken(2)}`);
    const name = (actor && actor.name) || process.env.FW_ACTOR || this.personFor(userName());
    this.actor = {
      kind: (actor && actor.kind) || process.env.FW_ACTOR_KIND || (this.harness === 'cli' || this.harness === 'dashboard' ? 'human' : 'agent'),
      name,
      role: role || (actor && actor.role) || process.env.FW_ROLE || undefined,
      harness: this.harness,
      host: hostName(),
    };
    this.activeTx = new Set();
    this.testHooks = testHooks;
    this.federation = new Federation(this);
    this.way = composeWay(this.cfg, this.paths.profiles, this.federation.parentProfilesDir());
    this.policy = new Policy(composePolicy(loadPolicyLayers({ root, team: this.cfg.team || process.env.FW_TEAM, extraLayers: this.federation.parentPolicyLayers() })), { root, role: this.actor.role, installRoot: engineRoot(root) || root });
    this.ledger = new Ledger(this.paths.ledger, { session: this.session, actor: { kind: this.actor.kind, name: this.actor.name, role: this.actor.role, harness: this.harness }, redactPatterns: this.policy.get('data.redact') || [] });
    this.locks = new LockManager(this.paths.locks, {
      defaultMinutes: this.cfg.memory?.lockMinutes || 30,
      onEvent: (e) => this.ledger.append(e),
      beforeTakeover: (held) => this.store.recover({ txId: held.owner }),
    });
    this.index = new Index({ root, memoryDir: this.paths.memory, dbFile: this.paths.index, cacheFile: this.paths.indexJson, project: this });
    this.store = new Store(this);
    this.gates = new Gates(this);
    this.git = new Git(root);
    this.trace = new Trace(this);
    this.runs = new Runs(this);
    this.prefs = new Preferences({ project: this });
    this.designLint = { lintFiles };
  }

  personFor(osUser) {
    for (const [name, p] of Object.entries(this.cfg.people || {})) if (name === osUser || (p.accounts || []).includes(osUser)) return name;
    return osUser;
  }

  rolesOf(name) {
    const own = this.cfg.people?.[name]?.roles;
    if (own?.length) return own;
    return this.way?.team?.everyoneHas || [];
  }

  areaFor(spec) {
    if (spec.component && this.cfg.components?.[spec.component]?.area) return this.cfg.components[spec.component].area;
    if (this.spoke?.component && this.cfg.components?.[this.spoke.component]?.area) return this.cfg.components[this.spoke.component].area;
    return this.cfg.project.defaultArea || null;
  }

  componentForPath(file) {
    const rel = path.relative(this.root, path.resolve(this.spoke?.path || this.root, file)).split(path.sep).join('/');
    for (const [name, c] of Object.entries(this.cfg.components || {})) {
      for (const g of [].concat(c.paths || [])) {
        if (rel === g || rel.startsWith(g.replace(/\/?\*\*.*$/, '') + '/')) return name;
      }
    }
    return this.spoke?.component || null;
  }

  summary() {
    const idx = this.index.ensure();
    return {
      fw: this.version,
      project: this.cfg.project,
      root: this.root,
      spoke: this.spoke,
      way: Object.fromEntries(['documents', 'methodology', 'team', 'topology'].map((k) => [k, this.way[k].name])),
      autonomy: this.cfg.autonomy,
      session: this.session,
      actor: this.actor,
      stats: idx.stats(),
      ...(isCentral(this.cfg) ? { projects: centralProjects(this.root, this.cfg).map((c) => ({ key: c.key, path: c.path })) } : {}),
      ...(this.cfg.federation?.role === 'child' && this.federation.parentRoot() ? { partOf: { key: this.cfg.federation.parent.key, root: this.federation.parentRoot() } } : {}),
    };
  }
}

export function openProject(opts = {}) {
  const found = findRoot(opts.cwd || process.cwd(), { project: opts.project });
  if (!found) throw new FwError('E_NO_PROJECT', 'no fw hub here. Run "fw init" in your spec repo (or a parent folder), link a code repo with "fw link", or set FW_ROOT.');
  const p = new Project({ ...opts, root: found.root, spoke: found.spoke });
  ensureDir(p.paths.memory);
  if (!opts.noRecover) {
    try {
      p.store.recover();
    } catch {
      /* doctor reports */
    }
  }
  return p;
}

export function tryOpenProject(opts = {}) {
  try {
    return openProject(opts);
  } catch (e) {
    if (e.code === 'E_NO_PROJECT') return null;
    throw e;
  }
}
