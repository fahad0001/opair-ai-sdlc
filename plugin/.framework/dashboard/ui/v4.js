// v4 dashboard views: memory graph, traceability flow and matrix, slices board,
// gates and overrides, quality, deliverable sync, impact, baselines,
// consolidation, framework health, models and cost, memory structure, timeline,
// project map. Graphs use the vendored Cytoscape.js (offline); matrices,
// treemap and timeline are plain SVG/HTML. Every view refreshes live.
const { views, state, get, esc, idBtn, chipFor, color, ago, openItem, render } = window.fw;
const cyLib = () => window.cytoscape;
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888';
const exportBtns = (id, svg) => `<div class="row"><button class="btn" data-export="${id}" data-kind="${svg ? 'svg' : 'png'}">Export ${svg ? 'SVG' : 'PNG'}</button></div>`;
let cyInstances = {};

function mountCy(id, elements, { layout = 'breadthfirst', directed = true } = {}) {
  const el = document.getElementById(id);
  if (!el || !cyLib()) return null;
  cyInstances[id]?.destroy?.();
  const fg = css('--fg') || '#222';
  const cy = cyLib()({
    container: el,
    elements,
    wheelSensitivity: 0.2,
    maxZoom: 1.4,
    style: [
      { selector: 'node', style: { label: 'data(label)', 'font-size': 10, color: fg, 'text-valign': 'bottom', 'text-margin-y': 4, 'background-color': 'data(color)', 'border-width': 2, 'border-color': 'data(border)', width: 'data(size)', height: 'data(size)', 'text-wrap': 'wrap', 'text-max-width': 170 } },
      { selector: 'node.gap', style: { 'background-opacity': 0, 'border-style': 'dashed', 'border-color': '#d62728', color: '#d62728' } },
      { selector: 'node.hub', style: { shape: 'round-rectangle' } },
      { selector: 'edge', style: { width: 1.4, 'line-color': '#9aa5b1', 'target-arrow-color': '#9aa5b1', 'target-arrow-shape': directed ? 'triangle' : 'none', 'curve-style': 'bezier', label: 'data(label)', 'font-size': 8, color: '#7b8794', 'text-rotation': 'autorotate' } },
      { selector: 'edge.gap', style: { 'line-style': 'dashed', 'line-color': '#d62728' } },
    ],
    layout: typeof layout === 'string' ? { name: layout, directed: true, spacingFactor: 1.1, animate: false } : layout,
  });
  cy.on('tap', 'node', (e) => e.target.data('open') && openItem(e.target.data('open')));
  cyInstances[id] = cy;
  return cy;
}
const STATE_BORDER = (s) => (/accepted|verified|passing|approved|resolved/.test(s) ? '#2ca02c' : /built|designed|specified|ready|active/.test(s) ? '#1f77b4' : /fail|open|blocked/.test(s) ? '#d62728' : '#9aa5b1');

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-export]');
  if (!b) return;
  const id = b.dataset.export;
  let href;
  if (b.dataset.kind === 'png' && cyInstances[id]) href = cyInstances[id].png({ full: true, bg: css('--bg') || '#fff', scale: 2 });
  else {
    const svg = document.querySelector(`#${id} svg`);
    if (!svg) return;
    href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  }
  const a = document.createElement('a');
  a.href = href;
  a.download = `${id}.${b.dataset.kind}`;
  a.click();
});

