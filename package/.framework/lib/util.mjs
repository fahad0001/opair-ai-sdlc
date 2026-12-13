// Shared helpers: filesystem, hashing, time, globbing, redaction.
// No runtime dependencies beyond Node.js >= 22.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const isWindows = process.platform === 'win32';

export class FwError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FwError';
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return { error: this.code, message: this.message, ...this.details };
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function nowIso() {
  return new Date().toISOString();
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function shortHash(text) {
  return sha256(text).slice(0, 12);
}

export function randomToken(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

// On Windows a file another process is replacing or deleting is briefly
// unopenable (EPERM while the delete is pending, EBUSY, EACCES). Such errors
// are retried for a short while; on other systems they are real and thrown.
const WIN_TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
export function isWinTransient(e) {
  return process.platform === 'win32' && WIN_TRANSIENT.has(e?.code);
}
export function retryWin(fn, attempts = 8) {
  let delay = 2;
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= attempts || !isWinTransient(e)) throw e;
      const until = Date.now() + delay;
      while (Date.now() < until) { /* short synchronous backoff */ }
      delay *= 2;
    }
  }
}

export function readText(p, fallback = undefined) {
  try {
    return retryWin(() => fs.readFileSync(p, 'utf8'));
  } catch (e) {
    if (fallback !== undefined && e.code === 'ENOENT') return fallback;
    throw e;
  }
}

export function readJson(p, fallback = undefined) {
  const t = readText(p, fallback === undefined ? undefined : null);
  if (t === null) return fallback;
  return JSON.parse(t);
}

// Write a file so that readers never see a partial file: write a temp file in
// the same directory, flush it to disk, then rename over the target.
// Rename is atomic on POSIX and replaces the target on Windows (MoveFileEx);
// on Windows a target held open by another process (indexer, antivirus) can
// fail with EPERM/EBUSY, so the rename is retried with backoff.
export function atomicWrite(target, content) {
  ensureDir(path.dirname(target));
  const tmp = `${target}.${process.pid}.${randomToken(4)}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  renameWithRetry(tmp, target);
}

export function renameWithRetry(from, to, attempts = 8) {
  ensureDir(path.dirname(to));
  let delay = 10;
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (i >= attempts || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      const until = Date.now() + delay;
      while (Date.now() < until) { /* short synchronous backoff */ }
      delay *= 2;
    }
  }
}

export function writeJsonAtomic(p, value) {
  atomicWrite(p, JSON.stringify(value, null, 2) + '\n');
}

export function appendLine(p, line) {
  ensureDir(path.dirname(p));
  // One write call per line, opened in append mode. Each session writes its
  // own ledger file, so concurrent writers never share a file.
  fs.appendFileSync(p, line.endsWith('\n') ? line : line + '\n');
}

export function listFiles(dir, { recursive = true, filter = () => true, hidden = false } = {}) {
  const out = [];
  if (!exists(dir)) return out;
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (!hidden && ent.name.startsWith('.') && ent.name !== '.fw') continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        if (recursive) walk(full);
      } else if (filter(full)) out.push(full);
    }
  };
  walk(dir);
  return out;
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function rel(root, p) {
  return toPosix(path.relative(root, p));
}

// Minimal glob to RegExp: supports **, *, ?, {a,b}. Matching is on POSIX paths.
const globCache = new Map();
export function globToRegExp(glob) {
  if (globCache.has(glob)) return globCache.get(glob);
  let re = '';
  let i = 0;
  let inGroup = false;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // '**/' matches zero or more directories
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 3;
          continue;
        }
        re += '.*';
        i += 2;
        continue;
      }
      re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      re += '(?:';
      inGroup = true;
    } else if (c === '}' && inGroup) {
      re += ')';
      inGroup = false;
    } else if (c === ',' && inGroup) re += '|';
    else if ('\\^$+.()|[]'.includes(c)) re += '\\' + c;
    else re += c;
    i++;
  }
  const rx = new RegExp('^' + re + '$', isWindows ? 'i' : '');
  globCache.set(glob, rx);
  return rx;
}

export function matchGlob(p, glob) {
  return globToRegExp(glob).test(toPosix(p));
}

export function matchAny(p, globs = []) {
  return globs.find((g) => matchGlob(p, g));
}

// Command patterns: '/regex/flags' or a glob over the whole command string.
export function matchCommand(command, patterns = []) {
  for (const p of patterns) {
    if (p.startsWith('/') && p.lastIndexOf('/') > 0) {
      const last = p.lastIndexOf('/');
      const rx = new RegExp(p.slice(1, last), p.slice(last + 1));
      if (rx.test(command)) return p;
    } else {
      const rx = new RegExp('^' + p.replace(/[\\^$+.()|[\]{}]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 's');
      if (rx.test(command.trim())) return p;
    }
  }
  return null;
}

export function deepMerge(base, over) {
  if (Array.isArray(base) && Array.isArray(over)) return over.slice();
  if (isObj(base) && isObj(over)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(over)) out[k] = k in base ? deepMerge(base[k], v) : clone(v);
    return out;
  }
  return over === undefined ? clone(base) : clone(over);
}

export function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function clone(v) {
  return v === undefined ? undefined : structuredClone(v);
}

export function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function setPath(obj, dotted, value) {
  const keys = dotted.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys.at(-1)] = value;
}

export function uniq(arr) {
  return [...new Set(arr)];
}

export function estimateTokens(text) {
  return Math.ceil((text || '').length / 4);
}

export function userName() {
  try {
    return os.userInfo().username;
  } catch {
    return process.env.USER || process.env.USERNAME || 'user';
  }
}

export function hostName() {
  return os.hostname();
}

export function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

export function today() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

const DEFAULT_REDACT = [
  '(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}',
  'xox[abpr]-[A-Za-z0-9-]{10,}',
  'AKIA[0-9A-Z]{16}',
  'sk-[A-Za-z0-9]{20,}',
  '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----',
  '(?i:(?:password|passwd|secret|token|api[_-]?key)\\s*[:=]\\s*)["\']?[^\\s"\']{6,}',
];

export function redact(text, extra = []) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const p of [...DEFAULT_REDACT, ...extra]) {
    try {
      const src = p.replace('(?i:', '(?:');
      const flags = p.includes('(?i:') ? 'gi' : 'g';
      out = out.replace(new RegExp(src, flags), '[REDACTED]');
    } catch {
      /* ignore invalid pattern */
    }
  }
  return out;
}

export function redactDeep(value, extra = []) {
  if (typeof value === 'string') return redact(value, extra);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, extra));
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, extra)]));
  return value;
}

export async function readStdin(timeoutMs = 2000) {
  if (process.stdin.isTTY) return '';
  return new Promise((resolve) => {
    let data = '';
    const t = setTimeout(() => resolve(data), timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(t);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

export async function readDir(p) {
  try {
    return await fsp.readdir(p, { withFileTypes: true });
  } catch {
    return [];
  }
}
