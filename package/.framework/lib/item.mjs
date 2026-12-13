// Item file format: Markdown with YAML front-matter and level-2 sections.
//
//   ---
//   id: REQ-CART-7K2Q
//   type: requirement
//   title: Customers can save a cart
//   version: 3
//   state: specified
//   links: { refines: [FEAT-CART-2M4P] }
//   ---
//   ## Statement
//   ...
//
// The content hash covers everything except `version`, `updated` and `hash`,
// so a hash compares meaning, not bookkeeping.
import { parse as yamlParse, stringify as yamlStringify } from './vendor/yaml.mjs';
import { sha256, FwError, isObj } from './util.mjs';

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const BOOKKEEPING = new Set(['version', 'updated', 'hash']);
const FIELD_ORDER = ['id', 'type', 'title', 'state', 'version', 'owner', 'priority', 'component', 'components', 'links', 'aliases', 'tags', 'created', 'updated'];

export function parseItem(text, file = '<memory>') {
  const m = text.match(FM);
  if (!m) throw new FwError('E_FORMAT', `${file}: missing YAML front-matter`);
  let fields;
  try {
    fields = yamlParse(m[1]) || {};
  } catch (e) {
    throw new FwError('E_FORMAT', `${file}: invalid front-matter: ${e.message}`);
  }
  if (!isObj(fields)) throw new FwError('E_FORMAT', `${file}: front-matter must be a mapping`);
  const body = text.slice(m[0].length);
  const sections = parseSections(body);
  const links = normalizeLinks(fields.links);
  return {
    id: fields.id,
    type: fields.type,
    title: fields.title || '',
    version: Number.isInteger(fields.version) ? fields.version : 1,
    state: fields.state,
    fields,
    links,
    body,
    sections,
  };
}

export function normalizeLinks(links) {
  const out = {};
  if (!isObj(links)) return out;
  for (const [rel, v] of Object.entries(links)) {
    const arr = Array.isArray(v) ? v : v == null ? [] : [v];
    const clean = [...new Set(arr.map(String).filter(Boolean))];
    if (clean.length) out[rel] = clean;
  }
  return out;
}

// Sections keyed by their level-2 heading. Text before the first heading is
// kept under the empty key so nothing is lost on a round trip.
export function parseSections(body) {
  const sections = {};
  const order = [];
  let current = '';
  let buf = [];
  const flush = () => {
    const text = buf.join('\n').replace(/^\n+|\s+$/g, '');
    if (current || text) {
      sections[current] = text;
      order.push(current);
    }
  };
  for (const line of body.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (h && !line.startsWith('###')) {
      flush();
      current = h[1].trim();
      buf = [];
    } else buf.push(line);
  }
  flush();
  Object.defineProperty(sections, '__order', { value: order, enumerable: false });
  return sections;
}

export function renderSections(sections, preferredOrder = []) {
  const keys = Object.keys(sections);
  const order = [...new Set([...(sections.__order || []), ...preferredOrder.filter((k) => k in sections), ...keys])].filter((k) => k in sections);
  const parts = [];
  for (const k of order) {
    const text = (sections[k] ?? '').toString().replace(/\s+$/g, '');
    if (k === '') {
      if (text) parts.push(text);
    } else parts.push(`## ${k}\n\n${text}`.replace(/\s+$/g, ''));
  }
  return parts.join('\n\n') + '\n';
}

export function orderedFields(fields) {
  const out = {};
  for (const k of FIELD_ORDER) if (fields[k] !== undefined) out[k] = fields[k];
  for (const k of Object.keys(fields).sort()) if (!(k in out) && fields[k] !== undefined) out[k] = fields[k];
  return out;
}

export function serializeItem(item, sectionOrder = []) {
  const fields = { ...item.fields, id: item.id, type: item.type, title: item.title, version: item.version };
  if (item.state !== undefined) fields.state = item.state;
  const links = normalizeLinks(item.links);
  if (Object.keys(links).length) fields.links = links;
  else delete fields.links;
  delete fields.hash;
  const fm = yamlStringify(orderedFields(fields), { lineWidth: 0 }).trimEnd();
  const body = item.sections ? renderSections(item.sections, sectionOrder) : item.body || '';
  return `---\n${fm}\n---\n\n${body.replace(/^\n+/, '')}`;
}

export function contentHash(item) {
  const fields = Object.fromEntries(Object.entries({ ...item.fields, title: item.title, state: item.state, links: normalizeLinks(item.links) }).filter(([k]) => !BOOKKEEPING.has(k)));
  const sections = item.sections ? Object.fromEntries(Object.entries(item.sections).map(([k, v]) => [k, String(v).trim()])) : { '': (item.body || '').trim() };
  return sha256(JSON.stringify(sortDeep({ fields, sections }))).slice(0, 16);
}

export function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])]));
  return v;
}

// Sub-items: numbered entries inside a section, e.g. "AC1:", "- **AC2** ...".
// They get stable sub-IDs such as REQ-CART-7K2Q.AC2 for precise trace links.
export function subItems(item, section, prefix) {
  const text = item.sections?.[section];
  if (!text) return [];
  const rx = new RegExp(`(?:^|\\n)\\s*(?:[-*]\\s*)?(?:\\*\\*)?(${prefix}\\d+)(?:\\*\\*)?[:.)\\s-]+(.*)`, 'g');
  const out = [];
  let m;
  while ((m = rx.exec(text))) out.push({ key: m[1], id: `${item.id}.${m[1]}`, text: m[2].trim() });
  return out;
}

export function summarize(item, maxChars = 280) {
  const first = Object.entries(item.sections || {}).find(([k, v]) => k !== '' && String(v).trim());
  const text = (first ? first[1] : item.body || '').replace(/\s+/g, ' ').trim();
  return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
}
