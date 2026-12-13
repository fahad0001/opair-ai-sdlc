// Confluence: publish generated deliverables as pages (storage format = HTML).
// config: { baseUrl, space, parentId?, emailEnv?, tokenEnv, deliverables? }
import { http, requireConfig } from './sdk.mjs';
import { generateDeliverable, markdownToHtml, listDeliverables } from '../docs.mjs';

const auth = (ctx) => (ctx.config.emailEnv ? { basic: `${ctx.secret('emailEnv')}:${ctx.secret('tokenEnv')}` } : { bearer: ctx.secret('tokenEnv') });

export default {
  name: 'confluence',
  title: 'Confluence',
  describe: () => ({ capabilities: ['publish'], config: { baseUrl: 'https://<site>.atlassian.net/wiki or server URL', space: 'space key', parentId: 'optional parent page id', tokenEnv: 'env var with API token / PAT', emailEnv: 'env var with email (Cloud)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'space', 'tokenEnv']),
  async publish(ctx, { dryRun, names }) {
    const c = ctx.config;
    const api = `${c.baseUrl.replace(/\/$/, '')}/rest/api/content`;
    const actions = [];
    for (const n of names || c.deliverables || listDeliverables(ctx.project).map((d) => d.name)) {
      const doc = generateDeliverable(ctx.project, n);
      const html = markdownToHtml(doc.markdown, doc.title).replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, '');
      const pageId = ctx.map[`doc:${n}`];
      const a = { deliverable: n, op: pageId ? 'update' : 'create', remote: pageId };
      if (!dryRun) {
        if (pageId) {
          const cur = await http(ctx, 'GET', `${api}/${pageId}?expand=version`, { auth: auth(ctx) });
          await http(ctx, 'PUT', `${api}/${pageId}`, { body: { type: 'page', title: `${ctx.project.cfg.project.name} · ${doc.title}`, version: { number: cur.version.number + 1 }, body: { storage: { value: html, representation: 'storage' } } }, auth: auth(ctx) });
        } else {
          const r = await http(ctx, 'POST', api, { body: { type: 'page', title: `${ctx.project.cfg.project.name} · ${doc.title}`, space: { key: c.space }, ...(c.parentId ? { ancestors: [{ id: c.parentId }] } : {}), body: { storage: { value: html, representation: 'storage' } } }, auth: auth(ctx) });
          ctx.map[`doc:${n}`] = r.id;
          a.remote = r.id;
        }
      }
      actions.push(a);
    }
    return { actions };
  },
};