// ---------- memory graph ----------
views.graph = async () => {
  const g = await get('/api/graph');
  const types = [...new Set(g.nodes.map((n) => n.type))];
  const feat = state.graphFeature || '';
  setTimeout(() => {
    let nodes = g.nodes;
    if (feat) {
      const keep = new Set([feat]);
      for (let i = 0; i < 3; i++) for (const e of g.edges) if (keep.has(e.from) || keep.has(e.to)) (keep.add(e.from), keep.add(e.to));
      nodes = nodes.filter((n) => keep.has(n.id));
    }
    nodes = nodes.filter((n) => !state.hiddenTypes.has(n.type));
    const ids = new Set(nodes.map((n) => n.id));
    mountCy('cyGraph', [...nodes.map((n) => ({ data: { id: n.id, label: `${n.id}\n${n.title || ''}`, color: color(n.type), border: STATE_BORDER(n.state), size: n.type === 'feature' ? 30 : n.type === 'requirement' ? 24 : 16, open: n.id } })), ...g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e, i) => ({ data: { id: `e${i}`, source: e.from, target: e.to, label: e.rel } }))], { layout: state.graphLayout || 'cose' });
  }, 0);
  return `<h1>Memory graph</h1><p class="sub">Feature → requirement → criteria → design → tests → code → evidence. Colour = type, outline = state. Click a node for details.</p>
  <div class="filters"><label>Feature <select id="gFeat"><option value="">all</option>${g.nodes.filter((n) => n.type === 'feature').map((n) => `<option ${n.id === feat ? 'selected' : ''} value="${esc(n.id)}">${esc(n.id)} ${esc(n.title)}</option>`).join('')}</select></label>
  <label>Layout <select id="gLayout"><option value="cose">force</option><option value="breadthfirst" ${state.graphLayout === 'breadthfirst' ? 'selected' : ''}>layered</option><option value="concentric" ${state.graphLayout === 'concentric' ? 'selected' : ''}>concentric</option></select></label>
  ${types.map((t) => `<label class="chip"><input type="checkbox" data-type="${esc(t)}" ${state.hiddenTypes.has(t) ? '' : 'checked'}> <span style="color:${color(t)}">●</span> ${esc(t)}</label>`).join('')}</div>
  ${exportBtns('cyGraph')}<div id="cyGraph" class="cy"></div>`;
};
document.addEventListener('change', (e) => {
  if (e.target.id === 'gFeat') (state.graphFeature = e.target.value), render('graph');
  if (e.target.id === 'gLayout') (state.graphLayout = e.target.value), render('graph');
  if (e.target.dataset?.type && state.view === 'graph') (e.target.checked ? state.hiddenTypes.delete(e.target.dataset.type) : state.hiddenTypes.add(e.target.dataset.type)), render('graph');
  if (e.target.id === 'flowPick') (state.flowId = e.target.value), render('flow');
});

// ---------- traceability flow ----------
views.flow = async () => {
  const reqs = await get('/api/items?type=requirement');
  const id = state.flowId || reqs[0]?.id;
  if (!id) return '<h1>Traceability flow</h1><div class="empty">No requirements yet.</div>';
  const t = await get(`/api/v4/trace?id=${encodeURIComponent(id)}`);
  const cols = ['requirement', 'criteria', 'design', 'tests', 'code', 'evidence'];
  const els = [];
  const pos = {};
  const place = (col, key) => {
    pos[col] = (pos[col] || 0) + 1;
    return { x: cols.indexOf(col) * 220, y: pos[col] * 70 };
  };
  const node = (id2, label, col, cls = '', open) => els.push({ data: { id: id2, label, color: color(col), border: cls === 'gap' ? '#d62728' : '#9aa5b1', size: 18, open }, position: place(col, id2), classes: cls });
  const edge = (a, b, cls = '') => els.push({ data: { id: `${a}->${b}`, source: a, target: b }, classes: cls });
  node(t.id, `${t.id}\n${t.title}`, 'requirement', '', t.id);
  for (const c of t.criteria) {
    node(c.id, `${c.key} ${c.text.slice(0, 40)}`, 'criteria');
    edge(t.id, c.id);
    if (!c.design.length && t.designImpact?.required) {
      node(`${c.id}#d`, 'no design', 'design', 'gap');
      edge(c.id, `${c.id}#d`, 'gap');
    }
    for (const d of c.design) {
      if (!els.some((x) => x.data.id === d)) node(d, d, 'design', '', d);
      edge(c.id, d);
    }
    if (!c.tests.length) {
      node(`${c.id}#t`, 'no test case', 'tests', 'gap');
      edge(c.id, `${c.id}#t`, 'gap');
    }
    for (const tc of c.tests) {
      if (!els.some((x) => x.data.id === tc)) node(tc, tc, 'tests', '', tc);
      edge(c.id, tc);
    }
    if (!c.tagged.length && /^(AC|ERR)/.test(c.key)) {
      node(`${c.id}#c`, 'no tagged test', 'code', 'gap');
      edge(c.id, `${c.id}#c`, 'gap');
    }
    for (const f of c.tagged) {
      if (!els.some((x) => x.data.id === f)) node(f, f, 'code');
      edge(c.id, f);
    }
  }
  for (const e of t.evidence.filter((x) => ['build', 'tests', 'quality-gate'].includes(x.type))) {
    const k = `ev:${e.type}:${e.slice || ''}`;
    if (els.some((x) => x.data.id === k)) continue;
    node(k, `${e.type} ${e.slice || ''} ${e.result}`, 'evidence', e.result === 'fail' ? 'gap' : '');
    edge(t.id, k);
  }
  setTimeout(() => mountCy('cyFlow', els, { layout: { name: 'preset' } }), 0);
  return `<h1>Traceability flow</h1><p class="sub">One requirement left to right: criteria, design, tests, code per repo and evidence. Gaps are red dashed stubs.</p>
  <div class="filters"><label>Requirement <select id="flowPick">${reqs.map((r) => `<option ${r.id === id ? 'selected' : ''} value="${esc(r.id)}">${esc(r.id)} ${esc(r.title)}</option>`).join('')}</select></label></div>${exportBtns('cyFlow')}<div id="cyFlow" class="cy"></div>`;
};

