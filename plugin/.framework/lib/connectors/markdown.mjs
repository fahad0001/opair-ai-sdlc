// Writes deliverables (and optionally every item) as Markdown or HTML files.
import path from 'node:path';
import { writeDeliverable, listDeliverables } from '../docs.mjs';

export default {
  name: 'markdown',
  title: 'Markdown / HTML export',
  describe: () => ({ capabilities: ['publish'], config: { out: 'output folder (default .fw-cache/out)', format: 'md | html', deliverables: 'names to export (default all)' } }),
  checkConfig: () => [],
  async publish(ctx, { dryRun, names }) {
    const p = ctx.project;
    const list = names || ctx.config.deliverables || listDeliverables(p).map((d) => d.name);
    const actions = [];
    for (const n of list) {
      if (dryRun) actions.push({ op: 'write', deliverable: n, to: path.join(ctx.config.out || '.fw-cache/out', `${n}.${ctx.config.format || 'md'}`) });
      else actions.push({ op: 'write', deliverable: n, file: writeDeliverable(p, n, { format: ctx.config.format || 'md', out: ctx.config.out && path.resolve(p.root, ctx.config.out) }).file });
    }
    return { actions };
  },
};
