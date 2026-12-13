// Jira (Cloud or Data Center): one story per slice with subtasks from a
// template; subtasks people add are kept; status follows the lifecycle through
// the transitions named in statusMap.
// config (connectors.jira): { baseUrl, projectKey, tokenEnv: JIRA_TOKEN, emailEnv? (Cloud basic auth), api: 2|3 }
// deliverable config: { connector: jira, mapping: jira/story, per: slice, types: [requirement], statusMap: { specified: "To Do", built: "In Review", accepted: "Done" } }
import { http, requireConfig } from './sdk.mjs';

const auth = (ctx) => (ctx.config.emailEnv ? { basic: `${ctx.secret('emailEnv')}:${ctx.secret('tokenEnv')}` } : { bearer: ctx.secret('tokenEnv') });
const adf = (text) => ({ type: 'doc', version: 1, content: String(text || '').split(/\n{2,}/).filter(Boolean).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p.slice(0, 30000) }] })) });
const apiOf = (c) => `${c.baseUrl.replace(/\/$/, '')}/rest/api/${c.api || 2}`;

export default {
  name: 'jira',
  title: 'Jira',
  describe: () => ({ capabilities: ['publishItems', 'pullStates'], config: { baseUrl: 'Jira URL', projectKey: 'project key', tokenEnv: 'env var with a PAT or API token (e.g. JIRA_TOKEN)', emailEnv: 'Cloud only: env var with the account email', api: '2 (Data Center) or 3 (Cloud)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'projectKey', 'tokenEnv']),
  async publishItems(ctx, { payloads = [], config: d = {}, dryRun }) {
    const c = ctx.config;
    const api = apiOf(c);
    const desc = (t) => ((c.api || 2) >= 3 ? adf(t) : t);
    const actions = [];
    for (const p of payloads) {
      const key = ctx.map[p.key];
      const f = p.fields;
      const fields = { project: { key: c.projectKey }, issuetype: { name: p.type || 'Story' }, summary: String(f.summary || p.key).slice(0, 250), description: desc(f.description), labels: [].concat(f.labels || []), ...(f.components ? { components: [].concat(f.components).map((n) => ({ name: n })) } : {}) };
      for (const [k, v] of Object.entries(f)) if (k.startsWith('customfield_')) fields[k] = v;
      const a = { key: p.key, op: key ? 'update' : 'create', remote: key, subtasks: (p.subtasks || []).length };
      if (!dryRun) {
        if (key) await http(ctx, 'PUT', `${api}/issue/${key}`, { body: { fields: { summary: fields.summary, description: fields.description, labels: fields.labels } }, auth: auth(ctx) });
        else {
          const r = await http(ctx, 'POST', `${api}/issue`, { body: { fields }, auth: auth(ctx) });
          ctx.map[p.key] = r.key;
          a.remote = r.key;
        }
        // Subtasks from the template: created once, matched by summary; others are left alone.
        const parent = ctx.map[p.key];
        const existing = new Set();
        try {
          const cur = await http(ctx, 'GET', `${api}/issue/${parent}?fields=subtasks`, { auth: auth(ctx) });
          for (const s of cur.fields?.subtasks || []) existing.add(s.fields?.summary);
        } catch {
          /* fresh issue */
        }
        for (const s of p.subtasks || []) {
          if (existing.has(s.summary)) continue;
          await http(ctx, 'POST', `${api}/issue`, { body: { fields: { project: { key: c.projectKey }, parent: { key: parent }, issuetype: { name: d.subtaskType || 'Sub-task' }, summary: s.summary.slice(0, 250), ...(s.description ? { description: desc(s.description) } : {}) } }, auth: auth(ctx) });
        }
        // Status follows the lifecycle.
        const want = d.statusMap?.[ctx.project.store.tryGet(p.item)?.state];
        if (want) {
          try {
            const tr = await http(ctx, 'GET', `${api}/issue/${parent}/transitions`, { auth: auth(ctx) });
            const t = (tr.transitions || []).find((x) => x.to?.name === want || x.name === want);
            if (t) await http(ctx, 'POST', `${api}/issue/${parent}/transitions`, { body: { transition: { id: t.id } }, auth: auth(ctx) });
          } catch {
            /* the workflow may not allow it from here */
          }
        }
      }
      actions.push(a);
    }
    return { actions };
  },
  async pullStates(ctx, { refs = [] }) {
    const api = apiOf(ctx.config);
    const states = [];
    for (const r of refs) {
      const i = await http(ctx, 'GET', `${api}/issue/${r.remote}?fields=status`, { auth: auth(ctx) });
      states.push({ item: r.item, key: r.key, remote: r.remote, state: i.fields?.status?.name });
    }
    return { states };
  },
};