// ---------- traceability matrix ----------
views.matrix = async () => {
  const m = await get('/api/v4/matrix');
  const cell = (c) => `<td class="mx ${c.tests && c.tagged ? 'ok' : c.tests || c.tagged ? 'warn' : 'bad'}" title="${c.key}: ${c.tests} test case(s), ${c.design} design, ${c.tagged} tagged test(s)">${esc(c.key)}</td>`;
  return `<h1>Traceability matrix</h1><p class="sub">Green: test case and tagged test · amber: one of them · red: neither. Requirements without design show their reason.</p>${exportBtns('mx', true)}
  <div class="panel" id="mx"><table><thead><tr><th>Requirement</th><th>State</th><th>Design</th><th>Criteria and cases</th></tr></thead><tbody>${m.map((r) => `<tr><td>${idBtn(r.id)} ${esc(r.title)}</td><td>${chipFor(r.state)}</td><td>${r.designImpact?.required === false ? `<span class="sub">none: ${esc(r.designImpact.reason || '')}</span>` : r.criteria.some((c) => c.design) ? 'yes' : '<span class="chip bad">missing</span>'}</td><td><table class="inner"><tr>${r.criteria.map(cell).join('')}</tr></table></td></tr>`).join('') || '<tr><td colspan="4" class="sub">No requirements.</td></tr>'}</tbody></table></div>`;
};

// ---------- slices board ----------
views.slices = async () => {
  const s = await get('/api/v4/slices');
  const dot = (r) => `<span class="chip ${r === 'pass' ? 'ok' : r === 'fail' ? 'bad' : ''}">${r || '—'}</span>`;
  return `<h1>Slices board</h1><p class="sub">Where every requirement stands in each repo, what blocks it, who acts next.</p><div class="board">${s.columns.map((c) => {
    const rows = s.rows.filter((r) => r.state === c);
    const wip = s.wip?.[c];
    return `<section class="col ${wip && rows.length > wip ? 'over' : ''}"><h3><span>${esc(c)}</span><span class="wip">${rows.length}${wip ? ` / ${wip}` : ''}</span></h3>${rows.map((r) => `<button class="card" data-open="${esc(r.id)}"><div class="t">${esc(r.title)}</div><div class="m"><span class="id">${esc(r.id)}</span>${r.priority ? `<span>${esc(r.priority)}</span>` : ''}${r.owner ? `<span>${esc(r.owner)}</span>` : ''}</div><div class="m">${Object.entries(r.slices).map(([k, v]) => `<span title="build ${v.build || '—'}, tests ${v.tests || '—'}, quality ${v.quality || '—'}">${esc(k)} ${dot(v.build)}</span>`).join(' ')}</div>${r.blocking.length ? `<div class="m bad">${esc(r.nextGate)}: ${esc(r.blocking.slice(0, 3).join(', '))}</div>` : ''}</button>`).join('') || '<p class="sub" style="padding:4px">empty</p>'}</section>`;
  }).join('')}</div>`;
};

