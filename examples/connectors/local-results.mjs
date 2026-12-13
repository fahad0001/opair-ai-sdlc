// Example custom connector: evidence from result files instead of a CI server.
//
// Useful when there is no CI yet, or when CI cannot be reached from developer
// machines: a test script (or a CI job that copies its reports to a share) writes
// one JSON file per commit into the code repo, and fw reads it after a push or on
//   fw evidence pull --repo frontend
//
// Install: copy this file to project/connectors/local-results.mjs in the hub, then
// in project/fw.config.json:
//   "connectors": { "local-results": { "dir": "ci-results" } },
//   "evidence":   { "sources": [ { "connector": "local-results" } ] }
//
// The results file, <code repo>/<dir>/<commit>.json (a short or full SHA):
//   { "build": "pass", "tests": { "passed": 41, "failed": 1 },
//     "failedTests": [ { "name": "REQ-SHOP-K7Q2.AC2 updates the total", "error": "expected 6497" } ],
//     "lint": "pass", "coverage": 87.5, "log": "first lines of the failing output" }
import fs from 'node:fs';
import path from 'node:path';

export default {
  name: 'local-results',
  title: 'Local result files',
  describe: () => ({ capabilities: ['evidence'], config: { dir: 'folder inside each code repo that holds <commit>.json result files (default ci-results)' } }),
  checkConfig: () => [],
  async commitEvidence(ctx, { repo, commit }) {
    const dir = path.resolve(ctx.project.root, repo.folder || '.', ctx.config.dir || 'ci-results');
    if (!fs.existsSync(dir)) return [{ kind: 'build', system: 'local', result: 'none', summary: `no ${dir}` }];
    const file = fs.readdirSync(dir).find((f) => f.endsWith('.json') && (commit.startsWith(f.slice(0, -5)) || f.slice(0, -5).startsWith(commit)));
    if (!file) return [{ kind: 'build', system: 'local', result: 'none', summary: `no results for ${commit.slice(0, 7)} yet` }];
    const r = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const out = [{ kind: 'build', system: 'local', key: file, result: r.build === 'pass' && !(r.tests?.failed > 0) ? 'pass' : 'fail', tests: r.tests, failedTests: r.failedTests || [], logExcerpt: r.log }];
    if (r.lint) out.push({ kind: 'static', system: 'local', result: r.lint });
    if (r.coverage != null) out.push({ kind: 'quality', system: 'local', result: 'pass', newCoverage: r.coverage, conditions: [] });
    return out;
  },
};
