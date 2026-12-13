#!/usr/bin/env node
// fw launcher. Finds the hub from the current folder (directly, or through a
// code repo's .fw/repo.json) and runs that hub's own engine, so every repo uses
// the framework version its hub pinned. Outside a hub it runs the engine it was
// installed with (for fw init, fw install, fw help); agent hooks outside a hub
// do nothing.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
let dir = process.cwd();
let hub = process.env.FW_ROOT || null;
while (!hub) {
  if (fs.existsSync(path.join(dir, 'project', 'fw.config.json')) && fs.existsSync(path.join(dir, '.framework', 'fw.mjs'))) {
    hub = dir;
    break;
  }
  const link = path.join(dir, '.fw', 'repo.json');
  if (fs.existsSync(link)) {
    try {
      hub = path.resolve(dir, JSON.parse(fs.readFileSync(link, 'utf8')).specRepo || '..');
    } catch {}
    break;
  }
  const up = path.dirname(dir);
  if (up === dir) break;
  dir = up;
}
// A project of a central spec repo has no engine of its own: the one at the
// repository root (an ancestor folder) runs it.
const engineFrom = (start) => {
  for (let d = start; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.framework', 'fw.mjs'))) return path.join(d, '.framework', 'fw.mjs');
    if (path.dirname(d) === d) return null;
  }
};
let engine = hub && engineFrom(hub);
if (!engine || !fs.existsSync(engine)) {
  if (args[0] === 'hook' || args[0] === 'githook') process.exit(0);
  engine = path.resolve(__dirname, '..', 'fw.mjs');
  if (!fs.existsSync(engine)) {
    process.stderr.write(`fw: no hub found from ${process.cwd()} (looked for project/fw.config.json or .fw/repo.json)\n`);
    process.exit(2);
  }
}
const r = spawnSync(process.execPath, [engine, ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);
