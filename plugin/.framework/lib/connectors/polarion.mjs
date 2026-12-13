// Polarion ALM (REST API v1): projections published as work items in draft
// status; IDs and review states pulled back. fw never moves a workflow state:
// Polarion's own workflow takes items from draft to approved, and the approved
// state is read back for the Accepted gate.
// config (connectors.polarion): { baseUrl, projectId, tokenEnv: POLARION_TOKEN }
// deliverable config: { connector: polarion, mapping: polarion/requirement, types: [requirement], draftState: draft }
// Filing items into a LiveDoc (space/document) is not done by this connector yet:
// items are created in the project, and the document is linked in Polarion.
import { http, requireConfig } from './sdk.mjs';

const api = (c) => `${c.baseUrl.replace(/\/$/, '')}/rest/v1/projects/${encodeURIComponent(c.projectId || c.project)}`;
const auth = (ctx) => ({ bearer: ctx.secret('tokenEnv') });
const html = (t) => ({ type: 'text/html', value: String(t || '').split(/\n{2,}/).map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`).join('') });

export default {
  name: 'polarion',
  title: 'Polarion ALM',
  describe: () => ({ capabilities: ['publishItems', 'pullStates'], config: { baseUrl: 'Polarion URL including /polarion', projectId: 'Polarion project ID', tokenEnv: 'env var with a personal access token (e.g. POLARION_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']).concat(c.projectId || c.project ? [] : ['set connectors.polarion.projectId']),
  async publishItems(ctx, { payloads = [], config: d = {}, dryRun }) {
    const c = ctx.config;
    const actions = [];
    for (const p of payloads) {
      const wid = ctx.map[p.key];
      const attributes = {};
      for (const [k, v] of Object.entries(p.fields)) attributes[k] = k === 'description' ? html(v) : v;
      const a = { key: p.key, op: wid ? 'update' : 'create', remote: wid, type: p.type, state: wid ? undefined : d.draftState || 'draft' };
      if (!dryRun) {
        if (wid) {
          const { status: _ignored, ...rest } = attributes; // never move workflow
          await http(ctx, 'PATCH', `${api(c)}/workitems/${wid}`, { body: { data: { type: 'workitems', id: `${c.projectId || c.project}/${wid}`, attributes: rest } }, auth: auth(ctx) });
        } else {
          const r = await http(ctx, 'POST', `${api(c)}/workitems`, { body: { data: [{ type: 'workitems', attributes: { ...attributes, type: p.type, status: d.draftState || 'draft' } }] }, auth: auth(ctx) });
          const newId = r.data?.[0]?.id?.split('/').pop();
          ctx.map[p.key] = newId;
          a.remote = newId;
        }
      }
      actions.push(a);
    }
    return { actions };
  },
  async pullStates(ctx, { refs = [] }) {
    const c = ctx.config;
    const states = [];
    for (const r of refs) {
      const w = await http(ctx, 'GET', `${api(c)}/workitems/${r.remote}?fields[workitems]=status,title`, { auth: auth(ctx) });
      states.push({ item: r.item, key: r.key, remote: r.remote, state: w.data?.attributes?.status });
    }
    return { states };
  },
};