// ---------- gates and overrides ----------
views.gates = async () => {
  const g = await get('/api/v4/gates');
  return `<h1>Gates and overrides</h1>
  <h2>Pass rate per gate</h2><div class="panel"><table><thead><tr><th>Gate</th><th class="num">Passed</th><th class="num">Failed</th><th>Rate</th></tr></thead><tbody>${g.rates.map((r) => { const pct = r.passed + r.failed ? Math.round((100 * r.passed) / (r.passed + r.failed)) : 0; return `<tr><td>${esc(r.gate)}</td><td class="num">${r.passed}</td><td class="num">${r.failed}</td><td style="min-width:140px"><div class="bar ${pct >= 80 ? 'ok' : pct >= 50 ? 'warn' : 'bad'}"><span style="width:${pct}%"></span></div></td></tr>`; }).join('') || '<tr><td colspan="4" class="sub">No gate checks yet.</td></tr>'}</tbody></table></div>
  <h2>Approvals waiting</h2><div class="panel"><table><tbody>${g.waiting.map((w) => `<tr><td>${idBtn(w.id)} ${esc(w.title)}</td><td>${esc(w.gate)}</td><td>${esc((w.roles || []).join(', '))}</td><td><code>fw approve ${esc(w.id)} ${esc(w.gate)}</code></td></tr>`).join('') || '<tr><td class="sub">Nothing waiting.</td></tr>'}</tbody></table></div>
  <h2>Queue (decisions for people)</h2><div class="panel"><table><tbody>${g.queue.map((q) => `<tr><td>${q.item ? idBtn(q.item) : ''}</td><td>${esc(q.reason || q.title)}</td><td>${q.command ? `<code>${esc(q.command)}</code>` : ''}</td><td>${ago(q.at)} ago</td></tr>`).join('') || '<tr><td class="sub">Empty.</td></tr>'}</tbody></table></div>
  <h2>Overrides</h2><div class="panel"><table><thead><tr><th>Item</th><th>Gate / check</th><th>By</th><th>Reason</th><th>Risk</th><th>Expires</th></tr></thead><tbody>${g.overrides.map((o) => `<tr><td>${idBtn(o.item)}</td><td>${esc(o.gate)} / ${esc(o.check)}</td><td>${esc(o.by)}</td><td>${esc(o.reason)}</td><td>${esc(o.risk)}</td><td>${o.expires ? `<span class="chip ${o.expired ? 'bad' : 'warn'}">${o.expired ? 'expired' : esc(o.expires.slice(0, 10))}</span>` : 'never'}</td></tr>`).join('') || '<tr><td colspan="6" class="sub">No overrides.</td></tr>'}</tbody></table></div>`;
};

// ---------- quality ----------
const spark = (hist) => `<svg width="120" height="18" role="img" aria-label="recent builds">${hist.slice().reverse().map((h, i) => `<rect x="${i * 12}" y="2" width="10" height="14" rx="2" fill="${h.ok ? '#2ca02c' : '#d62728'}"><title>${esc(h.commit?.slice(0, 7))} ${h.ok ? 'pass' : 'fail'}</title></rect>`).join('')}</svg>`;
views.quality = async () => {
  const q = await get('/api/v4/quality');
  return `<h1>Quality</h1><p class="sub">Latest build and quality results per repo, fetched after each push; verify loops per requirement.</p>
  ${q.repos.map((r) => `<div class="panel"><h2>${esc(r.repo)} <span class="sub">${esc(r.commit?.slice(0, 7) || '')} ${esc(r.branch || '')} · ${ago(r.at)} ago</span> ${r.watching.length ? '<span class="chip warn">build running</span>' : ''}</h2>${spark(r.history)}<table><tbody>${r.results.map((x) => `<tr><td>${esc(x.kind)}</td><td>${esc(x.system)}</td><td>${chipFor(x.result)}</td><td>${x.kind === 'quality' ? `coverage ${esc(x.newCoverage ?? x.coverage ?? '—')}% ${(x.conditions || []).map((c) => esc(`${c.metric} ${c.actual}/${c.threshold}`)).join(', ')}` : x.tests ? `${x.tests.failed || 0} of ${(x.tests.failed || 0) + (x.tests.passed || 0)} tests failed` : esc(x.summary || '')}</td></tr>`).join('')}</tbody></table></div>`).join('') || '<div class="empty">No evidence yet. Configure evidence sources and push, or run fw evidence pull --repo NAME.</div>'}
  <h2>Verify loops per requirement</h2><div class="panel"><table><tbody>${Object.entries(q.loops).sort((a, b) => b[1] - a[1]).map(([id, n]) => `<tr><td>${idBtn(id)}</td><td class="num">${n}</td></tr>`).join('') || '<tr><td class="sub">No failed checks.</td></tr>'}</tbody></table></div>`;
};

