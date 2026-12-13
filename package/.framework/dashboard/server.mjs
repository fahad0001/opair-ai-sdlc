// Realtime dashboard: a local web server over the same API as the CLI and MCP.
// Streams changes with Server-Sent Events (file watching with a polling
// fallback). Binds to 127.0.0.1; actions require the session token printed at
// start; Host headers are checked against DNS rebinding.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { openProject } from '../lib/project.mjs';
import { api } from '../lib/api.mjs';
import { traceReport } from '../lib/gates.mjs';
import { listDeliverables, generateDeliverable } from '../lib/docs.mjs';
import { randomToken, readJson, readText, exists, listFiles, atomicWrite } from '../lib/util.mjs';
import { v4Routes } from './v4-data.mjs';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

export async function serveDashboard({ cwd = process.cwd(), port, host, open = false, quiet = false } = {}) {
  let p = openProject({ cwd, harness: 'dashboard', actor: { kind: 'human' } });
  const cfg = p.cfg.dashboard || {};
  const bind = host || cfg.host || '127.0.0.1';
  if (bind !== '127.0.0.1' && bind !== 'localhost' && bind !== '::1' && !p.policy.get('dashboard.allowRemote')) throw new Error(`binding the dashboard to ${bind} needs dashboard.allowRemote: true in policy`);
  const token = process.env.FW_DASHBOARD_TOKEN || randomToken(12);
  const clients = new Set();
  const reload = () => {
    try {
      p = openProject({ cwd, harness: 'dashboard', actor: { kind: 'human' }, noRecover: true });
    } catch {
      /* keep the previous project */
    }
  };

  // ---------- change detection ----------
  let offsets = p.ledger.offsets();
  const pending = new Set();
  let timer = null;
  let closed = false;
  const flush = () => {
    timer = null;
    if (closed) return;
    const areas = [...pending];
    pending.clear();
    if (areas.includes('config')) reload();
    if (areas.some((a) => a === 'memory' || a === 'config')) p.index.refresh();
    const events = [];
    if (areas.includes('ledger')) {
      const now = p.ledger.offsets();
      for (const [f, size] of Object.entries(now)) {
        const from = offsets[f] || 0;
        if (size > from) {
          const fd = fs.openSync(f, 'r');
          const buf = Buffer.alloc(size - from);
          fs.readSync(fd, buf, 0, buf.length, from);
          fs.closeSync(fd);
          for (const line of buf.toString('utf8').split('\n')) if (line.trim()) try { events.push(JSON.parse(line)); } catch { /* torn line */ }
        }
      }
      offsets = now;
    }
    broadcast({ type: 'changed', areas, events: events.sort((a, b) => (a.ts < b.ts ? -1 : 1)) });
  };
  const mark = (area) => {
    pending.add(area);
    if (!timer) timer = setTimeout(flush, 150);
  };
  const classify = (rel) => {
    const r = rel.split(path.sep).join('/');
    if (r.startsWith('memory/ledger/')) return 'ledger';
    if (r.startsWith('memory/runs/')) return 'runs';
    if (r.startsWith('memory/knowledge/preferences/')) return 'prefs';
    if (r.startsWith('memory/proposals/')) return 'proposals';
    if (r.startsWith('memory/baselines/')) return 'baselines';
    if (r.startsWith('memory/')) return 'memory';
    if (r.startsWith('.fw-cache/locks/')) return 'locks';
    if (r.startsWith('.fw-cache/sessions/')) return 'sessions';
    if (r.startsWith('.fw-cache/evidence/')) return 'evidence';
    if (r.startsWith('.fw-cache/consolidate/')) return 'consolidation';
    if (r.startsWith('project/') || r.startsWith('.framework/framework.lock')) return 'config';
    return null;
  };
  let watcher = null;
  try {
    watcher = fs.watch(p.root, { recursive: true }, (_e, f) => {
      // No file name: the system dropped events (Windows does when its buffer
      // overflows), so compare everything now instead of waiting for the poll.
      if (!f) return void setTimeout(rescan, 50);
      const a = classify(String(f));
      if (a && !/\.tmp$/.test(String(f))) mark(a);
    });
  } catch {
    watcher = null;
  }
  // Polling fallback (network drives, some Linux setups) and other platforms.
  const snapshot = () => {
    const sig = {};
    for (const [area, dir] of [['memory', p.paths.memory], ['ledger', p.paths.ledger], ['locks', p.paths.locks], ['runs', p.paths.runs], ['sessions', p.paths.sessions], ['prefs', path.join(p.paths.knowledge, 'preferences')], ['evidence', p.paths.evidence], ['config', p.paths.project]]) {
      let s = 0;
      for (const f of listFiles(dir)) try { const st = fs.statSync(f); s += st.mtimeMs + st.size; } catch { /* gone */ }
      sig[area] = s;
    }
    return sig;
  };
  let last = snapshot();
  function rescan() {
    if (closed) return;
    const now = snapshot();
    for (const k of Object.keys(now)) if (now[k] !== last[k]) mark(k);
    last = now;
  }
  const poll = setInterval(() => {
    if (clients.size) rescan();
  }, watcher ? 5000 : 1000);
  const heartbeat = setInterval(() => broadcast({ type: 'ping', at: new Date().toISOString() }), 20000);

  function broadcast(msg) {
    const data = `data: ${JSON.stringify(msg)}\n\n`;
    for (const res of clients) res.write(data);
  }

  // ---------- routes ----------
  const json = (res, code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const routes = {
    ...v4Routes(() => p),
    'GET /api/status': () => ({ ...api.status(p), metrics: p.runs.metrics(), coverage: traceReport(p).rules, token: undefined }),
    'GET /api/way': () => api.way(p),
    'GET /api/items': (q) => api.query(p, { type: q.type, state: q.state, text: q.q, component: q.component, limit: q.limit || 2000 }),
    'GET /api/item': (q) => ({ ...api.get(p, { id: q.id }), history: p.ledger.read({ item: q.id, limit: 60 }), next: safe(() => p.gates.nextSteps(q.id)), trace: safe(() => p.trace.forItem(q.id)), inbound: p.index.links(q.id).filter((l) => l.dir === 'in') }),
    'GET /api/graph': () => {
      const idx = p.index.ensure();
      const nodes = idx.all().map((r) => ({ id: r.id, type: r.type, title: r.title, state: r.state, component: r.component }));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = [];
      for (const r of idx.all()) for (const [rel, ts] of Object.entries(r.links || {})) for (const t of ts) {
        const b = t.replace(/\.[A-Za-z]+\d+$/, '');
        if (ids.has(b)) edges.push({ from: r.id, to: b, rel, sub: t !== b ? t.split('.').pop() : undefined });
      }
      return { nodes, edges, types: Object.fromEntries(Object.values(p.way.types).map((t) => [t.name, { prefix: t.prefix, title: t.title }])) };
    },
    'GET /api/trace': () => traceReport(p),
    'GET /api/board': () => {
      const m = p.way.methodology;
      const workTypes = Object.values(p.way.types).filter((t) => t.lifecycle === 'work').map((t) => t.name);
      const reqTypes = Object.values(p.way.types).filter((t) => ['requirement', 'ux'].includes(t.lifecycle)).map((t) => t.name);
      const board = (types, lcName) => {
        const lc = p.way.lifecycles[lcName];
        if (!lc || !types.length) return null;
        const items = p.index.all().filter((r) => types.includes(r.type));
        return { lifecycle: lcName, columns: lc.states.map((s) => ({ state: s, wip: m.board?.wip?.[s], items: items.filter((r) => r.state === s).map((r) => ({ id: r.id, type: r.type, title: r.title, assignee: r.assignee || r.owner, priority: r.priority, version: r.version })) })) };
      };
      return { methodology: m.name, cadence: m.cadence, work: board(workTypes, 'work'), requirements: board(reqTypes, 'requirement') };
    },
    'GET /api/ledger': (q) => p.ledger.read({ item: q.item, type: q.type, since: q.since, limit: Number(q.limit || 300) }).reverse(),
    'GET /api/locks': () => ({ locks: p.locks.list().filter((l) => !l.transient), leases: p.runs.leases() }),
    'GET /api/sessions': () => {
      const out = [];
      if (exists(p.paths.sessions)) for (const f of fs.readdirSync(p.paths.sessions)) try { out.push(readJson(path.join(p.paths.sessions, f))); } catch { /* skip */ }
      return out.sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen))).slice(0, 100).map((s) => ({ ...s, active: !s.ended && Date.now() - Date.parse(s.lastSeen) < 10 * 60000 }));
    },
    'GET /api/runs': () => ({ runs: p.runs.list().slice(0, 100), metrics: p.runs.metrics() }),
    'GET /api/run': (q) => {
      const r = p.runs.get(q.id);
      return { ...r, handoff: readText(path.join(p.runs.dir, r.id, 'handoff.md'), '') };
    },
    'GET /api/prefs': () => ({ entries: p.prefs.all({ includeRetired: true }).map(({ file, ...e }) => e), resolved: p.prefs.resolve({}), signals: p.prefs.signals({ limit: 50 }) }),
    'GET /api/policy': () => ({ explain: p.policy.explain(), layers: p.policy.p.__layers, effective: p.policy.p }),
    'GET /api/federation': () => api.federation(p),
    'GET /api/docs': () => listDeliverables(p),
    'GET /api/doc': (q) => generateDeliverable(p, q.name),
    'GET /api/proposals': () => p.store.proposals({}),
    'GET /api/baselines': () => p.store.baselines(),
    'GET /api/design': () => p.designLint.lintFiles(p, null, { tiers: ['floor', 'reflex'] }),
  };
  const actions = {
    approve: (b) => p.gates.approve(b.id, b.gate, { role: b.role, comment: b.comment }),
    attest: (b) => p.gates.approve(b.id, b.gate, { role: b.role, comment: b.comment, kind: 'attest', topic: b.topic || 'review' }),
    override: (b) => p.gates.override(b.id, b.gate, b.check, { reason: b.reason, evidence: b.evidence }),
    transition: (b) => p.gates.transition(b.id, b.to, { comment: b.comment }),
    'release-lock': (b) => ({ released: p.locks.release(b.id, 'dashboard', { force: true, by: p.actor.name }) }),
    'apply-proposal': (b) => p.store.applyProposal(b.id),
    'reject-proposal': (b) => p.store.rejectProposal(b.id, b.reason),
    decide: async (b) => {
      const d = p.store.get(b.id);
      await p.store.update(b.id, { sections: { Decision: `${b.option}${b.comment ? `\n\n${b.comment}` : ''}\n\nDecided by ${p.actor.name} in the dashboard.` }, fields: { deciders: [...new Set([...(d.fields.deciders || []), p.actor.name])] } }, { expectedVersion: d.version, merge: 'auto' });
      return p.gates.transition(b.id, 'accepted', { comment: `decided: ${b.option}` });
    },
    pref: (b) => api.preference(p, { id: b.id, action: b.op, reason: b.reason, to: b.to }),
    'run-finish': (b) => p.runs.finish(b.id, { accept: !b.abandon, reason: b.reason }),
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const hostHdr = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!['127.0.0.1', 'localhost', '::1', bind].includes(hostHdr)) {
        res.writeHead(421);
        return res.end('misdirected request');
      }
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`retry: 2000\ndata: ${JSON.stringify({ type: 'hello', project: p.cfg.project, watcher: watcher ? 'fs.watch' : 'polling' })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname === '/api/action' && req.method === 'POST') {
        if (req.headers['x-fw-token'] !== token) return json(res, 403, { error: 'E_TOKEN', message: 'missing or wrong dashboard token' });
        if (p.policy.get('dashboard.actions') === false) return json(res, 403, { error: 'E_POLICY', message: 'dashboard actions are disabled by policy' });
        const body = JSON.parse((await readBody(req)) || '{}');
        const fn = actions[body.action];
        if (!fn) return json(res, 400, { error: 'E_INPUT', message: `unknown action ${body.action}` });
        try {
          return json(res, 200, await fn(body));
        } catch (e) {
          return json(res, 409, e.toJSON ? e.toJSON() : { error: 'E_INTERNAL', message: e.message });
        }
      }
      const key = `${req.method} ${url.pathname}`;
      if (routes[key]) {
        try {
          return json(res, 200, await routes[key](Object.fromEntries(url.searchParams)));
        } catch (e) {
          return json(res, e.code === 'E_NOT_FOUND' ? 404 : 500, e.toJSON ? e.toJSON() : { error: 'E_INTERNAL', message: e.message });
        }
      }
      let file = url.pathname === '/' ? '/index.html' : url.pathname;
      file = path.normalize(path.join(UI, file));
      if (!file.startsWith(UI) || !exists(file)) {
        res.writeHead(404);
        return res.end('not found');
      }
      let body = fs.readFileSync(file);
      if (file.endsWith('index.html')) body = Buffer.from(body.toString('utf8').replace('__FW_TOKEN__', token));
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' });
      res.end(body);
    } catch (e) {
      json(res, 500, { error: 'E_INTERNAL', message: e.message });
    }
  });

  const wanted = port === 0 ? 0 : port || cfg.port || 4870;
  const actual = await listen(server, wanted, bind);
  const url = `http://${bind === '::1' ? '[::1]' : bind}:${actual}/`;
  if (!quiet) {
    console.log(`fw dashboard for ${p.cfg.project.name}: ${url}`);
    console.log(`Live updates via ${watcher ? 'file watching' : 'polling'}. Actions token: ${token}`);
    console.log('Press Ctrl+C to stop.');
  }
  if (open) openBrowser(url);
  const close = () => {
    closed = true;
    clearTimeout(timer);
    clearInterval(poll);
    clearInterval(heartbeat);
    watcher?.close();
    for (const c of clients) c.end();
    try {
      server.closeAllConnections?.();
    } catch {
      /* older Node */
    }
    server.close();
    try {
      p.index.graph?.close();
    } catch {
      /* closed */
    }
  };
  process.once('SIGINT', () => {
    close();
    process.exit(0);
  });
  return { url, port: actual, token, close, server };
}

