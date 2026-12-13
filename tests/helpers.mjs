import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openProject } from '../package/.framework/lib/project.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FRAMEWORK = path.resolve(HERE, '../package/.framework');
export const CLI = path.join(FRAMEWORK, 'fw.mjs');
// The real path: on macOS the temporary folder is reached through a symlink
// (/var is /private/var), and child processes report the resolved form.
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-test-')));
process.env.FW_PREFS_HOME = path.join(base, 'user-prefs');
process.env.FW_KEY_HOME = path.join(base, 'keys');
process.env.FW_ORG_POLICY = path.join(base, 'no-org-policy.yaml');
delete process.env.FW_ROOT;
delete process.env.FW_SESSION;

let n = 0;
// A hub without the managed files (tests use the engine in place).
export function tmpProject(over = {}, { git = false } = {}) {
  const dir = path.join(base, `p${++n}`);
  fs.mkdirSync(path.join(dir, 'project'), { recursive: true });
  if (git) {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(FRAMEWORK, 'templates', 'hub', 'fw.config.json'), 'utf8'));
  cfg.project = { key: 'TST', name: 'Test', defaultArea: 'CORE' };
  const merged = { ...cfg, ...over, way: { ...cfg.way, ...(over.way || {}) } };
  fs.writeFileSync(path.join(dir, 'project', 'fw.config.json'), JSON.stringify(merged, null, 2));
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  return dir;
}
export function open(dir, opts = {}) {
  return openProject({ cwd: dir, harness: 'test', ...opts });
}
export function cli(dir, args, input, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', input, env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
}
export const REQ = {
  Statement: 'When the cart has no items, the cart page shall show an empty state.',
  'Acceptance criteria': 'AC1: Given an empty cart, when the page opens, then an empty state is shown.\nAC2: Given one item, when the page opens, then one line with its price is shown.',
  'Unhappy flows': 'UF1: the API is slow; a spinner shows',
  'Error cases': 'ERR1: API timeout shows a retry button',
  'Edge cases': 'None: an empty cart is covered by AC1',
};
export { base };
