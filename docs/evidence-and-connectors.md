# Evidence and connectors

Gates trust evidence, not claims. Evidence comes from CI and quality tools through **connectors**, is matched to the exact commit that was pushed, and reaches the agent as a short digest.

## The flow after a push

1. An agent (or a person) runs `git push` in a code repo.
2. The post-tool hook (and, as a fallback, the pre-push git hook) starts a **watcher** for that repo and commit in the background.
3. The watcher asks each evidence source for the results **of that commit**, never "the latest build": first after `evidence.watch.pollSeconds[0]` (30 s), then every `pollSeconds[1]` (120 s), and gives up after `giveUpMinutes` (60).
4. When results arrive it writes a **digest** (at most `digestMaxBytes`, 2 KB): pass or fail per system, failing tests with their first error, a log excerpt, quality-gate conditions and new issues.
5. It works out which requirements the push concerns (IDs in the branch name, in the pushed commit messages and in the names of failing tests) and records **evidence** on each: `build`, `static`, `quality-gate` and, from test results, `tests` for that slice and commit.
6. The digest is delivered at the agent's next step (post-tool hook) or next session (session start), and `fw evidence wait <commit>` blocks until it arrives. With `"notify": ["desktop"]` a desktop notification is shown too.

```bash
fw evidence show 3f9c2ab                  # the digest of a commit (--full for everything)
fw evidence wait 3f9c2ab --max 20m        # wait for a running build
fw evidence pull --repo frontend          # ask now for the current commit of a repo
fw evidence list                          # recent digests
fw evidence add REQ-CART-K7Q2 --type mutation --result pass --slice frontend --commit 3f9c2ab --metric score=78 --summary "Stryker on changed files"
```

`fw evidence add` records evidence by hand or from a local tool (red-green runs, mutation reports, smoke tests, render checks, sign-off). `--source local` (the default) marks a first signal; evidence from a server for the same commit replaces local results.

### Evidence types the canonical gates use

| Type | Gate | Typical source |
| --- | --- | --- |
| `build` | G3, per slice | CI connector |
| `static` | G3, per slice | CI jobs for lint, type check, format (Bamboo `staticJobs`, GitHub check runs named lint/eslint/…) |
| `red-green` | G3 | the developer's local run: new tests fail on the base commit, pass on the head |
| `architecture-rules` | G3 (warn) | a rule checker in CI |
| `tests` | G4, per slice | CI test results, filtered to tests tagged with the item's IDs |
| `quality-gate` | G4, per slice | SonarQube (status and coverage on new code) |
| `mutation` | G4 | a mutation tool on changed code (`--metric score=<n>`) |
| `e2e-smoke` | G4 | a smoke run on the running app |
| `signoff-pack` | G5, feature-signoff | `fw signoff` |
| `render`, `accessibility`, `design-tokens`, `api-contract` | prototype-ready (warn), UI work | `fw design render`, accessibility and contract checks |

## Connectors

A connector is a small module with a fixed contract (`lib/connectors/sdk.mjs`): `describe`, `checkConfig`, and the methods it supports. Settings go in `project/fw.config.json` → `connectors.<name>`; tokens are read from `.env` through `ctx.secret('<key>Env')` and never logged.

