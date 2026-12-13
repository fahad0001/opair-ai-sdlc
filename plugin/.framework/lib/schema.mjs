// Validate items against the type definitions of the active document profile.
// Schema errors block a write; warnings are reported. Completeness (required
// sections, links, evidence) is a gate concern, so drafts can be saved early.
import { isId, parseId } from './ids.mjs';

const PLACEHOLDER = /^(?:\s*(?:<!--[\s\S]*?-->|TBD|TODO|\.\.\.|-)\s*)*$/i;

export function isPlaceholder(text) {
  return text == null || PLACEHOLDER.test(String(text));
}

export function validateItem(item, way, { known } = {}) {
  const errors = [];
  const warnings = [];
  const def = way.types[item.type];
  if (!def) {
    errors.push(`unknown type "${item.type}". Types in this way of working: ${Object.keys(way.types).join(', ')}`);
    return { errors, warnings };
  }
  if (!item.id || !isId(item.id)) errors.push(`invalid id "${item.id}"`);
  else if (parseId(item.id).prefix !== def.prefix && !(def.aliasPrefixes || []).includes(parseId(item.id).prefix)) warnings.push(`id prefix ${parseId(item.id).prefix} does not match type ${item.type} (${def.prefix})`);
  if (!item.title || !String(item.title).trim()) errors.push('title is required');
  const lc = way.lifecycles[def.lifecycle] || way.lifecycles.default;
  if (lc && item.state && !lc.states.includes(item.state)) errors.push(`state "${item.state}" is not in lifecycle ${def.lifecycle}: ${lc.states.join(', ')}`);
  for (const [name, spec] of Object.entries(def.fields || {})) {
    const v = item.fields[name];
    if (v === undefined || v === null || v === '') {
      if (spec.required === true) warnings.push(`field "${name}" is empty`);
      continue;
    }
    if (spec.enum && !spec.enum.includes(v)) errors.push(`field "${name}" must be one of ${spec.enum.join(', ')} (got "${v}")`);
    if (spec.type === 'number' && typeof v !== 'number') errors.push(`field "${name}" must be a number`);
    if (spec.type === 'list' && !Array.isArray(v)) errors.push(`field "${name}" must be a list`);
    if (spec.pattern && !new RegExp(spec.pattern).test(String(v))) errors.push(`field "${name}" does not match ${spec.pattern}`);
  }
  const relDefs = def.links || {};
  for (const [rel, ids] of Object.entries(item.links || {})) {
    const rd = relDefs[rel] || way.documents.relations?.[rel];
    // An unknown relation is an error (a typo would silently break traceability);
    // a known relation that the type does not list is only a warning.
    if (!rd) errors.push(`unknown link "${rel}". Relations in this way of working: ${Object.keys(way.documents.relations || {}).join(', ')}${Object.keys(relDefs).length ? `; usual for ${item.type}: ${Object.keys(relDefs).join(', ')}` : ''}`);
    else if (!relDefs[rel] && Object.keys(relDefs).length) warnings.push(`link "${rel}" is not usual for ${item.type}; usual: ${Object.keys(relDefs).join(', ')}`);
    for (const target of ids) {
      if (!isId(target) && !/^(?:https?:|file:|[\w./-]+\.\w+(?:#.*)?$)/.test(target)) errors.push(`link ${rel} → "${target}" is not an item ID, URL or file path`);
      if (rd?.to && isId(target) && known) {
        const t = known(target);
        if (t && !rd.to.includes(t.type)) warnings.push(`link ${rel} → ${target} targets a ${t.type}; expected ${rd.to.join(' or ')}`);
        if (!t && !parseId(target)?.node) warnings.push(`link ${rel} → ${target}: no such item`);
      }
    }
  }
  return { errors, warnings };
}

export function sectionDefs(way, type) {
  return (way.types[type]?.sections || []).map((s) => (typeof s === 'string' ? { name: s } : s));
}
