// GitHub: check runs for a commit as build evidence; issues as a tracker target.
// config: { apiUrl? (default https://api.github.com), repo: owner/name, tokenEnv: GITHUB_TOKEN }
import { http, requireConfig } from './sdk.mjs';

const api = (c) => (c.apiUrl || 'https://api.github.com').replace(/\/$/, '');
const auth = (ctx) => ({ bearer: ctx.secret('tokenEnv'), header: { 'X-GitHub-Api-Version': '2022-11-28' } });

export default {
  name: 'github',
  title: 'GitHub',
  describe: () => ({ capabilities: ['evidence', 'status', 'publishItems', 'pullStates'], config: { apiUrl: 'API base (GitHub Enterprise: https://<host>/api/v3)', repo: 'owner/name (or per code repo: evidence.githubRepo)', tokenEnv: 'env var with a token (e.g. GITHUB_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['tokenEnv']),
  async commitStatus(ctx, { repo, commit }) {
    const name = repo?.evidence?.githubRepo || ctx.config.repo;
    const r = await http(ctx, 'GET', `${api(ctx.config)}/repos/${name}/commits/${commit}/check-runs?per_page=100`, { auth: auth(ctx) });
    const runs = r.check_runs || [];
    const inProgress = runs.filter((x) => x.status !== 'completed').length;
    const failed = runs.filter((x) => x.status === 'completed' && !['success', 'neutral', 'skipped'].includes(x.conclusion)).length;
    return { successful: runs.length - inProgress - failed, failed, inProgress, done: runs.length > 0 && inProgress === 0 };
  },
  async commitEvidence(ctx, { repo, commit }) {
    const name = repo?.evidence?.githubRepo || ctx.config.repo;
    if (!name) return [];
    const r = await http(ctx, 'GET', `${api(ctx.config)}/repos/${name}/commits/${commit}/check-runs?per_page=100`, { auth: auth(ctx) });
    const runs = r.check_runs || [];
    if (!runs.length) return [{ kind: 'build', system: 'github', result: 'none' }];
    if (runs.some((x) => x.status !== 'completed')) return [{ kind: 'build', system: 'github', result: 'running' }];
    const bad = runs.filter((x) => !['success', 'neutral', 'skipped'].includes(x.conclusion));
    const staticRx = (ctx.config.staticJobs || ['lint', 'typecheck', 'format', 'prettier', 'eslint']).map((p) => new RegExp(p, 'i'));
    const stat = runs.filter((x) => staticRx.some((rx) => rx.test(x.name)));
    const out = [{ kind: 'build', system: 'github', result: bad.length ? 'fail' : 'pass', url: runs[0]?.html_url, summary: bad.map((x) => `${x.name}: ${x.conclusion}`).join(', '), failedTests: bad.map((x) => ({ name: x.name, error: (x.output?.summary || x.output?.title || '').slice(0, 300) })) }];
    if (stat.length) out.push({ kind: 'static', system: 'github', result: stat.every((x) => ['success', 'neutral', 'skipped'].includes(x.conclusion)) ? 'pass' : 'fail' });
    return out;
  },
  async publishItems(ctx, { payloads = [], dryRun }) {
    const name = ctx.config.repo;
    const actions = [];
    for (const p of payloads) {
      const num = ctx.map[p.key];
      const body = { title: p.fields.title || p.key, body: p.fields.body || p.fields.description || '', labels: [].concat(p.fields.labels || []) };
      const a = { key: p.key, op: num ? 'update' : 'create', remote: num, state: 'open' };
      if (!dryRun) {
        if (num) await http(ctx, 'PATCH', `${api(ctx.config)}/repos/${name}/issues/${num}`, { body, auth: auth(ctx) });
        else {
          const r = await http(ctx, 'POST', `${api(ctx.config)}/repos/${name}/issues`, { body, auth: auth(ctx) });
          ctx.map[p.key] = r.number;
          a.remote = r.number;
        }
      }
      actions.push(a);
    }
    return { actions };
  },
  async pullStates(ctx, { refs = [] }) {
    const states = [];
    for (const r of refs) {
      const i = await http(ctx, 'GET', `${api(ctx.config)}/repos/${ctx.config.repo}/issues/${r.remote}`, { auth: auth(ctx) });
      states.push({ item: r.item, key: r.key, remote: r.remote, state: i.state });
    }
    return { states };
  },
};