| Connector | Supports | Settings | Per code repo (`.fw/repo.json` → `evidence`) |
| --- | --- | --- | --- |
| `bamboo` | commit evidence: build, failed tests, log excerpt, static jobs | `baseUrl`, `tokenEnv`, `staticJobs` | `bambooPlan` (branch plans are found by branch name) |
| `jenkins` | commit evidence from a job's builds (`lastBuiltRevision`) | `baseUrl`, `userEnv`, `tokenEnv` | `jenkinsJob` (folders as `a/b`) |
| `github` | commit evidence from check runs; commit status; issues | `repo`, `apiUrl` (Enterprise), `tokenEnv` | `githubRepo` |
| `gitlab` | commit evidence from pipelines; commit status; issues | `baseUrl`, `projectId`, `tokenEnv` | `gitlabProject` |
| `azure-devops` | commit evidence from builds; work items | `org`, `project`, `tokenEnv` | — |
| `bitbucket-server` | commit build status (successful, failed, in progress) | `baseUrl`, `tokenEnv` | — (project and repo from the git remote) |
| `sonarqube` | quality gate of the analysis of the commit: status, failing conditions, coverage, coverage on new code, new issues | `baseUrl`, `tokenEnv` | `sonarProject` |
| `jira` | publish stories with subtasks, pull states | `baseUrl`, `projectKey`, `tokenEnv`, `emailEnv` (Cloud), `api` | — |
| `polarion` | publish work items (created in a draft state, never moved through the workflow), pull states | `baseUrl`, `projectId`, `tokenEnv` | — |
| `confluence` | publish generated documents as pages | `baseUrl`, `space`, `parentId`, `tokenEnv`, `emailEnv` | — |
| `markdown` | write generated documents to a folder | `out`, `format`, `deliverables` | — |

```json
"connectors": {
  "bamboo":           { "baseUrl": "https://ci.example.com", "tokenEnv": "BAMBOO_TOKEN", "staticJobs": ["Lint", "Typecheck"] },
  "sonarqube":        { "baseUrl": "https://sonar.example.com", "tokenEnv": "SONAR_TOKEN" },
  "bitbucket-server": { "baseUrl": "https://git.example.com", "tokenEnv": "BITBUCKET_TOKEN" }
},
"evidence": {
  "sources": [ { "connector": "bamboo" }, { "connector": "sonarqube" } ],
  "status": "bitbucket-server",
  "watch": { "pollSeconds": [30, 120], "giveUpMinutes": 60, "digestMaxBytes": 2048 },
  "notify": ["dashboard"]
}
```

- `evidence.sources` are asked for commit evidence; `evidence.status` (a git host) tells the watcher when builds for the commit are done.
- Tokens should be **read-only** for CI, quality and git hosts. Each person uses their own.
- `fw connector` lists built-in and configured connectors; `fw connector <name> describe` shows a connector's settings; `fw connector <name> check` validates them (settings and tokens); `fw doctor` reports missing settings and tokens for all of them.
- Document connectors publish generated documents: `fw connector confluence publish --names SRS,SDD` previews, and `--apply` creates or updates the pages; `markdown` writes files to its `out` folder.
- Policy decides which connectors may run and whether they may write (`connectors.allow`, `deny`, `dryRunOnly`, `allowWrite`).

### Your own connector

Put a module in `project/connectors/<name>.mjs` and configure it like a built-in one. The `shared-connect-tool` skill walks an agent through it, `examples/connectors/local-results.mjs` is a complete small example (evidence from result files written by a local script), and `tests/connectors.test.mjs` shows how to test a connector against a fake `fetch`.

```js
export default {
  name: 'my-ci',
  describe: () => ({ capabilities: ['evidence'], config: { baseUrl: 'server URL', tokenEnv: 'env var with the token' } }),
  checkConfig: (c, env) => requireConfig(c, env, ['baseUrl', 'tokenEnv']),
  async commitEvidence(ctx, { repo, commit, branch }) {
    // return [{ kind: 'build'|'static'|'quality'|'tests', system, result: 'pass'|'fail'|'running'|'none', key, url,
    //           tests: { passed, failed }, failedTests: [{ name, error }], logExcerpt, newCoverage, conditions }]
  },
};
```

Rules every connector follows: match on the pushed commit; honour `dryRun` for every write; read secrets only through `ctx.secret`; return clear errors (they reach the agent as the digest's error line).

## Status of the built-in connectors

The connectors are written against each vendor's published REST API and tested against mocked responses (`tests/connectors.test.mjs`): requests, authentication, commit matching, parsing, ID maps, dry runs. They have not been run against live servers in this repository's tests. Check them against your servers with `fw connector <name> check` and one real push before relying on a gate that needs them; see [limitations](limitations.md).
