// SonarQube Server / SonarCloud: the quality gate for the analysis of a pushed
// commit (matched on revision), failing conditions, new issues and coverage.
// config: { baseUrl, tokenEnv: SONAR_TOKEN }  ·  per repo: evidence.sonarProject
import { http, requireConfig } from './sdk.mjs';

const base = (c) => c.baseUrl.replace(/\/$/, '');
const auth = (ctx) => ({ bearer: ctx.secret('tokenEnv') });

export default {
  name: 'sonarqube',
  title: 'SonarQube',
  describe: () => ({ capabilities: ['evidence'], config: { baseUrl: 'SonarQube or SonarCloud URL', tokenEnv: 'env var with a user token with Browse permission (e.g. SONAR_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']),
  async commitEvidence(ctx, { repo, commit, branch, pullRequest }) {
    const project = repo?.evidence?.sonarProject;
    if (!project) return [];
    const c = ctx.config;
    let analysisId;
    if (!pullRequest) {
      const q = new URLSearchParams({ project, ps: '30', ...(branch ? { branch } : {}) });
      const a = await http(ctx, 'GET', `${base(c)}/api/project_analyses/search?${q}`, { auth: auth(ctx) });
      const hit = (a.analyses || []).find((x) => x.revision === commit || String(x.revision || '').startsWith(commit));
      if (!hit) return [{ kind: 'quality', system: 'sonarqube', result: 'none', summary: `no analysis of ${commit.slice(0, 7)} yet` }];
      analysisId = hit.key;
    }
    const gq = analysisId ? `analysisId=${encodeURIComponent(analysisId)}` : `projectKey=${encodeURIComponent(project)}&pullRequest=${encodeURIComponent(pullRequest)}`;
    const g = await http(ctx, 'GET', `${base(c)}/api/qualitygates/project_status?${gq}`, { auth: auth(ctx) });
    const st = g.projectStatus?.status;
    const conditions = (g.projectStatus?.conditions || []).filter((x) => x.status === 'ERROR').map((x) => ({ metric: x.metricKey, actual: x.actualValue, threshold: x.errorThreshold }));
    const scope = new URLSearchParams({ component: project, metricKeys: 'coverage,new_coverage', ...(branch && !pullRequest ? { branch } : {}), ...(pullRequest ? { pullRequest } : {}) });
    let coverage;
    let newCoverage;
    try {
      const m = await http(ctx, 'GET', `${base(c)}/api/measures/component?${scope}`, { auth: auth(ctx) });
      for (const x of m.component?.measures || []) {
        if (x.metric === 'coverage') coverage = Number(x.value);
        if (x.metric === 'new_coverage') newCoverage = Number(x.period?.value ?? x.periods?.[0]?.value ?? x.value);
      }
    } catch {
      /* measures optional */
    }
    let newIssues = [];
    try {
      const iq = new URLSearchParams({ componentKeys: project, inNewCodePeriod: 'true', resolved: 'false', ps: '20', ...(branch && !pullRequest ? { branch } : {}), ...(pullRequest ? { pullRequest } : {}) });
      const iss = await http(ctx, 'GET', `${base(c)}/api/issues/search?${iq}`, { auth: auth(ctx) });
      newIssues = (iss.issues || []).map((i) => ({ rule: i.rule, file: String(i.component || '').split(':').pop(), line: i.line, message: i.message }));
    } catch {
      /* issues optional */
    }
    return [{ kind: 'quality', system: 'sonarqube', result: st === 'OK' ? 'pass' : st === 'NONE' ? 'none' : 'fail', analysisId, conditions, coverage, newCoverage, newIssues, url: `${base(c)}/dashboard?id=${encodeURIComponent(project)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}` }];
  },
};