// ---------- deliverable sync ----------
views.sync = async () => {
  const s = await get('/api/v4/sync');
  return `<h1>Deliverable sync</h1><p class="sub">What a publish would change, and drift reported by the last pull. Publish with <code>fw publish NAME --dry-run</code>, then <code>--apply</code>.</p>${s.map((d) => `<h2>${esc(d.deliverable)} <span class="sub">via ${esc(d.connector)}</span></h2><div class="panel"><table><thead><tr><th>Key</th><th>Change</th><th>Remote</th><th>State</th><th>Drift</th></tr></thead><tbody>${d.rows.map((r) => `<tr><td>${idBtn(r.item)} ${esc(r.key.includes('#') ? r.key.split('#')[1] : '')}</td><td>${chipFor(r.op === 'unchanged' ? 'passing' : r.op)}</td><td>${esc(r.remote || '—')}</td><td>${esc(r.state || '—')}</td><td>${r.drift ? `<span class="chip bad">${esc(r.drift)}</span>` : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="sub">Nothing to publish.</td></tr>'}</tbody></table></div>`).join('') || '<div class="empty">No deliverables configured in project/fw.config.json.</div>'}`;
};

// ---------- impact ----------
views.impact = async () => {
  const id = state.impactId || '';
  if (id) {
    const g = await get(`/api/v4/impact?id=${encodeURIComponent(id)}`);
    setTimeout(() => mountCy('cyImpact', [...g.nodes.map((n) => ({ data: { id: n.id, label: `${n.id}\n${n.title}`, color: color(n.type), border: n.distance === 0 ? '#d62728' : STATE_BORDER(n.state), size: n.distance === 0 ? 30 : 22 - n.distance * 3, open: n.id } })), ...g.edges.map((e, i) => ({ data: { id: `i${i}`, source: e.from, target: e.to, label: e.rel } }))], { layout: { name: 'concentric', concentric: (n) => 10 - (g.nodes.find((x) => x.id === n.id())?.distance || 0), levelWidth: () => 1 } }), 0);
    state.impactData = g;
  }
  return `<h1>Impact analysis</h1><p class="sub">What changing an item would touch, across all repos (three typed links deep).</p><form class="filters" id="impactForm"><input id="impactId" placeholder="Item ID" value="${esc(id)}"><button class="btn primary">Show impact</button></form>${id ? `${exportBtns('cyImpact')}<div id="cyImpact" class="cy"></div><p class="sub">Code files: ${esc((state.impactData?.code || []).slice(0, 20).join(', ') || 'none found')}</p>` : ''}`;
};
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'impactForm') return;
  e.preventDefault();
  state.impactId = document.getElementById('impactId').value.trim();
  render('impact');
});

// ---------- baselines ----------
views.baselines = async () => {
  const b = await get('/api/baselines');
  return `<h1>Baselines</h1><p class="sub">Named snapshots for "as of" views. Create with <code>fw baseline create NAME</code>; compare with <code>fw baseline diff A B</code>.</p><div class="panel"><table><tbody>${(b || []).map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.created || x.at || '')}</td><td class="num">${esc(x.count ?? '')}</td><td>${esc(x.note || '')}</td></tr>`).join('') || '<tr><td class="sub">No baselines.</td></tr>'}</tbody></table></div>`;
};

