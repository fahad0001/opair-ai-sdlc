// Bitbucket Server / Data Center: is every build of a commit finished?
// Uses the supported build-status statistics call (the per-commit build list is deprecated).
// config: { baseUrl, tokenEnv: BITBUCKET_TOKEN }
import { http, requireConfig } from './sdk.mjs';

export default {
  name: 'bitbucket-server',
  title: 'Bitbucket Data Center',
  describe: () => ({ capabilities: ['status'], config: { baseUrl: 'Bitbucket URL', tokenEnv: 'env var with a read-only HTTP access token (e.g. BITBUCKET_TOKEN)' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']),
  async commitStatus(ctx, { commit }) {
    const r = await http(ctx, 'GET', `${ctx.config.baseUrl.replace(/\/$/, '')}/rest/build-status/latest/commits/stats/${commit}`, { auth: { bearer: ctx.secret('tokenEnv') } });
    return { successful: r.successful || 0, failed: r.failed || 0, inProgress: r.inProgress || 0, done: !(r.inProgress > 0) && (r.successful || 0) + (r.failed || 0) > 0 };
  },
};
