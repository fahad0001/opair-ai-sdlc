// Multi-project structures: parent/child, master/nodes, programme/projects.
//
// A parent lists children in config:
//   federation:
//     role: parent
//     children:
//       - { key: pay, path: ../payments }        # sibling checkout
//       - { key: web, path: ../web-shop }
// A child names its parent and what it inherits:
//   federation:
//     role: child
//     parent: { key: prog, path: ../programme, inherit: [policy, profiles] }
//
// Items of another project are addressed KEY:ID (for example pay:REQ-API-7K2Q).
// Reads across projects are read-only; each project's memory is written only
// through that project's own store, so locks and transactions stay local.
import path from 'node:path';
import { Index } from './index.mjs';
import { parseItem } from './item.mjs';
import { exists, readText } from './util.mjs';
import { loadConfig, isHub, paths as mkPaths } from './config.mjs';
import { parse as yamlParse } from './vendor/yaml.mjs';

export class Federation {
  constructor(project) {
    this.p = project;
    this.cfg = project.cfg.federation || {};
    this.nodes = new Map();
  }

  members() {
    const list = [];
    for (const c of this.cfg.children || []) list.push({ ...c, relation: 'child' });
    if (this.cfg.parent) list.push({ ...this.cfg.parent, relation: 'parent' });
    for (const s of this.cfg.siblings || []) list.push({ ...s, relation: 'sibling' });
    return list;
  }

  node(key) {
    if (this.nodes.has(key)) return this.nodes.get(key);
    const m = this.members().find((x) => x.key === key);
    if (!m) return null;
    const root = path.resolve(this.p.root, m.path);
    if (!isHub(root)) {
      const n = { key, root, missing: true, relation: m.relation };
      this.nodes.set(key, n);
      return n;
    }
    const cfg = loadConfig(root);
    const pp = mkPaths(root);
    const index = new Index({ root, memoryDir: pp.memory, dbFile: pp.index, cacheFile: pp.indexJson, node: key });
    const n = { key, root, cfg, index, relation: m.relation, name: cfg.project?.name };
    this.nodes.set(key, n);
    return n;
  }

  record(qualified) {
    const [key, id] = String(qualified).split(':');
    const n = this.node(key);
    if (!n || n.missing) return null;
    const r = n.index.ensure().get(id);
    return r ? { ...r, id: qualified, node: key } : null;
  }

  locate(qualified) {
    const [key, id] = String(qualified).split(':');
    const n = this.node(key);
    const r = n && !n.missing ? n.index.ensure().get(id) : null;
    return r ? path.join(n.root, r.path) : null;
  }

  get(qualified) {
    const f = this.locate(qualified);
    if (!f) return null;
    const item = parseItem(readText(f), f);
    item.id = qualified;
    item.readOnly = true;
    return item;
  }

  overview() {
    return this.members().map((m) => {
      const n = this.node(m.key);
      if (!n || n.missing) return { key: m.key, relation: m.relation, path: m.path, missing: true };
      const st = n.index.refresh().stats();
      return { key: m.key, relation: m.relation, path: m.path, name: n.name, items: st.items, byType: st.byType };
    });
  }

  search(q, { limit = 20 } = {}) {
    const out = [];
    for (const m of this.members()) {
      const n = this.node(m.key);
      if (!n || n.missing) continue;
      for (const r of n.index.ensure().search(q, { limit })) out.push({ ...r, id: `${m.key}:${r.id}`, node: m.key });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  parentRoot() {
    if (!this.cfg.parent?.path) return null;
    const r = path.resolve(this.p.root, this.cfg.parent.path);
    return isHub(r) ? r : null;
  }

  inherits(what) {
    return (this.cfg.parent?.inherit || []).includes(what);
  }

  parentProfilesDir() {
    const r = this.parentRoot();
    return r && this.inherits('profiles') ? path.join(r, 'project', 'profiles') : null;
  }

  parentPolicyLayers() {
    const r = this.parentRoot();
    if (!r || !this.inherits('policy')) return [];
    const f = path.join(r, 'project', 'policy.yaml');
    if (!exists(f)) return [];
    return [{ name: `parent:${this.cfg.parent.key || 'parent'}`, file: f, policy: yamlParse(readText(f)) || {} }];
  }
}
