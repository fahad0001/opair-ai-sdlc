// the framework dashboard client: vanilla ES modules, no build step, live via SSE.
const TOKEN = document.querySelector('meta[name="fw-token"]').content;
const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#7F7F7F', '#F0E442', '#882255', '#44AA99', '#999933', '#332288'];
const state = { view: 'overview', status: null, typeColor: {}, hiddenTypes: new Set(), feed: [], graph: null };

async function get(path) {
  if (window.FW_SNAPSHOT) {
    const hit = window.FW_SNAPSHOT[path] ?? window.FW_SNAPSHOT[path.split('?')[0]];
    if (hit === undefined) throw new Error('not in this exported snapshot (run fw dashboard for the live view)');
    return hit;
  }
  const r = await fetch(path, { headers: { Accept: 'application/json' } });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || r.statusText);
  return j;
}
async function act(body) {
  const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fw-Token': TOKEN }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) {
    toast(`${j.error || 'Error'}: ${j.message}`);
    throw new Error(j.message);
  }
  toast('Done');
  return j;
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 3500);
}
const ago = (ts) => {
  if (!ts) return '—';
  const s = (Date.now() - Date.parse(ts)) / 1000;
  if (s < 60) return `${Math.max(0, Math.round(s))}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};
const color = (type) => state.typeColor[type] || (state.typeColor[type] = PALETTE[Object.keys(state.typeColor).length % PALETTE.length]);
const chipFor = (s) => `<span class="chip ${/pass|accepted|verified|released|done|approved|closed|shipped|applied/.test(s) ? 'ok' : /fail|escalated|rejected|blocked|open|abandoned/.test(s) ? 'bad' : /review|running|in-progress|pending|proposed/.test(s) ? 'warn' : ''}">${esc(s)}</span>`;
const idBtn = (id) => `<button class="linkish id" data-open="${esc(id)}">${esc(id)}</button>`;

// ---------- theme ----------
const savedTheme = (() => { try { return localStorage.getItem('fw-theme'); } catch { return null; } })();
document.documentElement.dataset.theme = savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
$('#theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('fw-theme', t); } catch { /* private mode */ }
  if (state.view === 'graph') drawGraph();
};

// ---------- live updates ----------
function connect() {
  if (window.FW_SNAPSHOT) {
    document.getElementById('liveText').textContent = 'snapshot ' + (window.FW_SNAPSHOT.__at || '');
    return;
  }
  const es = new EventSource('/api/events');
  const live = $('#live');
  es.onopen = () => { live.className = 'live on'; $('#liveText').textContent = 'live'; };
  es.onerror = () => { live.className = 'live off'; $('#liveText').textContent = 'reconnecting…'; };
  es.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === 'hello') $('#liveText').textContent = `live · ${msg.watcher}`;
    if (msg.type !== 'changed') return;
    for (const e of msg.events || []) state.feed.unshift({ ...e, fresh: true });
    state.feed = state.feed.slice(0, 400);
    refresh(msg.areas, msg.events || []);
  };
}
let refreshTimer = null;
function refresh(areas, events) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    await loadStatus();
    const v = state.view;
    const affects = { overview: true, graph: areas.includes('memory'), trace: areas.includes('memory'), board: areas.includes('memory'), items: areas.includes('memory'), runs: areas.includes('runs') || areas.includes('ledger'), decisions: areas.includes('memory'), activity: events.length > 0, sessions: areas.some((a) => ['sessions', 'locks'].includes(a)), prefs: areas.includes('prefs'), docs: false, design: false, policy: areas.includes('config'), federation: areas.includes('config') };
    if (affects[v]) render(v, { soft: true });
    if (!$('#drawer').hidden && areas.includes('memory') && state.drawerId) openItem(state.drawerId, { soft: true });
  }, 120);
}

async function loadStatus() {
  const s = await get('/api/status');
  state.status = s;
  $('#project').textContent = s.project.name;
  $('#way').textContent = `${s.way.documents} · ${s.way.methodology} · ${s.way.team} · ${s.way.topology}`;
  document.title = `${s.project.name} · fw`;
  const dc = $('#decCount');
  dc.hidden = !s.decisionsWaiting.length;
  dc.textContent = s.decisionsWaiting.length;
  return s;
}

// ---------- router ----------
function route() {
  const v = (location.hash || '#overview').slice(1).split('?')[0];
  state.view = views[v] ? v : 'overview';
  for (const a of document.querySelectorAll('.side a')) a.toggleAttribute('aria-current', a.dataset.view === state.view) && a.setAttribute('aria-current', 'page');
  for (const a of document.querySelectorAll('.side a')) if (a.dataset.view !== state.view) a.removeAttribute('aria-current');
  render(state.view);
}
async function render(v, { soft } = {}) {
  try {
    const html = await views[v]({ soft });
    if (typeof html === 'string') main.innerHTML = html;
    if (!soft) main.focus({ preventScroll: true });
    after[v]?.();
  } catch (e) {
    main.innerHTML = `<div class="empty">Could not load this view: ${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);
document.addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (o) {
    e.preventDefault();
    openItem(o.dataset.open);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
    e.preventDefault();
    $('#q').focus();
  }
  if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer();
});
$('#searchForm').onsubmit = (e) => {
  e.preventDefault();
  location.hash = '#items';
  state.query = $('#q').value;
  render('items');
};

