# AI SDLC Framework v4

`@opair/ai-sdlc` on npm · [fahad0001/opair-ai-sdlc](https://github.com/fahad0001/opair-ai-sdlc) on GitHub · commands `ai-sdlc` and `fw`

Agents, skills, hooks, gates and one shared project memory for building software with AI coding agents, from a feature idea to accepted, traceable, verified code.

The framework is a small deterministic engine (`fw`, plain Node.js, no runtime dependencies) plus the files your coding agent reads: agent definitions, skills, instructions, prompts and hooks. Agents propose; the engine checks, records and refuses; people approve. Everything lives as Markdown and JSON Lines in git, next to your code.

It works with GitHub Copilot (VS Code and CLI), Claude Code, OpenCode and Codex, with experimental hook files for Cursor and Gemini CLI. It fits any document set: IEEE by default (SRS, SDD, STD), FRS/SRS/SDD/STS, ISO 29148, V-model, lean, or your own pattern scaffolded with `fw profile new documents`, any methodology (Kanban, Scrum, Scrumban, XP, waterfall, Shape Up), a single developer or many teams, and any repository layout (a single repo, a monorepo, a spec repo with code repos, a central spec repo for several projects, federated parent and child hubs). It runs the same from an editor, an agent CLI or an agent SDK. Outside tools plug in through connectors, and every organisation can add its own guardrails without forking.

> Status: 4.0.0. The engine, memory, gates, hooks, agents, skills and dashboard are covered by the test suite (`npm test`). Connectors for Jira, Polarion, GitHub, GitLab, Azure DevOps, Bamboo, SonarQube, Bitbucket Server and Jenkins are written against the vendors' published REST APIs and tested against mocked responses (`tests/connectors.test.mjs`), not against live servers. See [limitations](docs/limitations.md).

## What you get

- **One memory per project.** Features, requirements, decisions, design, tests, prototypes, findings, risks, knowledge, rules and learnings as Markdown files with front-matter, stable IDs (`REQ-CART-K7Q2`) and sub-IDs for every criterion (`REQ-CART-K7Q2.AC2`). A ledger records every approval, attestation, evidence record and gate result. A local SQLite graph index gives hybrid search (exact, full text, optional vectors) and impact queries. Writes are versioned and safe under concurrency: compare-and-set, three-way field merge, lease locks, journaled transactions, wait-die deadlock avoidance and a git merge driver. See [memory](docs/memory.md).
- **Gates that mean something.** A requirement moves draft → specified (G1) → designed (G2) → built (G3) → verified (G4) → accepted (G5). Each gate runs real checks (criteria in Given/When/Then, a test case per criterion, tagged tests in code, CI build per slice, red-green proof, coverage and mutation score, an independent verifier verdict, sign-off pack) and needs the right person's approval. Overrides are possible, visible and expire. See [gates](docs/gates.md).
- **Seven agent roles, four strong variants, seven helpers**, generated for each harness from one set of templates, each on the cheapest model tier that passes its gates, with escalation after repeated failures. See [agents and skills](docs/agents-and-skills.md).
- **60 skills** in eight packs that load only when they apply, each with routing tests. See [skills](docs/skills.md).
- **Hooks** that load a small context pack at session start, redact tokens, guard each tool call against the role's write scope and the guardrails, start the build watcher after a push, and refuse to finish while criteria are untested. See [hooks](docs/hooks.md).
- **Evidence from CI and quality gates** comes back to the agent as a 2 KB digest after every push. See [evidence and connectors](docs/evidence-and-connectors.md).
- **Deliverables and publishing.** Generate any document of your document set from memory; project items into trackers and ALM tools through mapping files, with a dry run by default. See [publishing](docs/publishing.md).
- **Guardrails in layers.** Everything is allowed by default; an organisation, a federation parent, the project, a team and a person can each add limits, and lower layers can lock keys so higher ones may only tighten them. See [guardrails](docs/guardrails.md).
- **Preferences** ("we always…", "never…") that agents learn and apply, which guardrails can lock or forbid. See [preferences](docs/preferences.md).
- **Design kit and UX track**: visual directions, type pairings, tokens and `DESIGN.md`, a design lint, render checks, prototypes whose claims become requirements, and incubation of prototype code. See [design](docs/design.md).
- **Autonomy levels A0 to A3** with task contracts, "prove it" receipts, leases, budgets and a kill switch. See [autonomy](docs/autonomy.md).
- **Editor, CLI and SDK alike.** `fw run-agent <role> <ID>` runs an agent unattended through the Claude Code, Copilot, Codex or OpenCode CLI, or through their SDKs with `--sdk`; the `sdk/` folder makes the engine a library for your own pipelines; `fw mcp` serves every command as an MCP tool. Same agents, skills, hooks, gates and memory on every path; all on by default, each switchable off in config or forbidden in policy. See [CLI, SDK and MCP](docs/sdk.md).
- **A realtime dashboard** on localhost (traceability flow, matrix, slices board, gates, quality, sync, memory map, timeline) and a self-contained snapshot export. See [dashboard](docs/dashboard.md).
- **A plugin** for the Claude Code, Copilot and Codex plugin marketplaces, served from this repository. See [harnesses](docs/harnesses.md#plugin-and-marketplaces).

## Quick start

Requirements: Node.js 22.13 or later (for the built-in SQLite; older 22.x and 20.x fall back to a JSON index), git, and one supported coding agent.

```bash
mkdir shop-specs && cd shop-specs && git init

# first-run wizard: asks for the project settings and your tokens, then copies the
# managed files (agents, skills, hooks, engine) into this spec repo, the hub
npx @opair/ai-sdlc init --harness copilot,claude

# link each code repo to the hub
cd ../shop-frontend && fw link ../shop-specs --component frontend

# open shop.code-workspace (written by the wizard), then ask your agent:
#   "Run fw status and tell me what to work on next"
```

`npm install -g @opair/ai-sdlc` gives you the `ai-sdlc` and `fw` commands for good; from a clone of this repository, `node package/.framework/fw.mjs init` does the same as `npx`. The install step also puts a small `fw` launcher in `~/.fw/bin` (add it to your PATH), so hooks and agents can call `fw` from any folder of the workspace. Inside a hub every `fw` and `ai-sdlc` runs the engine version that hub pinned. A step-by-step walk through the first requirement is in [getting started](docs/getting-started.md), and a worked example hub is in [examples/](examples/README.md).

## Repository layout

```text
opair-ai-sdlc/
  package/                  exactly what `fw install` copies into a hub (the managed files)
    .framework/             the engine and its data
      fw.mjs                entry point
      commands/index.mjs    the command table (docs/cli.md is generated from it)
      lib/                  memory store, ledger, index, gates, hooks, policy, evidence, projections, connectors, ...
      workflows/            delivery, routing (next step and skill), autonomy, UX track, evidence, consolidation
      schemas/              JSON schemas for items, ledger events, repo links, the lock and the config
      profiles/             documents, methodologies, teams, topologies
      policies/             guardrail presets: open, guarded, strict, regulated
      mappings/             projection mappings for Polarion, Jira, Azure DevOps, GitHub, GitLab
      templates/            agents, prompts, item templates, projection templates, hub skeleton
      design/               design knowledge base, lint, tokens, render checks
      dashboard/            realtime dashboard server and UI
      adapters/             harness adapters (OpenCode plugin)
      sdk/                  the engine as a library; Claude Agent, Copilot, Codex and OpenCode SDK adapters (index.d.ts typed)
      launcher/             the PATH launcher
    .github/                Copilot: agents, skills, instructions, prompts, hooks (agents, prompts and hooks are generated)
    .claude/ .opencode/ .codex/   other harnesses (generated)
    .githooks/              pre-commit, commit-msg, pre-push
    AGENTS.md  CLAUDE.md    entry instructions for every agent
  plugin/                   the marketplace plugin (generated by npm run build)
  .claude-plugin/  .github/plugin/  .agents/plugins/   marketplace manifests
  launcher/                 fw and fw.cmd for running the engine from a clone
  examples/                 a worked hub, two code repos, example policies, a profile, a connector and SDK scripts
  docs/                     this documentation
  scripts/                  build, check, docs and example generators, skill sources
  tests/                    store, v4 and package tests; skill-routing prompts
```

In a project, the spec repo becomes the **hub**:

```text
shop-specs/                 hub
  .framework/ .github/ .claude/ ...   managed: written by fw install and fw upgrade, pinned in .framework/framework.lock
  project/                  owned: fw.config.json, policy.yaml, overlays/, mappings/, profiles/, connectors/, teams/
  memory/spec/              owned: features, requirements, decisions, design, tests, prototypes, findings, risks, iterations
  memory/knowledge/         owned: project and per-component knowledge, rules, learnings, preferences
  memory/ledger/            owned, written by fw only: one JSONL file per item per session
  prototypes/               owned: prototype workspaces
  .fw-cache/                not committed: graph index, locks, transactions, sessions, evidence digests, generated output
  .env                      not committed: personal tokens
  shop.code-workspace       opens the hub and every code repo together
shop-frontend/              code repo (spoke): code, tests tagged with criterion IDs, .fw/repo.json
```

The hub can also be the code repository itself (a single repo or a monorepo), or a **central spec repo** that holds several projects under `projects/<key>/` with the framework installed once (`fw init --topology central`, then `fw project new <KEY>`). See [topologies](docs/ways-of-working.md#topologies-where-the-framework-lives).

## Documentation

| Start here | Reference | How it works |
| --- | --- | --- |
| [Concepts](docs/concepts.md) | [Command reference](docs/cli.md) | [Architecture](docs/architecture.md) |
| [Getting started](docs/getting-started.md) | [Configuration](docs/configuration.md) | [Memory](docs/memory.md) |
| [Ways of working](docs/ways-of-working.md) | [Skills](docs/skills.md) | [Gates](docs/gates.md) |
| [Harnesses and plugin](docs/harnesses.md) | [Guardrails](docs/guardrails.md) | [Hooks](docs/hooks.md) |
| [Examples](examples/README.md) | [Preferences](docs/preferences.md) | [Agents and skills](docs/agents-and-skills.md) |
| [Upgrading](docs/upgrading.md) | [Evidence and connectors](docs/evidence-and-connectors.md) | [Autonomy](docs/autonomy.md) |
| [Limitations](docs/limitations.md) | [Publishing](docs/publishing.md) | [Design and UX](docs/design.md) |
| [FAQ and troubleshooting](docs/troubleshooting.md) | [Dashboard](docs/dashboard.md) | [Security model](docs/security-model.md) |
| [CLI, SDK and MCP](docs/sdk.md) | | [Decision records](docs/adr/README.md) |

## Development

```bash
npm run build    # regenerate package/ harness files, plugin/ and the marketplace manifests
npm run docs     # regenerate docs/cli.md and docs/skills.md
npm run check    # versions, skills, routing, parse every YAML/JSON, privacy sweep
npm test         # store, v4 and package tests
node scripts/make-example.mjs   # regenerate examples/
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## History

Version 4.0.0 replaces the 0.1.0 alpha line of `@opair/ai-sdlc` (the TypeScript `ai-sdlc` CLI with `docs/agent-memory/`). That line stays in the git history at the tag `legacy-0.1.0-alpha.5` and on npm as `0.1.0-alpha.4`; [CHANGELOG.md](CHANGELOG.md) lists what it had that 4.0.0 does not.

## License

MIT. See [LICENSE](LICENSE); bundled third-party software and acknowledgements are in [NOTICE](NOTICE).
