// Thin git helpers. Every call degrades gracefully when git or a repo is absent.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseItem } from './item.mjs';

export class Git {
  constructor(cwd) {
    this.cwd = cwd;
    this._ok = undefined;
  }

  run(args, { input, maxBuffer = 32 * 1024 * 1024 } = {}) {
    const r = spawnSync('git', args, { cwd: this.cwd, encoding: 'utf8', input, maxBuffer, windowsHide: true });
    if (r.error || r.status !== 0) return null;
    return r.stdout;
  }

  ok() {
    if (this._ok === undefined) this._ok = this.run(['rev-parse', '--is-inside-work-tree'])?.trim() === 'true';
    return this._ok;
  }

  head() {
    return this.ok() ? this.run(['rev-parse', 'HEAD'])?.trim() || null : null;
  }

  branch() {
    return this.ok() ? this.run(['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() || null : null;
  }

  top() {
    return this.ok() ? this.run(['rev-parse', '--show-toplevel'])?.trim() || null : null;
  }

  user() {
    return this.run(['config', 'user.name'])?.trim() || null;
  }

  changedFiles(base) {
    if (!this.ok()) return [];
    const committed = base ? (this.run(['diff', '--name-only', `${base}...HEAD`]) || '') : '';
    const working = this.run(['status', '--porcelain', '-uall']) || '';
    const files = new Set(committed.split('\n').filter(Boolean));
    for (const l of working.split('\n')) if (l.trim()) files.add(l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop());
    return [...files];
  }

  diff(base, paths = [], { maxChars = 60000 } = {}) {
    if (!this.ok()) return '';
    const args = ['diff', '--no-color', base || 'HEAD'];
    if (paths.length) args.push('--', ...paths);
    const d = this.run(args) || '';
    return d.length > maxChars ? d.slice(0, maxChars) + `\n… diff truncated at ${maxChars} characters` : d;
  }

  show(rev, file) {
    if (!this.ok()) return null;
    const rel = path.relative(this.top() || this.cwd, file).split(path.sep).join('/');
    return this.run(['show', `${rev}:${rel}`]);
  }

  // Find the committed revision of a memory item at a given version (merge base fallback).
  itemAtVersion(file, version) {
    if (!this.ok()) return null;
    const rel = path.relative(this.top() || this.cwd, file).split(path.sep).join('/');
    const revs = (this.run(['log', '--format=%H', '-n', '50', '--', rel]) || '').split('\n').filter(Boolean);
    for (const r of revs) {
      const t = this.run(['show', `${r}:${rel}`]);
      if (!t) continue;
      try {
        const it = parseItem(t, rel);
        if (it.version === version) return it;
        if (it.version < version) break;
      } catch {
        /* skip */
      }
    }
    return null;
  }

  configMergeDriver(command = 'fw') {
    if (!this.ok()) return false;
    this.run(['config', 'merge.fw.name', 'fw memory merge (fields and sections)']);
    this.run(['config', 'merge.fw.driver', `${command} merge-driver %O %A %B %P`]);
    return true;
  }
}