// ---------- views ----------
const after = {};
const views = {
  async overview() {
    const s = state.status || (await loadStatus());
    if (!state.feed.length) state.feed = (await get('/api/ledger?limit=60')).map((e) => ({ ...e }));
    const sessions = await get('/api/sessions');
    const m = s.metrics || {};
    const cov = s.coverage || [];
    const totalCov = cov.length ? Math.round(cov.reduce((a, r) => a + r.coverage, 0) / cov.length) : null;
    const tiles = [
      ['Items', s.stats.items, Object.entries(s.stats.byType).map(([t, n]) => `${n} ${t}`).slice(0, 3).join(' · ')],
      ['Trace coverage', totalCov === null ? '—' : `${totalCov}%`, `${cov.length} rules`],
      ['Open runs', s.runs.length, s.runs.filter((r) => r.state === 'escalated').length + ' escalated'],
      ['Accepted runs', m.accepted ?? 0, m.acceptanceRate === null || m.acceptanceRate === undefined ? 'no finished runs' : `${m.acceptanceRate}% acceptance · ${m.attemptsPerAccepted ?? '—'} attempts each`],
      ['Decisions waiting', s.decisionsWaiting.length, 'for people'],
      ['Locks', s.locks.length, `${sessions.filter((x) => x.active).length} active sessions`],
    ];
    return `<h1>Overview</h1><p class="sub">${esc(s.project.name)} · autonomy ${esc(s.autonomy?.level || 'A0')} · ${s.problems.length ? `<span class="chip bad">${s.problems.length} problems</span>` : 'no problems'}</p>
      <div class="grid tiles">${tiles.map(([k, v, sub]) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`).join('')}</div>
      <div class="grid cols" style="margin-top:12px">
        <div class="panel"><h2 style="margin-top:0">Live activity</h2><ul class="feed" id="feed">${feedHtml(state.feed.slice(0, 80))}</ul></div>
        <div class="grid" style="align-content:start">
          <div class="panel"><h2 style="margin-top:0">Traceability</h2>${cov.length ? cov.map((r) => `<div style="margin:8px 0"><div class="row" style="justify-content:space-between;font-size:var(--t-sm)"><span>${esc(r.rule)}</span><span class="id">${r.covered}/${r.total}</span></div><div class="bar ${r.coverage >= 90 ? 'ok' : r.coverage >= 60 ? 'warn' : 'bad'}" role="img" aria-label="${r.coverage}% covered"><span style="width:${r.coverage}%"></span></div></div>`).join('') : '<p class="sub">No traceability rules in this way of working.</p>'}</div>
          <div class="panel"><h2 style="margin-top:0">Sessions</h2>${sessions.slice(0, 8).map((x) => `<div class="row" style="justify-content:space-between;font-size:var(--t-sm);padding:4px 0"><span>${x.active ? '<span class="chip ok">active</span>' : '<span class="chip">idle</span>'} ${esc(x.actor)} · ${esc(x.harness)}</span><span class="sub" style="margin:0">${esc(x.lastTool || '')} ${ago(x.lastSeen)}</span></div>`).join('') || '<p class="sub">No agent sessions yet.</p>'}</div>
          ${s.decisionsWaiting.length ? `<div class="panel"><h2 style="margin-top:0">Decisions waiting</h2>${s.decisionsWaiting.map((d) => `<div>${idBtn(d.id)} ${esc(d.title)}</div>`).join('')}</div>` : ''}
        </div></div>`;
  },
  async graph() {
    const g = await get('/api/graph');
    state.graph = layoutGraph(g, state.graph);
    const types = [...new Set(g.nodes.map((n) => n.type))];
    return `<h1>Graph</h1><p class="sub">${g.nodes.length} items · ${g.edges.length} links. Drag to pan, wheel to zoom, click a node for details.</p>
      <div class="legend" role="group" aria-label="Show or hide item types">${types.map((t) => `<button type="button" data-type="${esc(t)}" aria-pressed="${!state.hiddenTypes.has(t)}"><i style="background:${color(t)}"></i>${esc(t)}</button>`).join('')}</div>
      <div class="row" style="margin-bottom:8px"><button class="btn" id="fit" type="button">Fit to view</button></div>
      <div class="graph-wrap"><canvas id="cv" role="img" aria-label="Graph of ${g.nodes.length} memory items and their links; the Items view lists the same data as a table"></canvas><div class="tip" id="tip" hidden></div></div>`;
  },
  async trace() {
    const t = await get('/api/trace');
    if (!t.rules.length) return '<h1>Traceability</h1><div class="empty">This way of working defines no traceability rules.</div>';
    return `<h1>Traceability</h1><p class="sub">Coverage per rule of the ${esc(state.status?.way.documents)} profile. Gaps are items that still need links.</p>
      ${t.rules.map((r) => `<div class="panel" style="margin-bottom:12px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(r.rule)}</h2><span class="chip ${r.coverage >= 90 ? 'ok' : r.coverage >= 60 ? 'warn' : 'bad'}">${r.coverage}% · ${r.covered}/${r.total}</span></div>
        <table style="margin-top:8px"><thead><tr><th>Item</th><th>Title</th><th>State</th><th>Linked</th></tr></thead><tbody>${t.rows.filter((x) => x.rule === r.rule).map((x) => `<tr><td>${idBtn(x.id)}</td><td>${esc(x.title)}</td><td>${chipFor(x.state)}</td><td>${x.linked.length ? x.linked.map(idBtn).join(' ') : '<span class="chip bad">gap</span>'}</td></tr>`).join('')}</tbody></table></div>`).join('')}`;
  },
  async board() {
    const b = await get('/api/board');
    const boardHtml = (bd, title) => (!bd ? '' : `<h2>${esc(title)}</h2><div class="board">${bd.columns.map((c) => `<section class="col ${c.wip && c.items.length > c.wip ? 'over' : ''}" aria-label="${esc(c.state)}"><h3><span>${esc(c.state)}</span><span class="wip">${c.items.length}${c.wip ? ` / ${c.wip}` : ''}</span></h3>${c.items.map((i) => `<button class="card" data-open="${esc(i.id)}"><div class="t">${esc(i.title)}</div><div class="m"><span class="id">${esc(i.id)}</span>${i.assignee ? `<span>${esc(i.assignee)}</span>` : ''}${i.priority ? `<span>${esc(i.priority)}</span>` : ''}</div></button>`).join('') || '<p class="sub" style="padding:4px">empty</p>'}</section>`).join('')}</div>`);
    return `<h1>Board</h1><p class="sub">${esc(b.methodology)}${b.cadence ? ' · ' + esc(Object.entries(b.cadence).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join('→') : v}`).join(' · ')) : ''}. Transitions go through gates: open a card to move it.</p>${boardHtml(b.work, 'Work items')}${boardHtml(b.requirements, 'Requirements and specifications')}${!b.work && !b.requirements ? '<div class="empty">No board for this way of working.</div>' : ''}`;
  },
  async items() {
    const q = state.query || '';
    const way = await get('/api/way');
    const typeSel = state.itemType || '';
    const rows = await get(`/api/items?${new URLSearchParams({ ...(q ? { q } : {}), ...(typeSel ? { type: typeSel } : {}) })}`);
    return `<h1>Items</h1><div class="filters"><label class="sr" for="ft">Type</label><select id="ft"><option value="">All types</option>${way.types.map((t) => `<option ${t.type === typeSel ? 'selected' : ''}>${esc(t.type)}</option>`).join('')}</select><label class="sr" for="fq">Text</label><input id="fq" value="${esc(q)}" placeholder="Filter text"></div>
      <div class="panel"><table><thead><tr><th>ID</th><th>Title</th><th>Type</th><th>State</th><th class="num">v</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${idBtn(r.id)}</td><td>${esc(r.title)}</td><td>${esc(r.type)}</td><td>${chipFor(r.state)}</td><td class="num">${r.version}</td></tr>`).join('') || '<tr><td colspan="5" class="sub">No items match.</td></tr>'}</tbody></table></div>`;
  },
  async runs() {
    const { runs, metrics } = await get('/api/runs');
    return `<h1>Runs</h1><p class="sub">Autonomous runs: contract, attempts and receipts. Acceptance ${metrics.acceptanceRate ?? '—'}% · ${metrics.accepted} accepted · ${metrics.escalated} escalated · median ${metrics.medianMinutes ?? '—'} min.</p>
      <div class="panel"><table><thead><tr><th>Run</th><th>Item</th><th>State</th><th>Formation</th><th class="num">Attempts</th><th>Started</th><th></th></tr></thead><tbody>${runs.map((r) => `<tr><td class="id">${esc(r.id)}</td><td>${idBtn(r.item)}</td><td>${chipFor(r.state)}</td><td>${esc(r.formation)}</td><td class="num">${r.attempts.length}/${r.contract.budget.attempts}</td><td>${ago(r.started)} ago</td><td><button class="btn" data-run="${esc(r.id)}">Handoff</button></td></tr>`).join('') || '<tr><td colspan="7" class="sub">No runs yet. Start one with fw run start ITEM.</td></tr>'}</tbody></table></div><div id="runDetail"></div>`;
  },
  async decisions() {
    const items = await get('/api/items?type=decision&state=proposed');
    return `<h1>Decisions</h1><p class="sub">Proposed decisions. Those marked for people stop autonomous runs until decided.</p>${items.length ? items.map((d) => `<div class="panel" style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><div>${idBtn(d.id)} <strong>${esc(d.title)}</strong></div><span class="sub" style="margin:0">${esc(d.summary || '')}</span></div><form class="row" data-decide="${esc(d.id)}" style="margin-top:8px"><label class="sr" for="opt-${esc(d.id)}">Chosen option</label><input id="opt-${esc(d.id)}" name="option" required placeholder="Chosen option and why" style="flex:1;min-height:34px;border:1px solid var(--border);border-radius:var(--radius);padding:0 8px;background:var(--surface);color:var(--fg)"><button class="btn primary">Decide</button></form></div>`).join('') : '<div class="empty">No decisions waiting.</div>'}`;
  },
  async activity() {
    const ev = await get('/api/ledger?limit=400');
    state.feed = ev;
    return `<h1>Activity</h1><p class="sub">The ledger: every change, approval, override, lock and run event. Updates live.</p><div class="panel"><ul class="feed" id="feed" style="max-height:none">${feedHtml(ev)}</ul></div>`;
  },
  async sessions() {
    const [sessions, { locks, leases }] = await Promise.all([get('/api/sessions'), get('/api/locks')]);
    return `<h1>Sessions and locks</h1><h2>Agent sessions</h2><div class="panel"><table><thead><tr><th>Who</th><th>Tool</th><th>Last action</th><th>Seen</th><th>State</th></tr></thead><tbody>${sessions.map((x) => `<tr><td>${esc(x.actor)}</td><td>${esc(x.harness)}</td><td>${esc(x.lastTool || '—')}${x.lastFile ? ` <span class="sub">${esc(String(x.lastFile).split(/[\\/]/).pop())}</span>` : ''}</td><td>${ago(x.lastSeen)} ago</td><td>${x.active ? '<span class="chip ok">active</span>' : x.ended ? '<span class="chip">ended</span>' : '<span class="chip">idle</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="sub">No sessions recorded.</td></tr>'}</tbody></table></div>
      <h2>Item locks</h2><div class="panel"><table><thead><tr><th>Item</th><th>Holder</th><th>Purpose</th><th>Expires</th><th></th></tr></thead><tbody>${locks.filter((l) => !l.id.startsWith('area.')).map((l) => `<tr><td>${idBtn(l.id)}</td><td>${esc(l.actor)} <span class="sub">${esc(l.session)}</span></td><td>${esc(l.purpose || '')}</td><td>${l.expired ? '<span class="chip bad">expired</span>' : `in ${ago(new Date(Date.now() - (Date.parse(l.expiresAt) - Date.now())).toISOString())}`}</td><td><button class="btn" data-release="${esc(l.id)}">Release</button></td></tr>`).join('') || '<tr><td colspan="5" class="sub">No locks held.</td></tr>'}</tbody></table></div>
      <h2>Area leases (one writer per area)</h2><div class="panel"><table><thead><tr><th>Area</th><th>Holder</th><th>Run</th><th>Expires</th></tr></thead><tbody>${leases.map((l) => `<tr><td class="id">${esc(l.glob)}</td><td>${esc(l.actor)}</td><td class="id">${esc(l.run || '')}</td><td>${l.expired ? '<span class="chip bad">expired</span>' : esc(new Date(l.expiresAt).toLocaleTimeString())}</td></tr>`).join('') || '<tr><td colspan="4" class="sub">No leases.</td></tr>'}</tbody></table></div>`;
  },
  async prefs() {
    const { entries, resolved } = await get('/api/prefs');
    const groups = {};
    for (const e of entries) (groups[e.scope] ||= []).push(e);
    return `<h1>Preferences</h1><p class="sub">How people and teams like work done. "must" entries are guardrails (checked); others guide agents. Policy outranks all preferences. In effect now: ${resolved.preferences.length}.</p>
      ${Object.entries(groups).map(([scope, list]) => `<h2>${esc(scope)}</h2><div class="panel"><table><thead><tr><th>Preference</th><th>Category</th><th>Strength</th><th>Confidence</th><th>Evidence</th><th></th></tr></thead><tbody>${list.map((e) => `<tr><td>${esc(e.statement)}${e.check ? ' <span class="chip">checked</span>' : ''}${e.status ? ` ${chipFor(e.status)}` : ''}</td><td>${esc(e.category)}</td><td>${chipFor(e.effective)}</td><td style="min-width:110px"><div class="bar ${e.confidence >= 0.8 ? 'ok' : e.confidence >= 0.6 ? 'warn' : 'bad'}" role="img" aria-label="confidence ${Math.round(e.confidence * 100)}%"><span style="width:${Math.round(e.confidence * 100)}%"></span></div></td><td class="num">+${e.evidence?.for || 0} / −${e.evidence?.against || 0}</td><td class="row">${scope === 'org' ? '' : `<button class="btn" data-pref="${esc(e.id)}" data-op="confirm">Confirm</button><button class="btn" data-pref="${esc(e.id)}" data-op="reject">Reject</button>${e.strength !== 'must' ? `<button class="btn" data-pref="${esc(e.id)}" data-op="promote" title="Make it a checked guardrail">Must</button>` : ''}`}</td></tr>`).join('')}</tbody></table></div>`).join('') || '<div class="empty">No preferences yet. Agents record them when you state them, or run fw prefs learn --from repo.</div>'}`;
  },
  async docs() {
    const list = await get('/api/docs');
    const sel = state.doc || list[0]?.name;
    const doc = sel ? await get(`/api/doc?name=${encodeURIComponent(sel)}`) : null;
    return `<h1>Documents</h1><p class="sub">Deliverables generated live from memory by the ${esc(state.status?.way.documents)} profile. Export with fw generate NAME --format html.</p><div class="filters">${list.map((d) => `<button class="btn ${d.name === sel ? 'primary' : ''}" data-doc="${esc(d.name)}">${esc(d.name)}</button>`).join('') || '<span class="sub">No deliverables defined.</span>'}</div>${doc ? `<article class="doc">${mdToHtml(doc.markdown)}</article>` : ''}`;
  },
  async design() {
    const r = await get('/api/design');
    return `<h1>Design</h1><p class="sub">Deterministic design lint over UI files: ${r.files} files · floor ${r.summary.floor} · reflex ${r.summary.reflex} · justified ${r.summary.justified}. Floor findings block the ui-ready gate.</p><div class="panel"><table><thead><tr><th>Tier</th><th>Rule</th><th>Where</th><th>Finding</th></tr></thead><tbody>${r.findings.map((f) => `<tr><td>${f.justified ? '<span class="chip">justified</span>' : chipFor(f.tier === 'floor' ? 'fail' : 'review')}</td><td class="id">${esc(f.rule)}</td><td class="id">${esc(f.file)}:${f.line}</td><td>${esc(f.message)}<div class="sub" style="margin:2px 0 0">${esc(f.justified || f.fix)}</div></td></tr>`).join('') || '<tr><td colspan="4" class="sub">No findings.</td></tr>'}</tbody></table></div>`;
  },
  async policy() {
    const p = await get('/api/policy');
    return `<h1>Guardrails</h1><p class="sub">Effective policy, composed from layers: ${p.layers.map((l) => esc(l.name)).join(' < ')}.</p><div class="panel"><pre>${esc(p.explain)}</pre></div><h2>Effective policy</h2><div class="panel"><pre>${esc(JSON.stringify(p.effective, null, 2))}</pre></div>`;
  },
  async federation() {
    const f = await get('/api/federation');
    return `<h1>Projects</h1><p class="sub">This project is ${esc(f.role)}.</p>${f.members.length ? `<div class="panel"><table><thead><tr><th>Key</th><th>Relation</th><th>Name</th><th>Path</th><th class="num">Items</th></tr></thead><tbody>${f.members.map((m) => `<tr><td class="id">${esc(m.key)}</td><td>${esc(m.relation)}</td><td>${esc(m.name || '')}</td><td class="id">${esc(m.path)}</td><td class="num">${m.missing ? '<span class="chip bad">missing</span>' : m.items}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No parent or child projects configured.</div>'}`;
  },
};

after.items = () => {
  $('#ft').onchange = (e) => { state.itemType = e.target.value; render('items'); };
  $('#fq').onchange = (e) => { state.query = e.target.value; render('items'); };
};
after.graph = () => {
  for (const b of document.querySelectorAll('.legend button')) b.onclick = () => {
    const t = b.dataset.type;
    state.hiddenTypes.has(t) ? state.hiddenTypes.delete(t) : state.hiddenTypes.add(t);
    b.setAttribute('aria-pressed', String(!state.hiddenTypes.has(t)));
    drawGraph();
  };
  initGraphCanvas();
  $('#fit').onclick = () => { fitGraph(); drawGraph(); };
};
after.runs = () => {
  for (const b of document.querySelectorAll('[data-run]')) b.onclick = async () => {
    const r = await get(`/api/run?id=${encodeURIComponent(b.dataset.run)}`);
    $('#runDetail').innerHTML = `<h2>${esc(r.id)}</h2><div class="panel"><article>${mdToHtml(r.handoff)}</article>${r.state === 'running' ? `<div class="row" style="margin-top:8px"><button class="btn" data-finish="${esc(r.item)}">Abandon run</button></div>` : ''}</div>`;
    const f = $('[data-finish]');
    if (f) f.onclick = () => act({ action: 'run-finish', id: f.dataset.finish, abandon: true, reason: 'abandoned in dashboard' });
  };
};
after.decisions = () => {
  for (const f of document.querySelectorAll('[data-decide]')) f.onsubmit = (e) => {
    e.preventDefault();
    act({ action: 'decide', id: f.dataset.decide, option: f.option.value });
  };
};
after.sessions = () => {
  for (const b of document.querySelectorAll('[data-release]')) b.onclick = () => confirm(`Force-release the lock on ${b.dataset.release}? The holder may still be editing.`) && act({ action: 'release-lock', id: b.dataset.release });
};
after.prefs = () => {
  for (const b of document.querySelectorAll('[data-pref]')) b.onclick = () => act({ action: 'pref', id: b.dataset.pref, op: b.dataset.op });
};
after.docs = () => {
  for (const b of document.querySelectorAll('[data-doc]')) b.onclick = () => { state.doc = b.dataset.doc; render('docs'); };
};

function feedHtml(events) {
  return events.map((e) => `<li class="${e.fresh && !reduced ? 'new' : ''}"><time datetime="${esc(e.ts)}" title="${esc(e.ts)}">${new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><div><strong>${esc(e.type)}</strong> ${e.item ? idBtn(e.item) : ''}${e.version ? ` v${e.version}` : ''} <span class="who">· ${esc(e.actor?.name || '')}${e.actor?.harness ? ` (${esc(e.actor.harness)})` : ''}</span>${e.data?.reason ? `<div class="sub" style="margin:0">${esc(e.data.reason)}</div>` : ''}${e.data?.gate ? `<div class="sub" style="margin:0">gate ${esc(e.data.gate)}${e.data.check ? ' / ' + esc(e.data.check) : ''}</div>` : ''}</div></li>`).join('') || '<li><span></span><span class="sub">Nothing yet.</span></li>';
}

// ---------- item drawer ----------
async function openItem(id, { soft } = {}) {
  state.drawerId = id;
  const d = $('#drawer');
  try {
    const it = await get(`/api/item?id=${encodeURIComponent(id)}`);
    $('#drawerTitle').textContent = `${it.id}`;
    const next = Array.isArray(it.next) ? it.next : [];
    $('#drawerBody').innerHTML = `<section><h2 style="font-size:var(--t-lg);margin:8px 0 4px">${esc(it.title)}</h2><div class="row">${chipFor(it.state)}<span class="chip">${esc(it.type)}</span><span class="chip">v${it.version}</span></div></section>
      <section><dl class="kv">${Object.entries(it.fields).filter(([k]) => !['approvals', 'overrides', 'evidence'].includes(k)).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</dd>`).join('')}</dl></section>
      ${Object.entries(it.links).length || it.inbound.length ? `<section><h3>Links</h3>${Object.entries(it.links).map(([r, ts]) => `<div>${esc(r)} → ${ts.map(idBtn).join(' ')}</div>`).join('')}${it.inbound.map((l) => `<div>${idBtn(l.from)} ${esc(l.rel)} this</div>`).join('')}</section>` : ''}
      ${Object.entries(it.sections).filter(([k]) => k).map(([k, v]) => `<section><h3>${esc(k)}</h3><div class="md">${esc(v)}</div></section>`).join('')}
      <section><h3>Next steps and gates</h3>${next.map((n) => `<div class="panel" style="margin-bottom:8px"><div class="row" style="justify-content:space-between"><strong>→ ${esc(n.to)}</strong>${n.gate ? `<span class="chip ${n.evaluation?.passed ? 'ok' : 'bad'}">${esc(n.gate)} ${n.evaluation?.passed ? 'met' : 'not met'}</span>` : ''}</div>${(n.evaluation?.checks || []).map((c) => `<div class="check"><span aria-hidden="true">${c.passed ? '✓' : c.overridden ? '~' : c.severity === 'warn' ? '!' : '✗'}</span><span><span class="sr">${c.passed ? 'passed' : 'failing'}</span>${esc(c.id)}: ${esc(c.message)}${!c.passed && !c.overridden && c.severity !== 'warn' ? ` <button class="linkish" data-override="${esc(n.gate)}|${esc(c.id)}">override…</button>` : ''}</span></div>`).join('')}${n.evaluation && !n.evaluation.approvals.ok ? `<div class="check"><span>✗</span><span>approval by ${esc((n.evaluation.approvals.required.roles || []).join('/'))} <button class="linkish" data-approve="${esc(n.gate)}">approve…</button></span></div>` : ''}<div class="row" style="margin-top:6px"><button class="btn primary" data-move="${esc(n.to)}" ${n.evaluation && !n.evaluation.passed ? 'disabled' : ''}>Move to ${esc(n.to)}</button></div></div>`).join('') || '<p class="sub">No transitions from this state.</p>'}</section>
      ${(it.fields.evidence || []).length ? `<section><h3>Evidence</h3>${it.fields.evidence.map((e) => `<div>${chipFor(e.result || 'none')} ${esc(e.type)} · ${esc(e.summary || '')} ${e.ref ? `<span class="id">${esc(e.ref)}</span>` : ''} <span class="sub">${ago(e.at)} ago</span></div>`).join('')}</section>` : ''}
      ${(it.trace?.code?.length || it.trace?.tests?.length) ? `<section><h3>Code and tests</h3>${[...(it.trace.code || []), ...(it.trace.tests || [])].slice(0, 20).map((r) => `<div class="id">${esc(r.file)}:${r.line}</div>`).join('')}</section>` : ''}
      <section><h3>History</h3><ul class="feed" style="max-height:300px">${feedHtml(it.history.slice().reverse())}</ul></section>`;
    for (const b of $('#drawerBody').querySelectorAll('[data-move]')) b.onclick = () => act({ action: 'transition', id: it.id, to: b.dataset.move });
    for (const b of $('#drawerBody').querySelectorAll('[data-approve]')) b.onclick = () => { const role = prompt('Approve as role:'); if (role) act({ action: 'approve', id: it.id, gate: b.dataset.approve, role }); };
    for (const b of $('#drawerBody').querySelectorAll('[data-override]')) b.onclick = () => {
      const [gate, check] = b.dataset.override.split('|');
      const reason = prompt(`Override ${check}: why is this acceptable?`);
      if (!reason) return;
      const evidence = prompt('Evidence (link, file or how the risk is covered):');
      act({ action: 'override', id: it.id, gate, check, reason, evidence });
    };
  } catch (e) {
    $('#drawerTitle').textContent = id;
    $('#drawerBody').innerHTML = `<p class="sub">${esc(e.message)}</p>`;
  }
  if (d.hidden) {
    d.hidden = false;
    if (!soft) $('#drawerClose').focus();
  }
}
function closeDrawer() {
  $('#drawer').hidden = true;
  state.drawerId = null;
}
$('#drawerClose').onclick = closeDrawer;

// ---------- graph (force layout on canvas) ----------
function layoutGraph(g, prev) {
  const old = new Map((prev?.nodes || []).map((n) => [n.id, n]));
  const nodes = g.nodes.map((n, i) => {
    const o = old.get(n.id);
    const a = (i / Math.max(1, g.nodes.length)) * Math.PI * 2;
    return { ...n, x: o?.x ?? Math.cos(a) * 200 + Math.random() * 20, y: o?.y ?? Math.sin(a) * 200 + Math.random() * 20, vx: 0, vy: 0 };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = g.edges.map((e) => ({ ...e, a: byId.get(e.from), b: byId.get(e.to) })).filter((e) => e.a && e.b);
  const deg = new Map();
  for (const e of edges) { deg.set(e.a.id, (deg.get(e.a.id) || 0) + 1); deg.set(e.b.id, (deg.get(e.b.id) || 0) + 1); }
  for (const n of nodes) n.r = 4 + Math.min(10, Math.sqrt(deg.get(n.id) || 0) * 2.2);
  return { nodes, edges, view: prev?.view || { x: 0, y: 0, k: 1 }, energy: 1, fitted: !!prev?.fitted };
}
function step(G, iters = 1) {
  const N = G.nodes;
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j];
      let dx = a.x - b.x, dy = a.y - b.y;
      let d2 = dx * dx + dy * dy || 0.01;
      if (d2 > 160000) continue;
      const f = 900 / d2;
      const d = Math.sqrt(d2);
      dx /= d; dy /= d;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const e of G.edges) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - 70) * 0.02;
      e.a.vx += (dx / d) * f; e.a.vy += (dy / d) * f; e.b.vx -= (dx / d) * f; e.b.vy -= (dy / d) * f;
    }
    let energy = 0;
    for (const n of N) {
      n.vx += -n.x * 0.002; n.vy += -n.y * 0.002;
      n.vx *= 0.82; n.vy *= 0.82;
      if (n !== G.dragging) { n.x += Math.max(-20, Math.min(20, n.vx)); n.y += Math.max(-20, Math.min(20, n.vy)); }
      energy += n.vx * n.vx + n.vy * n.vy;
    }
    G.energy = energy / Math.max(1, N.length);
  }
}
function fitGraph() {
  const G = state.graph;
  const cv = $('#cv');
  const vis = G.nodes.filter((n) => !state.hiddenTypes.has(n.type));
  if (!vis.length || !cv) return;
  const xs = vis.map((n) => n.x), ys = vis.map((n) => n.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min(2.2, (cv.clientWidth - 160) / Math.max(80, x1 - x0), (cv.clientHeight - 80) / Math.max(80, y1 - y0));
  G.view.k = Math.max(0.2, k);
  G.view.x = -((x0 + x1) / 2) * G.view.k;
  G.view.y = -((y0 + y1) / 2) * G.view.k;
}
let raf = null;
function initGraphCanvas() {
  const cv = $('#cv');
  const G = state.graph;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const resize = () => { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; drawGraph(); };
  new ResizeObserver(resize).observe(cv);
  const toWorld = (ev) => { const r = cv.getBoundingClientRect(); return { x: (ev.clientX - r.left - r.width / 2 - G.view.x) / G.view.k, y: (ev.clientY - r.top - r.height / 2 - G.view.y) / G.view.k }; };
  const hit = (p) => G.nodes.find((n) => !state.hiddenTypes.has(n.type) && (n.x - p.x) ** 2 + (n.y - p.y) ** 2 <= (n.r + 3) ** 2);
  let pan = null;
  let moved = false;
  cv.onpointerdown = (ev) => { cv.setPointerCapture(ev.pointerId); const w = toWorld(ev); const n = hit(w); moved = false; if (n) G.dragging = n; else pan = { x: ev.clientX - G.view.x, y: ev.clientY - G.view.y }; };
  cv.onpointermove = (ev) => {
    const w = toWorld(ev);
    if (G.dragging) { G.dragging.x = w.x; G.dragging.y = w.y; moved = true; kick(); return; }
    if (pan) { G.view.x = ev.clientX - pan.x; G.view.y = ev.clientY - pan.y; moved = true; drawGraph(); return; }
    const n = hit(w);
    const tip = $('#tip');
    if (n) { const r = cv.getBoundingClientRect(); tip.hidden = false; tip.style.left = `${ev.clientX - r.left + 12}px`; tip.style.top = `${ev.clientY - r.top + 12}px`; tip.textContent = `${n.id} · ${n.title} (${n.state})`; cv.style.cursor = 'pointer'; } else { tip.hidden = true; cv.style.cursor = 'grab'; }
  };
  cv.onpointerup = (ev) => { const w = toWorld(ev); const n = hit(w); if (!moved && n) openItem(n.id); G.dragging = null; pan = null; };
  cv.onwheel = (ev) => { ev.preventDefault(); const k = Math.exp(-ev.deltaY * 0.0015); G.view.k = Math.max(0.2, Math.min(4, G.view.k * k)); drawGraph(); };
  if (reduced || !G.fitted) { step(G, 220); fitGraph(); G.fitted = true; drawGraph(); }
  if (!reduced) kick();
}
function kick() {
  if (raf || reduced) { if (reduced) { step(state.graph, 30); drawGraph(); } return; }
  const loop = () => {
    step(state.graph, 2);
    drawGraph();
    raf = state.graph.energy > 0.02 && state.view === 'graph' ? requestAnimationFrame(loop) : null;
  };
  raf = requestAnimationFrame(loop);
}
function drawGraph() {
  const cv = $('#cv');
  if (!cv || !state.graph) return;
  const G = state.graph;
  const ctx = cv.getContext('2d');
  const cs = getComputedStyle(document.documentElement);
  const dpr = cv.width / Math.max(1, cv.clientWidth);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.setTransform(dpr * G.view.k, 0, 0, dpr * G.view.k, dpr * (cv.clientWidth / 2 + G.view.x), dpr * (cv.clientHeight / 2 + G.view.y));
  ctx.lineWidth = 1 / G.view.k;
  ctx.strokeStyle = cs.getPropertyValue('--border').trim();
  for (const e of G.edges) {
    if (state.hiddenTypes.has(e.a.type) || state.hiddenTypes.has(e.b.type)) continue;
    ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
  }
  const fg = cs.getPropertyValue('--fg').trim();
  ctx.font = `${11 / G.view.k}px system-ui, sans-serif`;
  for (const n of G.nodes) {
    if (state.hiddenTypes.has(n.type)) continue;
    ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    ctx.fillStyle = color(n.type); ctx.fill();
    if (/draft|proposed|backlog|open/.test(n.state)) { ctx.lineWidth = 2 / G.view.k; ctx.strokeStyle = cs.getPropertyValue('--surface').trim(); ctx.stroke(); ctx.lineWidth = 1 / G.view.k; ctx.strokeStyle = cs.getPropertyValue('--border').trim(); }
    if (G.view.k > 0.8 || G.nodes.length < 60) { ctx.fillStyle = fg; ctx.fillText(n.id, n.x + n.r + 3, n.y + 3); }
  }
}

// ---------- tiny markdown for documents and handoffs ----------
function mdToHtml(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  const inline = (s) => esc(s).replace(/&lt;br&gt;/g, '<br>').replace(/&lt;small&gt;(.*?)&lt;\/small&gt;/g, '<small class="sub">$1</small>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|\s)_([^_]+)_/g, '$1<em>$2</em>');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,6} /.test(l)) { const n = l.match(/^#+/)[0].length; out.push(`<h${Math.min(6, n + 1)}>${inline(l.slice(n + 1))}</h${Math.min(6, n + 1)}>`); }
    else if (/^\|/.test(l)) { const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); i--; const cells = (r) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()); out.push(`<table><thead><tr>${cells(rows[0]).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); }
    else if (/^\s*[-*] /.test(l)) { const items = []; while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, '')); i--; out.push(`<ul>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`); }
    else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  return out.join('\n');
}

// ---------- start ----------
window.fw = { views, state, get, act, esc, idBtn, chipFor, color, ago, openItem, render, toast };
const v4Ready = import('./v4.js').catch((e) => console.error('v4 views', e));
v4Ready.then(() => loadStatus()).then(route).catch((e) => (main.innerHTML = `<div class="empty">${esc(e.message)}</div>`));
connect();
setInterval(() => { if (state.view === 'sessions' || state.view === 'overview') render(state.view, { soft: true }); }, 30000);
