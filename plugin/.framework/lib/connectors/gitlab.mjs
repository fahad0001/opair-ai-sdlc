// GitLab: pipelines for a commit as build evidence; issues as a tracker target.
// config: { baseUrl (default https://gitlab.com), projectId (or per repo evidence.gitlabProject), tokenEnv: GITLAB_TOKEN }
import { http, requireConfig } from './sdk.mjs';

const api = (c) => `${(c.baseUrl || 'https://gitlab.com').replace(/\/$/, '')}/api/v4`;
const auth = (ctx) => ({ header: { 'PRIVATE-TOKEN': ctx.secret('tokenEnv') } });

export default {
  name: 'gitlab',
  title: 'GitLab',
  describe: () => ({ capabilities: ['evidence', 'status', 'publishItems', 'pullStates'], config: { baseUrl: 'GitLab URL', projectId: 'numeric ID or URL-encoded path', tokenEnv: 'env var with a token (e.g. GITLAB_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['tokenEnv']),
  async commitStatus(ctx, { repo, commit }) {
    const pid = encodeURIComponent(repo?.evidence?.gitlabProject || ctx.config.projectId);
    const list = await http(ctx, 'GET', `${api(ctx.config)}/projects/${pid}/pipelines?sha=${commit}`, { auth: auth(ctx) });
    const inProgress = list.filter((p) => ['created', 'waiting_for_resource', 'preparing', 'pending', 'running'].includes(p.status)).length;
    const failed = list.filter((p) => ['failed', 'canceled'].includes(p.status)).length;
    return { successful: list.length - inProgress - failed, failed, inProgress, done: list.length > 0 && inProgress === 0 };
  },
  async commitEvidence(ctx, { repo, commit }) {
    const pid = encodeURIComponent(repo?.evidence?.gitlabProject || ctx.config.projectId || '');
    if (!pid) return [];
    const list = await http(ctx, 'GET', `${api(ctx.config)}/projects/${pid}/pipelines?sha=${commit}`, { auth: auth(ctx) });
    const p = list[0];
    if (!p) return [{ kind: 'build', system: 'gitlab', result: 'none' }];
    if (['created', 'pending', 'running', 'preparing', 'waiting_for_resource'].includes(p.status)) return [{ kind: 'build', system: 'gitlab', result: 'running', url: p.web_url }];
    const failedTests = [];
    try {
      const rep = await http(ctx, 'GET', `${api(ctx.config)}/projects/${pid}/pipelines/${p.id}/test_report`, { auth: auth(ctx) });
      for (const s of rep.test_suites || []) for (const t of s.test_cases || []) if (t.status === 'failed') failedTests.push({ name: `${t.classname || ''} › ${t.name}`, error: String(t.system_output || '').split('\n')[0].slice(0, 300) });
    } catch {
      /* no test report */
    }
    return [{ kind: 'build', system: 'gitlab', result: p.status === 'success' ? 'pass' : 'fail', url: p.web_url, failedTests }];
  },
  async publishItems(ctx, { payloads = [], dryRun }) {
    const pid = encodeURIComponent(ctx.config.projectId);
    const actions = [];
    for (const p of payloads) {
      const iid = ctx.map[p.key];
      const body = { title: p.fields.title || p.key, description: p.fields.description || '', labels: [].concat(p.fields.labels || []).join(',') };
      const a = { key: p.key, op: iid ? 'update' : 'create', remote: iid, state: 'opened' };
      if (!dryRun) {
        if (iid) await http(ctx, 'PUT', `${api(ctx.config)}/projects/${pid}/issues/${iid}`, { body, auth: auth(ctx) });
        else {
          const r = await http(ctx, 'POST', `${api(ctx.config)}/projects/${pid}/issues`, { body, auth: auth(ctx) });
          ctx.map[p.key] = r.iid;
          a.remote = r.iid;
        }
      }
      actions.push(a);
    }
    return { actions };
  },
  async pullStates(ctx, { refs = [] }) {
    const pid = encodeURIComponent(ctx.config.projectId);
    const states = [];
    for (const r of refs) {
      const i = await http(ctx, 'GET', `${api(ctx.config)}/projects/${pid}/issues/${r.remote}`, { auth: auth(ctx) });
      states.push({ item: r.item, key: r.key, remote: r.remote, state: i.state });
    }
    return { states };
  },
};