// ---------- consolidation ----------
views.consolidation = async () => {
  const c = await get('/api/v4/consolidation');
  return `<h1>Consolidation</h1><p class="sub">Merging memories: runs, automatic decisions, open conflicts, and every old ID mapped to its new ID.</p>
  ${c.merged ? `<div class="tiles"><div class="tile"><b>${c.merged.merged}</b><span>merged</span></div><div class="tile"><b>${c.merged.automatic}</b><span>automatic</span></div><div class="tile"><b>${c.merged.conflicts.length}</b><span>conflicts</span></div></div><div class="panel"><table><tbody>${c.merged.conflicts.map((x) => `<tr><td><code>${esc(x.key)}</code></td><td>${esc(JSON.stringify(x.a)?.slice(0, 80))}</td><td>${esc(JSON.stringify(x.b)?.slice(0, 80))}</td></tr>`).join('') || '<tr><td class="sub">No conflicts.</td></tr>'}</tbody></table></div>` : '<div class="empty">No consolidation run yet (fw consolidate).</div>'}
  <h2>Runs</h2><div class="panel"><table><tbody>${c.runs.map((r) => `<tr><td>${esc(r.ts.slice(0, 16))}</td><td>${esc(r.type)}</td><td>${esc(JSON.stringify(r.data).slice(0, 120))}</td></tr>`).join('') || '<tr><td class="sub">None.</td></tr>'}</tbody></table></div>
  <h2>Old ID look-up</h2><div class="panel"><table><tbody>${c.aliases.map((a) => `<tr><td>${esc(a[0])}</td><td>${esc(a[1])}</td><td>${idBtn(a[2])}</td></tr>`).join('') || '<tr><td class="sub">No aliases.</td></tr>'}</tbody></table></div>`;
};

// ---------- framework health ----------
views.health = async () => {
  const h = await get('/api/v4/health');
  return `<h1>Framework health</h1><p class="sub">Installed framework and schema version, local edits to managed files, unchecked changes found by fw audit.</p><div class="panel"><table><tbody>${(h.checks || []).map((c) => `<tr><td>${c.ok ? '<span class="chip ok">ok</span>' : '<span class="chip bad">check</span>'}</td><td>${esc(c.check)}</td><td>${esc(c.detail)}</td></tr>`).join('')}</tbody></table></div>${h.audit ? `<p class="sub">Last audit: ${h.audit.findings} finding(s). Run <code>fw audit</code>.</p>` : '<p class="sub">No audit yet: run <code>fw audit</code>.</p>'}`;
};

// ---------- models and cost ----------
views.models = async () => {
  const m = await get('/api/v4/models');
  return `<h1>Models and cost</h1><p class="sub">Sessions per role, model and tier; escalations to strong variants (${m.escalations}). First-pass gate rates: <code>fw report models</code>.</p><div class="panel"><table><thead><tr><th>Role</th><th>Tier</th><th>Model</th><th class="num">Sessions</th></tr></thead><tbody>${m.runs.map((r) => `<tr><td>${esc(r.role)}</td><td>${esc(r.tier)}</td><td>${esc(r.model)}</td><td class="num">${r.sessions}</td></tr>`).join('') || '<tr><td colspan="4" class="sub">No agent sessions recorded yet.</td></tr>'}</tbody></table></div><h2>Tiers</h2><pre class="code">${esc(JSON.stringify({ tiers: m.tiers, roles: m.roles }, null, 2))}</pre>`;
};

// ---------- memory structure (treemap) ----------
views.structure = async () => {
  const cells = await get('/api/v4/structure');
  const W = 900;
  const H = 420;
  const total = cells.reduce((a, c) => a + c.count, 0) || 1;
  const byType = {};
  for (const c of cells) (byType[c.type] ||= []).push(c);
  let x = 0;
  const rects = [];
  const now = Date.now();
  for (const [t, list] of Object.entries(byType)) {
    const tw = (W * list.reduce((a, c) => a + c.count, 0)) / total;
    let y = 0;
    const sub = list.reduce((a, c) => a + c.count, 0);
    for (const c of list) {
      const h = (H * c.count) / sub;
      const age = c.newest ? (now - Date.parse(c.newest)) / 86400e3 : 999;
      const op = age < 14 ? 1 : age < 60 ? 0.7 : age < 180 ? 0.45 : 0.25;
      rects.push(`<g><rect x="${x + 1}" y="${y + 1}" width="${Math.max(0, tw - 2)}" height="${Math.max(0, h - 2)}" fill="${color(t)}" fill-opacity="${op}" rx="3"><title>${esc(t)} · ${esc(c.component)}: ${c.count} item(s), newest ${esc(c.newest?.slice(0, 10) || '—')}</title></rect>${tw > 60 && h > 22 ? `<text x="${x + 6}" y="${y + 16}" font-size="11" fill="currentColor">${esc(t)} · ${esc(c.component)} (${c.count})</text>` : ''}</g>`);
      y += h;
    }
    x += tw;
  }
  return `<h1>Memory structure</h1><p class="sub">Memory by type and component; faded areas have not changed for a long time, so stale or thin knowledge stands out.</p>${exportBtns('tm', true)}<div class="panel" id="tm"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="memory treemap">${rects.join('')}</svg></div>`;
};

