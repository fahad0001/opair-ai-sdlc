# Configuration

## Files

| File | Committed | Holds |
| --- | --- | --- |
| `project/fw.config.json` | yes | project settings (schema `.framework/schemas/fw-config.json`); no secrets |
| `project/policy.yaml` | yes | the project's guardrail layer ([guardrails](guardrails.md)) |
| `project/policy.local.yaml` | no (gitignored) | a person's own guardrail layer |
| `project/teams/<team>/policy.yaml` | yes | team guardrail layers |
| `project/profiles/<kind>/<name>.yaml` | yes | your own document set, methodology, team or topology profiles |
| `project/mappings/<target>/<name>.yaml` | yes | projection mapping overrides and templates |
| `project/overlays/…` | yes | text appended to managed Markdown files; `routing.yaml` |
| `project/connectors/<name>.mjs` | yes | your own connectors (and `connectors/importers/<name>.mjs` for consolidation) |
| `project/design-ignore.yaml` | yes | reflex design-lint findings accepted for some files, with reasons |
| `.env` | no (gitignored) | each person's tokens; read only by fw, never by agents |
| `.env.example` | yes | the token names the configured connectors need |
| `.framework/framework.lock` | yes | framework version, schema, harnesses and the hash of every managed file |
| `.fw/repo.json` (in each code repo) | yes | the link to the hub (schema `.framework/schemas/repo-link.json`) |
| `<key>.code-workspace` | yes | the multi-root workspace: hub plus code repos |

## project/fw.config.json

