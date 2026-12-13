// Connector SDK. A connector moves information between the framework memory and another
// tool (issue trackers, ALM, wikis, CI, quality gates). Connectors are plain ES
// modules; organisations add their own in project/connectors/<name>.mjs.
//
// export default {
//   name, title,
//   describe()                       -> { capabilities: [evidence|status|publish|pull|push], config: { key: description } }
//   checkConfig(config, env)         -> [problems]
//   // Evidence: build, test and quality results for one pushed commit of one code repo.
//   async commitEvidence(ctx, { repo, commit, branch }) -> [{ kind: build|static|quality|tests, system, result: pass|fail|running|none, key, url,
//                                                            tests: { passed, failed }, failedTests: [{ name, error }], logExcerpt, newCoverage, conditions }]
//   async commitStatus(ctx, { repo, commit })           -> { successful, failed, inProgress, done }   (build statuses the git host holds for the commit)
//   // Deliverables: payloads come from a mapping (project/mappings/<connector>/<deliverable>.yaml).
//   async publishItems(ctx, { payloads, config, dryRun }) -> { actions: [{ item, key, remote, action }] }
//   async pullStates(ctx, { refs })                       -> { states: [{ item, key, remote, state }] }
//   // Older generic calls, still supported:
//   async push(ctx, { items, dryRun }), async pull(ctx, { dryRun }), async evidence(ctx, { item }), async publish(ctx, { doc, dryRun })
// }
// ctx: { project, name, config, env, secret(key), fetch, map (remote IDs from memory/aliases/<name>.json) }
//
// Every write defaults to a dry run; pass --apply (CLI) or dryRun:false (MCP),
// and the policy may forbid writes entirely (connectors.dryRunOnly).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists, readText, readJson, writeJsonAtomic, FwError, ensureDir } from '../util.mjs';

export const BUILTIN = ['markdown', 'jira', 'github', 'gitlab', 'azure-devops', 'polarion', 'confluence', 'jenkins', 'bamboo', 'sonarqube', 'bitbucket-server'];

export function loadEnv(root) {
  const env = { ...process.env };
  const f = path.join(root, '.env');
  if (exists(f)) {
    for (const line of readText(f).split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)\s*$/);
      if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

export async function loadConnector(project, name) {
  const custom = path.join(project.paths.connectors, `${name}.mjs`);
  if (exists(custom)) return (await import(pathToFileURL(custom).href)).default;
  if (!BUILTIN.includes(name)) throw new FwError('E_NOT_FOUND', `unknown connector "${name}". Built-in: ${BUILTIN.join(', ')}; or add project/connectors/${name}.mjs`);
  return (await import(`./${name}.mjs`)).default;
}

export function connectorContext(project, name, { fetchImpl } = {}) {
  const config = project.cfg.connectors?.[name] || {};
  const env = loadEnv(project.root);
  const mapFile = path.join(project.paths.memory, 'aliases', `${name}.json`);
  const map = exists(mapFile) ? readJson(mapFile) : {};
  return {
    project,
    name,
    config,
    env,
    secret: (key) => env[config[key] || key],
    fetch: fetchImpl || globalThis.fetch,
    map,
    saveMap() {
      ensureDir(path.dirname(mapFile));
      writeJsonAtomic(mapFile, map);
    },
    log: [],
  };
}

export async function http(ctx, method, url, { body, headers = {}, auth } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
  if (auth?.bearer) h.Authorization = `Bearer ${auth.bearer}`;
  if (auth?.basic) h.Authorization = `Basic ${Buffer.from(auth.basic).toString('base64')}`;
  if (auth?.header) Object.assign(h, auth.header);
  const res = await ctx.fetch(url, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* text */
  }
  if (!res.ok) throw new FwError('E_CONNECTOR', `${ctx.name}: ${method} ${url.replace(/\?.*/, '')} failed with ${res.status}: ${typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200)}`, { status: res.status });
  return data;
}

export function requireConfig(config, env, keys) {
  const problems = [];
  for (const k of keys) {
    if (k.endsWith('Env')) {
      if (!config[k]) problems.push(`set connectors.<name>.${k} to the name of the environment variable holding the secret`);
      else if (!env[config[k]]) problems.push(`environment variable ${config[k]} is not set (put it in .env, which is gitignored)`);
    } else if (!config[k]) problems.push(`set connectors.<name>.${k}`);
  }
  return problems;
}

export function itemText(project, id, sections) {
  const item = project.store.get(id);
  const secs = (sections || Object.keys(item.sections)).filter((s) => s && item.sections[s] && !/^<!--/.test(item.sections[s].trim()));
  return { item, text: secs.map((s) => `${s}\n${item.sections[s]}`).join('\n\n') };
}

export async function runConnector(project, name, action, opts = {}) {
  const conn = await loadConnector(project, name);
  const ctx = connectorContext(project, name, opts);
  const problems = conn.checkConfig ? conn.checkConfig(ctx.config, ctx.env) : [];
  if (problems.length && action !== 'describe') throw new FwError('E_CONFIG', `${name} is not configured: ${problems.join('; ')}`);
  const write = ['push', 'publish', 'publishItems'].includes(action) || (action === 'pull' && opts.apply);
  const allowed = project.policy.connectorAllowed(name, { write });
  if (!allowed.ok && !allowed.dryRun) throw new FwError('E_POLICY', allowed.reason);
  const dryRun = opts.dryRun !== false || !allowed.ok;
  if (action === 'describe') return { ...conn.describe(), problems };
  if (typeof conn[action] !== 'function') throw new FwError('E_INPUT', `${name} does not support ${action}`);
  let result = await conn[action](ctx, { ...opts, dryRun });
  if (Array.isArray(result)) result = { results: result };
  if (!dryRun && !['commitEvidence', 'commitStatus'].includes(action)) ctx.saveMap();
  if (!['commitEvidence', 'commitStatus', 'pullStates'].includes(action)) project.ledger.append({ type: `connector.${action}`, data: { connector: name, dryRun, count: (result.actions || result.changes || []).length } });
  return { connector: name, action, dryRun, policy: allowed.ok ? undefined : allowed.reason, ...result };
}
