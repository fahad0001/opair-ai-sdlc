// Deliverables: documents generated from memory as defined by the document
// profile (SRS, SDD, STS, product spec, ...). Markdown is the source format;
// HTML and JSON are rendered from it. Connectors publish them to other tools.
import path from 'node:path';
import { traceReport } from './gates.mjs';
import { FwError, atomicWrite, ensureDir, nowIso } from './util.mjs';

export function listDeliverables(project) {
  return (project.way.deliverables || []).map((d) => ({ name: d.name, title: d.title, sections: d.sections.length }));
}

export function generateDeliverable(project, name, { baseline } = {}) {
  const d = (project.way.deliverables || []).find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!d) throw new FwError('E_NOT_FOUND', `no deliverable "${name}" in the ${project.way.documents.name} profile. Available: ${listDeliverables(project).map((x) => x.name).join(', ') || 'none'}`);
  const idx = project.index.refresh();
  const base = baseline ? project.store.baseline(baseline) : null;
  const lines = [];
  const vars = { 'project.name': project.cfg.project.name, 'project.key': project.cfg.project.key };
  const fill = (s) => String(s).replace(/\{\{([\w.]+)\}\}/g, (_, k) => vars[k] ?? '');
  lines.push(`# ${d.title}`, '', `${project.cfg.project.name} · generated ${nowIso().slice(0, 16).replace('T', ' ')} UTC${base ? ` · baseline ${base.name}` : ''} · source: fw memory`, '');
  let n = 0;
  for (const s of d.sections) {
    n++;
    lines.push(`## ${n}. ${s.title}`, '');
    if (s.text) lines.push(fill(s.text), '');
    if (s.items) {
      let rows = idx.all().filter((r) => r.type === s.items.type);
      if (s.items.state) rows = rows.filter((r) => [].concat(s.items.state).includes(r.state));
      if (base) rows = rows.filter((r) => base.items[r.id]);
      if (!rows.length) {
        lines.push('_No items._', '');
        continue;
      }
      const groups = new Map();
      for (const r of rows.sort((a, b) => a.id.localeCompare(b.id))) {
        const g = s.items.groupBy ? r[s.items.groupBy] ?? r.fields?.[s.items.groupBy] ?? 'Other' : '';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(r);
      }
      let gi = 0;
      for (const [g, list] of groups) {
        gi++;
        if (g) lines.push(`### ${n}.${gi} ${String(g).replace(/^./, (c) => c.toUpperCase())}`, '');
        for (const r of list) {
          const item = project.store.get(r.id);
          const meta = (s.items.fields || []).map((f) => `${f}: ${f === 'state' ? item.state : item.fields[f] ?? '—'}`).join(' · ');
          lines.push(`${g ? '####' : '###'} ${item.id} ${item.title}`, '');
          lines.push(`<small>v${item.version}${meta ? ' · ' + meta : ''}</small>`, '');
          for (const sec of s.items.include || Object.keys(item.sections).filter(Boolean)) {
            const text = item.sections[sec];
            if (text && !/^<!--/.test(text.trim())) lines.push(`**${sec}.** ${text.includes('\n') ? '\n\n' + text : text}`, '');
          }
          const links = Object.entries(item.links).map(([rel, ids]) => `${rel} ${ids.join(', ')}`);
          if (links.length) lines.push(`_Trace: ${links.join('; ')}_`, '');
        }
      }
    }
    if (s.matrix) {
      const { rows: rt, cols: ct, rel } = s.matrix;
      const rowsList = idx.all().filter((r) => r.type === rt).sort((a, b) => a.id.localeCompare(b.id));
      const cover = new Map(rowsList.map((r) => [r.id, []]));
      for (const c of idx.all().filter((r) => r.type === ct)) {
        for (const t of c.links?.[rel] || []) {
          const b = t.replace(/\.[A-Za-z]+\d+$/, '');
          if (cover.has(b)) cover.get(b).push(`${c.id}${t !== b ? ` (${t.split('.').pop()})` : ''} ${c.state}`);
        }
      }
      lines.push(`| ${rt} | title | state | ${ct} (${rel}) |`, '|---|---|---|---|');
      for (const r of rowsList) lines.push(`| ${r.id} | ${r.title.replace(/\|/g, '\\|')} | ${r.state} | ${cover.get(r.id).join('<br>') || '**none**'} |`);
      const covered = [...cover.values()].filter((v) => v.length).length;
      lines.push('', `Coverage: ${covered}/${rowsList.length} (${rowsList.length ? Math.round((100 * covered) / rowsList.length) : 100}%).`, '');
    }
    if (s.trace) {
      const tr = traceReport(project);
      lines.push('| Rule | Covered | Coverage | Gaps |', '|---|---|---|---|');
      for (const r of tr.rules) lines.push(`| ${r.rule} | ${r.covered}/${r.total} | ${r.coverage}% | ${r.gaps.slice(0, 8).join(', ')}${r.gaps.length > 8 ? ' …' : ''} |`);
      lines.push('');
    }
  }
  return { name: d.name, title: d.title, markdown: lines.join('\n') };
}

export function writeDeliverable(project, name, { format = 'md', out } = {}) {
  const doc = generateDeliverable(project, name);
  // --out may name a file (its extension sets the format) or a folder.
  const asFile = out && /\.(md|html|json)$/i.test(out);
  if (asFile && !arguments[2]?.format) format = out.split('.').pop().toLowerCase();
  const dir = out ? (asFile ? path.dirname(path.resolve(out)) : path.resolve(out)) : project.paths.out;
  ensureDir(dir);
  const file = asFile ? path.resolve(out) : path.join(dir, `${doc.name}.${format === 'html' ? 'html' : format === 'json' ? 'json' : 'md'}`);
  const body = format === 'html' ? markdownToHtml(doc.markdown, doc.title) : format === 'json' ? JSON.stringify(doc, null, 2) : doc.markdown;
  atomicWrite(file, body);
  return { file, ...doc };
}

// Small Markdown renderer for generated documents (headings, paragraphs, lists,
// tables, emphasis, code). Enough for deliverables; not a general converter.
export function markdownToHtml(md, title = 'Document') {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s).replace(/&lt;br&gt;/g, '<br>').replace(/&lt;small&gt;(.*?)&lt;\/small&gt;/g, '<small>$1</small>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/_([^_]+)_/g, '<em>$1</em>');
  const out = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,6} /.test(l)) {
      const lvl = l.match(/^#+/)[0].length;
      out.push(`<h${lvl}>${inline(l.slice(lvl + 1))}</h${lvl}>`);
    } else if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
      out.push('<table><thead><tr>' + cells(rows[0]).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' + rows.slice(2).map((r) => '<tr>' + cells(r).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
    } else if (/^\s*[-*] /.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ''));
      i--;
      out.push('<ul>' + items.map((x) => `<li>${inline(x)}</li>`).join('') + '</ul>');
    } else if (/^```/.test(l)) {
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#1d2125}h1,h2,h3,h4{line-height:1.25}table{border-collapse:collapse;width:100%;margin:1rem 0;font-size:14px}th,td{border:1px solid #d0d5da;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f5f7}code{background:#f3f5f7;padding:1px 4px;border-radius:3px}small{color:#5c6670}</style></head><body>${out.join('\n')}</body></html>\n`;
}
