---
name: shared-connect-tool
description: "Use when connecting an outside tool (CI, quality gate, tracker, ALM or document system): configures a built-in connector or writes a custom one, puts its token in .env, and checks it with a dry run."
license: MIT
---

# Connect a tool

Built-in connectors: `bamboo`, `jenkins`, `github`, `gitlab`, `azure-devops` and `bitbucket-server` (build and commit evidence), `sonarqube` (quality gate), `jira`, `polarion`, `github`, `gitlab`, `azure-devops` (publishing items), and `confluence` and `markdown` (publishing generated documents). Run `fw connector` to list the built-in and configured ones and `fw connector <name> describe` for the settings each needs.

## 1. Configure a built-in connector

In `project/fw.config.json` (server addresses and keys are shared settings, committed):
```json
"connectors": { "sonarqube": { "baseUrl": "https://sonar.example.com", "tokenEnv": "SONAR_TOKEN" } },
"evidence":   { "sources": [ { "connector": "bamboo" }, { "connector": "sonarqube" } ] }
```
Each person puts their own read-only token in the hub's `.env` (gitignored, never read by agents): `SONAR_TOKEN=...`. Per code repo values (a Bamboo plan, a Sonar project key, a Jenkins job) go in that repo's `.fw/repo.json` under `evidence`.

Check it: `fw connector sonarqube check`, then push a commit and run `fw evidence pull --repo <component>`; the digest should name the commit you pushed.

## 2. Publishing: a deliverable plus a mapping

A deliverable says which items go where; a mapping says how fields are built (see the publishing docs for the expression language):
```json
"deliverables": { "stories": { "connector": "jira", "mapping": "jira/story", "types": ["requirement"], "per": "slice", "states": ["specified", "designed"] } }
```
Override or add mappings in `project/mappings/<connector>/<name>.yaml`. Then `fw preview <ID>` shows the payload, `fw publish stories` is a dry run that sends nothing, and `fw publish stories --apply` creates or updates drafts. Remote IDs are kept in `memory/aliases/<connector>.json`; `fw pull stories` brings review states back.

## 3. A custom connector

Create `project/connectors/<name>.mjs`. Implement only the methods you need:
```js
import { http, requireConfig } from '../../.framework/lib/connectors/sdk.mjs';

export default {
  name: 'acme-tracker',
  title: 'Acme Tracker',
  describe: () => ({ capabilities: ['publish', 'pull'], config: { baseUrl: 'server URL', tokenEnv: 'env var holding the token' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']),

  // payloads come from the mapping; ctx.map holds remote IDs from earlier runs.
  async publishItems(ctx, { payloads = [], dryRun }) {
    const actions = [];
    for (const p of payloads) {
      const remote = ctx.map[p.key];
      const a = { key: p.key, item: p.item, op: remote ? 'update' : 'create', remote };
      if (!dryRun) {
        const r = await http(ctx, remote ? 'PUT' : 'POST', `${ctx.config.baseUrl}/api/issues${remote ? '/' + remote : ''}`, { body: p.fields, auth: { bearer: ctx.secret('tokenEnv') } });
        a.remote = remote || r.id;
        ctx.map[p.key] = a.remote;
      }
      actions.push(a);
    }
    return { actions };
  },

  async pullStates(ctx, { refs = [] }) {
    const states = [];
    for (const r of refs) states.push({ ...r, state: (await http(ctx, 'GET', `${ctx.config.baseUrl}/api/issues/${r.remote}`, { auth: { bearer: ctx.secret('tokenEnv') } })).status });
    return { states };
  },

  // For CI or quality tools instead: async commitEvidence(ctx, { repo, commit, branch }) -> [{ kind, system, result, key, url, tests, failedTests, logExcerpt }]
};
```
Rules:
- Every write honours `dryRun`; fw passes `dryRun: true` unless the person used `--apply`, and policy `connectors.dryRunOnly` forces it.
- Read secrets only through `ctx.secret('<key>Env')`; never print or log a token.
- Match evidence on the pushed commit, never "the latest build".
- Throw clear errors; fw shows them to the agent.

Test it with a fake `fetch`: `runConnector(project, name, method, { ..., fetchImpl })` from the SDK, as `tests/connectors.test.mjs` does. A complete small example is `examples/connectors/local-results.mjs`.