// ---------- timeline ----------
views.timeline = async () => {
  const id = state.timelineId || '';
  const ev = await get(`/api/v4/timeline${id ? `?id=${encodeURIComponent(id)}` : ''}`);
  const W = 900;
  const lanes = ['session', 'gate', 'evidence', 'publish', 'item', 'handoff', 'stop', 'escalation', 'queue'];
  const ts = ev.map((e) => Date.parse(e.ts));
  const t0 = Math.min(...ts, Date.now() - 86400e3);
  const t1 = Math.max(...ts, Date.now());
  const xOf = (t) => 110 + ((W - 130) * (t - t0)) / Math.max(1, t1 - t0);
  const dots = ev.map((e) => {
    const lane = lanes.findIndex((l) => e.type.startsWith(l));
    const failed = /failed|refused|override/.test(e.type) || e.data?.passed === false;
    return `<circle cx="${xOf(Date.parse(e.ts)).toFixed(1)}" cy="${20 + Math.max(0, lane) * 26}" r="5" fill="${failed ? '#d62728' : color(lanes[Math.max(0, lane)])}"><title>${esc(e.ts.slice(0, 16))} ${esc(e.type)} ${esc(e.item || '')} ${esc(e.by || '')}</title></circle>`;
  });
  return `<h1>Timeline</h1><p class="sub">Ledger events over time: sessions, gates, overrides, publishes and builds. Red marks failures, refusals and overrides.</p><form class="filters" id="tlForm"><input id="tlId" placeholder="Item ID (empty: project)" value="${esc(id)}"><button class="btn">Show</button></form>${exportBtns('tl', true)}<div class="panel" id="tl"><svg viewBox="0 0 ${W} ${30 + lanes.length * 26}" width="100%" role="img" aria-label="timeline">${lanes.map((l, i) => `<text x="4" y="${24 + i * 26}" font-size="11" fill="currentColor">${l}</text><line x1="110" x2="${W - 20}" y1="${20 + i * 26}" y2="${20 + i * 26}" stroke="#ccd3da" stroke-width="1"/>`).join('')}${dots.join('')}</svg></div>`;
};
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'tlForm') return;
  e.preventDefault();
  state.timelineId = document.getElementById('tlId').value.trim();
  render('timeline');
});

// ---------- project map ----------
views.map = async () => {
  const m = await get('/api/v4/map');
  const els = [{ data: { id: 'hub', label: `${m.hub.name} (hub)\nfw ${m.hub.framework} · ${m.hub.topology}`, color: '#3a6ff7', border: '#3a6ff7', size: 44 }, classes: 'hub' }];
  for (const r of m.repos) {
    els.push({ data: { id: `r:${r.component}`, label: `${r.component}\nbuild ${r.build || '—'} · quality ${r.quality || '—'}${r.coverage != null ? ` · ${r.coverage}%` : ''}${r.findings ? ` · ${r.findings} findings` : ''}${r.hooks ? '' : ' · no hooks'}`, color: r.build === 'fail' || r.quality === 'fail' ? '#d62728' : r.build === 'pass' ? '#2ca02c' : '#9aa5b1', border: r.linked ? '#2ca02c' : '#d62728', size: 30 } });
    els.push({ data: { id: `e:${r.component}`, source: 'hub', target: `r:${r.component}`, label: r.linked ? 'linked' : 'not linked' }, classes: r.linked ? '' : 'gap' });
  }
  for (const x of m.external) {
    els.push({ data: { id: `x:${x}`, label: x, color: '#E69F00', border: '#E69F00', size: 20 } });
    els.push({ data: { id: `ex:${x}`, source: 'hub', target: `x:${x}`, label: 'connector' } });
  }
  setTimeout(() => mountCy('cyMap', els, { layout: { name: 'concentric', concentric: (n) => (n.id() === 'hub' ? 2 : 1), levelWidth: () => 1, minNodeSpacing: 60 }, directed: false }), 0);
  return `<h1>Project map</h1><p class="sub">The hub and its spokes: each repo with its last build, quality gate and coverage, open findings and whether git hooks are set; outside tools as connectors.</p>${exportBtns('cyMap')}<div id="cyMap" class="cy"></div>`;
};
