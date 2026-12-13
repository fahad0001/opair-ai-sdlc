// Azure DevOps: builds for a commit as evidence; work items (JSON Patch) as a tracker target.
// config: { org, project, tokenEnv: AZDO_TOKEN, baseUrl? (default https://dev.azure.com) }
import { http, requireConfig } from './sdk.mjs';

const base = (c) => `${(c.baseUrl || 'https://dev.azure.com').replace(/\/$/, '')}/${encodeURIComponent(c.org)}/${encodeURIComponent(c.project)}`;
const auth = (ctx) => ({ basic: `:${ctx.secret('tokenEnv')}` });

export default {
  name: 'azure-devops',
  title: 'Azure DevOps',
  describe: () => ({ capabilities: ['evidence', 'publishItems', 'pullStates'], config: { org: 'organisation', project: 'project', tokenEnv: 'env var with a PAT (e.g. AZDO_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['org', 'project', 'tokenEnv']),
  async commitEvidence(ctx, { repo, commit, branch }) {
    const def = repo?.evidence?.azurePipeline;
    const q = new URLSearchParams({ 'api-version': '7.0', $top: '30', ...(def ? { definitions: String(def) } : {}), ...(branch ? { branchName: `refs/heads/${branch}` } : {}) });
    const r = await http(ctx, 'GET', `${base(ctx.config)}/_apis/build/builds?${q}`, { auth: auth(ctx) });
    const b = (r.value || []).find((x) => x.sourceVersion === commit || String(x.sourceVersion || '').startsWith(commit));
    if (!b) return [{ kind: 'build', system: 'azure-devops', result: 'none' }];
    if (b.status !== 'completed') return [{ kind: 'build', system: 'azure-devops', result: 'running', url: b._links?.web?.href }];
    return [{ kind: 'build', system: 'azure-devops', result: b.result === 'succeeded' ? 'pass' : 'fail', url: b._links?.web?.href, key: b.buildNumber }];
  },
  async publishItems(ctx, { payloads = [], dryRun }) {
    const actions = [];
    for (const p of payloads) {
      const wid = ctx.map[p.key];
      const ops = Object.entries(p.fields).map(([k, v]) => ({ op: 'add', path: `/fields/${k}`, value: v }));
      const a = { key: p.key, op: wid ? 'update' : 'create', remote: wid, state: 'New' };
      if (!dryRun) {
        const url = wid ? `${base(ctx.config)}/_apis/wit/workitems/${wid}?api-version=7.0` : `${base(ctx.config)}/_apis/wit/workitems/$${encodeURIComponent(p.type || 'User Story')}?api-version=7.0`;
        const r = await http(ctx, wid ? 'PATCH' : 'POST', url, { body: ops, headers: { 'Content-Type': 'application/json-patch+json' }, auth: auth(ctx) });
        if (!wid) {
          ctx.map[p.key] = r.id;
          a.remote = r.id;
        }
      }
      actions.push(a);
    }
    return { actions };
  },
  async pullStates(ctx, { refs = [] }) {
    const states = [];
    for (const r of refs) {
      const w = await http(ctx, 'GET', `${base(ctx.config)}/_apis/wit/workitems/${r.remote}?fields=System.State&api-version=7.0`, { auth: auth(ctx) });
      states.push({ item: r.item, key: r.key, remote: r.remote, state: w.fields?.['System.State'] });
    }
    return { states };
  },
};