| Key | Default | Meaning |
| --- | --- | --- |
| `schema` | `4` | config schema version |
| `project.key`, `project.name`, `project.defaultArea` | | the key is the ID prefix area for items without a component |
| `way.documents`, `way.methodology`, `way.team`, `way.topology` | `ieee`, `kanban`, `solo`, `single-repo` | the [ways of working](ways-of-working.md) profiles |
| `repos[]` | `[]` | code repos: `{ component, folder, evidence: { bambooPlan, sonarProject, jenkinsJob, githubRepo, gitlabProject } }` |
| `components.<name>` | `{}` | `{ description, paths: [globs] (monorepo), area, team }` |
| `people.<name>` | `{}` | `{ roles: [...], teams: [...] }` for approvals |
| `harnesses` | `["copilot"]` | `copilot`, `claude`, `opencode`, `codex`, `cursor`, `gemini` |
| `federation` | standalone | `{ role: parent, children: [{ key, path }] }` or `{ role: child, parent: { key, path, inherit: [policy, profiles] } }`; written by `fw project new` and `fw project add` |
| `central.projectsDir` | `projects` | in a central spec repo (`way.topology: central`), the folder that holds one folder per project |
| `team` | — | the team layer to apply for everyone working in this hub (or set `FW_TEAM` per person) |
| `memory.lockMinutes` | `30` | lease of a lock taken for a direct memory edit |
| `ids.length` | `4` | random characters in new IDs |
| `verify.default` | `[]` | verify commands used when a contract names none |
| `models.tiers.<tier>.<harness>` | see [agents](agents-and-skills.md#model-tiers) | model lists per tier and harness |
| `models.roles.<role>` | conductor light, analysts and developer standard, architect and verifier strong, helpers light | the tier of each role |
| `models.policy.<tier>` | light and standard `required`, strong `preferred` | Copilot `model-policy` |
| `models.escalateAfterFailures` | `2` | failed checks in a row before the strong variant is recommended |
| `models.contextBudget.<role>` | developer 4000, verifier 6000, default 3000 | token budget of context packs |
| `gates.coverageMin` | `85` | coverage floor for the G4 quality-gate check |
| `gates.mutationOnChanged` | `{ mode: report, breakBelow: 70 }` | mutation score: `report` records it, `gate` fails below the threshold |
| `gates.verifyLoops` | `3` | verify attempts before an autonomous run escalates |
| `evidence.sources[]` | `[]` | connectors asked for commit evidence |
| `evidence.status` | — | git-host connector for build status |
| `evidence.watch` | `{ pollSeconds: [30, 120], giveUpMinutes: 60, digestMaxBytes: 2048 }` | the build watcher |
| `evidence.notify` | `["dashboard"]` | add `desktop` for desktop notifications |
| `deliverables.<name>` | `{}` | [publishing](publishing.md) targets |
| `connectors.<name>` | `{}` | [connector](evidence-and-connectors.md) settings; token values never go here, only the names of the variables in `.env` |
| `embeddings` | `{ provider: off }` | `command` (`command`) or `http` (`endpoint`, `model`, `dim`); key in `.env` as `EMBEDDINGS_TOKEN` |
| `autonomy.level`, `autonomy.byPriority` | `A0`, `{ P0: A1 }` | [autonomy](autonomy.md) level per project and per priority |
| `autonomy.formation`, `autonomy.effort[]` | `auto`, by contract size | formation choice |
| `autonomy.budgets` | `{ attempts: 3, minutes: 45 }` | defaults for contracts |
| `autonomy.killSwitch` | `false` | set by `fw kill on|off` |
| `autonomy.humanDecisions` | scope change, new dependency, public API change, data migration, security exception, spend, publish, irreversible | decisions reserved for people by default |
| `autonomy.protectAcceptance`, `autonomy.stopLoop` | `true` | protected files during runs; the stop hook's run loop |
| `capabilities` | `mcp`, `headless`, `sdk` on; `hubCi`, `centralGraph` off | switch the MCP server, agent CLI runs and agent SDK runs off for this project; the last two are reserved ([CLI, SDK and MCP](sdk.md)) |
| `runtime` | see below | `defaultCli`, `followUps`, `cli.<name>` (`permissionMode`, `allowedTools`, `maxTurns`, `allowAllTools`, `allowTools`, `sandbox`, `model`, `bin`, `extraArgs`), `sdk.<name>` (`permissionMode`, `allowedTools`, `sandboxMode`, `model`), `commands.<name>` ([CLI, SDK and MCP](sdk.md)) |
| `trace.code`, `trace.tests`, `trace.ignore` | topology defaults | globs for code and tests when scanning for trace tags |
| `trace.requireTagInCommits` | `false` in new hubs | whether the commit-msg hook requires a requirement tag |
| `preferences` | enabled, `learning: observe`, auto-promote at confidence 0.8 with 3 pieces of evidence, budget 600 tokens | [preferences](preferences.md) |
| `design.system`, `design.hook`, `design.widths`, `design.uiGlobs` | `DESIGN.md`, `warn`, 360–1440, common UI file types | the [design kit](design.md) |
| `dashboard.port`, `dashboard.host` | `4870`, `127.0.0.1` | the [dashboard](dashboard.md) |

## .fw/repo.json

```json
{
  "project": "SHOP",
  "component": "frontend",
  "specRepo": "../shop-specs",
  "commands": { "test": "npm test", "lint": "npm run lint", "typecheck": "npm run typecheck" },
  "evidence": { "bambooPlan": "SHOP-FE", "sonarProject": "shop-frontend" }
}
```

## Environment variables

| Variable | Meaning |
| --- | --- |
| `FW_ORG_POLICY` | path of the organisation policy layer |
| `FW_ORG_PREFS` | folder of organisation preferences (or `preferences.orgDir` in policy) |
| `FW_TEAM` | the team layer to apply |
| `FW_ROOT` | the hub to use, instead of finding it from the current folder |
| `FW_PROJECT` | in a central spec repo, the project to work on (like `--project <key>`); set by each project's workspace file |
| `FW_RUN_ITEM` | the item an unattended run works on, set by `fw run-agent` |
| `FW_ACTOR`, `FW_ACTOR_KIND` | who is acting (`human` or `agent`); defaults to the OS user and `human` at the command line |
| `FW_ROLE` | the agent role of this process (agent files pass `--role` to hooks instead) |
| `FW_SESSION`, `FW_HARNESS` | session ID and harness, normally set by hooks |
| `FW_UNATTENDED=1` | unattended mode: no overrides, approvals or publishing; decisions go to the queue |
| `FW_INDEX=json` | use the JSON index even when SQLite is available |
| `FW_ALLOW_MANAGED=1` | let a commit include deliberate edits to managed files |
| `FW_DASHBOARD_TOKEN` | the dashboard actions token |
| `FW_KEY_HOME` | folder of the receipt signing key (default `~/.config/fw`) |
| `FW_PREFS_HOME` | folder of personal preferences (default `~/.config/fw/preferences`) |
| `FW_CHROME` | a Chrome or Chromium binary for render checks |
