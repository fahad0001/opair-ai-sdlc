// Jenkins: the build of a job that built a commit (git plugin's lastBuiltRevision).
// config: { baseUrl, userEnv, tokenEnv: JENKINS_TOKEN }  ·  per repo: evidence.jenkinsJob
import { http, requireConfig } from './sdk.mjs';

export default {
  name: 'jenkins',
  title: 'Jenkins',
  describe: () => ({ capabilities: ['evidence'], config: { baseUrl: 'Jenkins URL', userEnv: 'env var with the user name', tokenEnv: 'env var with an API token' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'userEnv', 'tokenEnv']),
  async commitEvidence(ctx, { repo, commit }) {
    const job = repo?.evidence?.jenkinsJob;
    if (!job) return [];
    const path = job.split('/').map((j) => `job/${encodeURIComponent(j)}`).join('/');
    const r = await http(ctx, 'GET', `${ctx.config.baseUrl.replace(/\/$/, '')}/${path}/api/json?tree=builds[number,result,building,url,actions[lastBuiltRevision[SHA1]]]{0,25}`, { auth: { basic: `${ctx.secret('userEnv')}:${ctx.secret('tokenEnv')}` } });
    const b = (r.builds || []).find((x) => (x.actions || []).some((a) => a?.lastBuiltRevision?.SHA1?.startsWith(commit)));
    if (!b) return [{ kind: 'build', system: 'jenkins', result: 'none' }];
    if (b.building) return [{ kind: 'build', system: 'jenkins', result: 'running', url: b.url }];
    return [{ kind: 'build', system: 'jenkins', result: b.result === 'SUCCESS' ? 'pass' : 'fail', url: b.url, key: `#${b.number}` }];
  },
};
