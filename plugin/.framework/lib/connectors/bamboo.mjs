// Bamboo (Data Center): build results for a pushed commit, matched on the
// commit (vcsRevisionKey), never the latest build; failed tests with their
// errors; the log lines around the first error.
// config: { baseUrl, tokenEnv: BAMBOO_TOKEN }  ·  per repo (.fw/repo.json evidence.bambooPlan or repos[].evidence.bambooPlan)
import { http, requireConfig } from './sdk.mjs';

const base = (c) => c.baseUrl.replace(/\/$/, '');
const auth = (ctx) => ({ bearer: ctx.secret('tokenEnv') });

export default {
  name: 'bamboo',
  title: 'Bamboo',
  describe: () => ({ capabilities: ['evidence'], config: { baseUrl: 'Bamboo URL', tokenEnv: 'env var with a read-only personal access token (e.g. BAMBOO_TOKEN)', staticJobs: 'job-name patterns whose result is the static check (lint, typecheck, format)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']),
  async commitEvidence(ctx, { repo, commit, branch }) {
    const plan = repo?.evidence?.bambooPlan || repo?.evidence?.plan;
    if (!plan) return [];
    const c = ctx.config;
    // Branch plans have their own key; find the branch plan, else use the plan.
    let planKey = plan;
    if (branch) {
      try {
        const b = await http(ctx, 'GET', `${base(c)}/rest/api/latest/plan/${plan}/branch/${encodeURIComponent(branch.replace(/\//g, '-'))}.json`, { auth: auth(ctx) });
        if (b?.key) planKey = b.key;
      } catch {
        /* no branch plan: the master plan */
      }
    }
    const list = await http(ctx, 'GET', `${base(c)}/rest/api/latest/result/${planKey}.json?max-results=25&expand=results.result`, { auth: auth(ctx) });
    const r = (list.results?.result || []).find((x) => x.vcsRevisionKey === commit || String(x.vcsRevisionKey || '').startsWith(commit));
    if (!r) return [{ kind: 'build', system: 'bamboo', result: 'none', summary: `no ${planKey} build for ${commit.slice(0, 7)} yet` }];
    if (r.lifeCycleState !== 'Finished') return [{ kind: 'build', system: 'bamboo', result: 'running', key: r.buildResultKey, url: `${base(c)}/browse/${r.buildResultKey}` }];
    const full = await http(ctx, 'GET', `${base(c)}/rest/api/latest/result/${r.buildResultKey}.json?expand=stages.stage.results.result`, { auth: auth(ctx) });
    const jobs = (full.stages?.stage || []).flatMap((s) => s.results?.result || []);
    const failedTests = [];
    let logExcerpt = '';
    for (const j of jobs.filter((x) => x.buildState !== 'Successful')) {
      try {
        const t = await http(ctx, 'GET', `${base(c)}/rest/api/latest/result/${j.buildResultKey}.json?expand=testResults.failedTests.testResult.errors`, { auth: auth(ctx) });
        for (const tr of t.testResults?.failedTests?.testResult || []) failedTests.push({ name: `${tr.className || ''} › ${tr.methodName || tr.testCaseName || ''}`.trim(), error: (tr.errors?.error?.[0]?.message || '').split('\n')[0].slice(0, 300) });
      } catch {
        /* tests unavailable */
      }
      if (!logExcerpt) {
        try {
          const l = await http(ctx, 'GET', `${base(c)}/rest/api/latest/result/${j.buildResultKey}.json?expand=logEntries&max-results=400`, { auth: auth(ctx) });
          const lines = (l.logEntries?.logEntry || []).map((e) => e.unstyledLog || e.log || '');
          const i = lines.findIndex((x) => /\b(error|exception|failed)\b/i.test(x));
          if (i >= 0) logExcerpt = lines.slice(Math.max(0, i - 3), i + 8).join('\n').slice(0, 1200);
        } catch {
          /* older or restricted servers */
        }
      }
    }
    const staticRx = (c.staticJobs || ['lint', 'typecheck', 'type-check', 'prettier', 'format', 'eslint', 'tsc']).map((p) => new RegExp(p, 'i'));
    const staticJobs = jobs.filter((j) => staticRx.some((rx) => rx.test(j.jobName || j.plan?.shortName || '')));
    const out = [
      {
        kind: 'build',
        system: 'bamboo',
        result: full.buildState === 'Successful' ? 'pass' : 'fail',
        key: full.buildResultKey,
        url: `${base(c)}/browse/${full.buildResultKey}`,
        tests: { passed: full.successfulTestCount, failed: full.failedTestCount },
        failedTests,
        logExcerpt,
      },
    ];
    if (staticJobs.length) out.push({ kind: 'static', system: 'bamboo', result: staticJobs.every((j) => j.buildState === 'Successful') ? 'pass' : 'fail', summary: staticJobs.map((j) => `${j.jobName || j.buildResultKey}: ${j.buildState}`).join(', ') });
    return out;
  },
};
