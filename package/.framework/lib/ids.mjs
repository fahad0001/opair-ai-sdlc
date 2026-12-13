// Readable IDs without a central server: PREFIX-AREA-XXXX.
// XXXX is random Crockford base-32: 4 characters (20 bits) by default, set by
// `ids.length` in fw.config.json. On one machine uniqueness is guaranteed: the
// store reserves the ID with an exclusive lock and checks the file does not
// exist. Across machines a clash is an add/add of the same file in git; the
// memory merge driver keeps one item and writes the other under a fresh ID
// (see merge.mjs). Federated projects add a node key: NODE:REQ-AREA-XXXX.
import crypto from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ID_RE = /^(?:([A-Za-z0-9_-]+):)?([A-Z][A-Z0-9]{0,11})-(?:([A-Z][A-Z0-9]{0,15})-)?([0-9A-HJKMNP-TV-Z]{4,8})(?:\.([A-Za-z]+\d+))?$/;

export function newId(prefix, area, length = 5) {
  let s = '';
  for (let i = 0; i < length; i++) s += ALPHABET[crypto.randomInt(0, 32)];
  return area ? `${prefix}-${area}-${s}` : `${prefix}-${s}`;
}

export function parseId(id) {
  const m = String(id).match(ID_RE);
  if (!m) return null;
  return { node: m[1] || null, prefix: m[2], area: m[3] || null, code: m[4], sub: m[5] || null, base: id.replace(/\.[A-Za-z]+\d+$/, '').replace(/^[A-Za-z0-9_-]+:/, '') };
}

export function isId(s) {
  return ID_RE.test(String(s));
}

// Find IDs mentioned in free text (prompts, commit messages, code comments).
export function findIds(text, prefixes) {
  const alt = prefixes && prefixes.length ? prefixes.join('|') : '[A-Z][A-Z0-9]{0,11}';
  const rx = new RegExp(`\\b(?:[A-Za-z0-9_-]+:)?(?:${alt})-(?:[A-Z][A-Z0-9]{0,15}-)?[0-9A-HJKMNP-TV-Z]{4,8}(?:\\.[A-Za-z]+\\d+)?\\b`, 'g');
  return [...new Set(String(text).match(rx) || [])];
}

export function normalizeArea(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || null;
}