function safe(fn) {
  try {
    return fn();
  } catch (e) {
    return { error: e.message };
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 1e6) req.destroy();
    });
    req.on('end', () => resolve(d));
    req.on('error', reject);
  });
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const tryPort = (n, left) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 0) tryPort(n + 1, left - 1);
        else reject(e);
      });
      server.listen(n, host, () => resolve(server.address().port));
    };
    tryPort(port, 20);
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* print only */
  }
}

// A self-contained, read-only HTML snapshot (for reviews and attachments):
// the same page with the data inlined; no server needed.
export async function exportDashboard({ cwd = process.cwd(), file } = {}) {
  const p = openProject({ cwd, harness: 'dashboard', actor: { kind: 'human' }, noRecover: true });
  const routes = { ...v4Routes(() => p) };
  const snap = { __at: new Date().toISOString().slice(0, 16) };
  const safeRun = (f) => {
    try {
      return f();
    } catch (e) {
      return { error: e.message };
    }
  };
  snap['/api/status'] = safeRun(() => ({ ...api.status(p), metrics: p.runs.metrics(), coverage: traceReport(p).rules }));
  for (const [k, f] of Object.entries(routes)) if (!/impact|trace|timeline/.test(k)) snap[k.replace('GET ', '')] = safeRun(() => f({}));
  snap['/api/v4/timeline'] = safeRun(() => routes['GET /api/v4/timeline']({}));
  const g = p.index.ensure();
  snap['/api/graph'] = { nodes: g.all().map((r) => ({ id: r.id, type: r.type, title: r.title, state: r.state })), edges: g.all().flatMap((r) => Object.entries(r.links || {}).flatMap(([rel, ts]) => ts.map((t) => ({ from: r.id, to: t.replace(/\.[A-Za-z]+\d+$/, ''), rel })))).filter((e) => g.get(e.to)) };
  snap['/api/items'] = api.query(p, { limit: 5000 });
  snap['/api/items?type=requirement'] = api.query(p, { type: 'requirement' });
  for (const r of g.all().filter((x) => x.type === 'requirement')) snap[`/api/v4/trace?id=${encodeURIComponent(r.id)}`] = safeRun(() => routes['GET /api/v4/trace']({ id: r.id }));
  snap['/api/baselines'] = safeRun(() => p.store.baselines());
  snap['/api/ledger?limit=60'] = p.ledger.read({ limit: 60 }).reverse();
  snap['/api/sessions'] = [];
  // A snapshot is meant to be shared: no absolute paths of this machine in it.
  const strip = (v) => JSON.parse(JSON.stringify(v).split(JSON.stringify(p.root).slice(1, -1)).join('.').split(JSON.stringify(path.dirname(p.root)).slice(1, -1)).join('..'));
  for (const k of Object.keys(snap)) snap[k] = strip(snap[k]);
  const read = (f) => fs.readFileSync(path.join(UI, f), 'utf8');
  let html = read('index.html').replace('__FW_TOKEN__', '');
  html = html.replace('<link rel="stylesheet" href="styles.css">', () => `<style>${read('styles.css')}</style>`);
  html = html.replace('<script src="vendor/cytoscape.min.js"></script>', () => `<script>${read('vendor/cytoscape.min.js').replace(/<\/script/gi, '<\\/script')}</script>`);
  html = html.replace(/<script type="module" src="app.js"><\/script>/, () => `<script>window.FW_SNAPSHOT=${JSON.stringify(snap).replace(/</g, '\\u003c')};</script><script type="module">${read('app.js')}</script><script type="module">${read('v4.js')}</script>`);
  const out = path.resolve(file === true ? path.join(p.paths.out, 'dashboard.html') : file);
  atomicWrite(out, html);
  return { file: out, items: g.records.size };
}
