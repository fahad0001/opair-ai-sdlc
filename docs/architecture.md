# Architecture

## Principles

1. **A deterministic engine under probabilistic agents.** Everything that can be checked is checked by code (`fw`), not by asking a model to be careful. Agents propose; the engine validates, records and refuses.
2. **Plain files in git are the source of truth.** Memory is Markdown with front-matter; the record is JSON Lines; indexes and caches are derived and rebuildable. No server, no database to run.
3. **Records, not fields, for anything that must be trusted.** Approvals, attestations, overrides, evidence and publishes are ledger events written by the engine, folded into views when needed.
4. **One engine, many surfaces.** The CLI, hooks, git hooks, the dashboard, the OpenCode plugin, the SDK adapters and the MCP server all call the same functions (`lib/api.mjs`), so their behaviour cannot drift.
5. **Harness-agnostic by generation.** Agent, prompt and hook files for each harness are generated from one set of templates and the hub's configuration.
6. **Small context by construction.** Context packs, digests, routing pointers and skill descriptions keep what a model reads short, so light models can do most of the work.
7. **Allowed by default, limitable by layers.** The framework protects only its own integrity and secrets; organisations add their limits through policy layers that can only tighten what lower layers lock.
8. **No runtime dependencies.** Node.js 22.13+ built-ins only (`node:sqlite` for the index); a YAML parser is vendored.

## Layers of the memory model

| Level | What | Where |
| --- | --- | --- |
| L1 | items (one file each) | `memory/spec/`, `memory/knowledge/` |
| L2 | the ledger (events per item per session) | `memory/ledger/` |
| L3 | snapshots: baselines, sign-off packs, proposals, run records | `memory/baselines/`, `memory/proposals/`, `memory/runs/` |
| L4 | the derived graph index | `.fw-cache/index.sqlite` |
| L5 | derived entities extracted by AI (hints only) | `.fw-cache/derived/` |

## Data flow of one step

```text
agent wants to edit src/cart/CartPage.tsx
  └─ pre-tool hook ─▶ fw hook pre-tool ─▶ policy (shell, paths, role scope, run contract) ─▶ allow
agent edits, runs tests, pushes
  └─ post-tool hook ─▶ design lint, preference checks, start build watcher, record tool.used
watcher ─▶ connectors (bamboo, sonarqube, …) for that commit ─▶ digest ─▶ evidence records on the items
agent's next step
  └─ post-tool / prompt hook ─▶ digest + context pack ("Next step: … · skill …")
agent runs fw check G3 REQ-…  ─▶ gates evaluate checks over memory, trace tags, ledger evidence ─▶ gate.checked
agent tries to stop
  └─ stop hook ─▶ definition of done (untested criteria? build running?) ─▶ block or allow, hand-off
```

## Engine modules

`package/.framework/`:

| Module | Responsibility |
| --- | --- |
| `fw.mjs`, `commands/index.mjs` | entry point and the command table (every command, its usage and summary; `docs/cli.md` is generated from it) |
| `lib/api.mjs` | one façade for every surface |
| `lib/config.mjs` | hub discovery, configuration, folder layout |
| `lib/project.mjs` | opens a project: config, way of working, policy, store, ledger, index, actor and session |
| `lib/profiles.mjs` | loads and composes way-of-working profiles (`extends`, project and parent profiles) |
| `lib/item.mjs`, `lib/schema.mjs`, `lib/ids.mjs` | item file format, validation against the profile, IDs |
| `lib/store.mjs`, `lib/locks.mjs`, `lib/merge.mjs` | transactional writes, versioning, proposals, baselines; leased locks with wait-die; three-way merge and the git merge driver |
| `lib/ledger.mjs` | the append-only record |
| `lib/index.mjs`, `lib/graph.mjs`, `lib/embed-helper.mjs` | the read model, SQLite graph index, hybrid search, PageRank expansion, embeddings |
| `lib/context.mjs`, `lib/pack.mjs` | context selection and the v4 context pack with routing (`nextStep`, `facts`, `condition`) |
| `lib/gates.mjs` | checks, approvals, attestations, overrides, evidence records, transitions, escalation |
| `lib/trace.mjs` | trace tags in code, tests and commit messages across repos |
| `lib/hooks.mjs`, `lib/adapters.mjs` | hook logic and per-harness translation |
| `lib/githooks.mjs`, `lib/git.mjs` | git hooks and git helpers |
| `lib/policy.mjs` | policy layers, merging, decisions |
| `lib/preferences.mjs` | preferences: scopes, strengths, learning, guards |
| `lib/evidence.mjs`, `lib/connectors/*` | the build watcher and digests; the connector SDK and built-in connectors |
| `lib/docs.mjs`, `lib/projections.mjs` | generated deliverables; mappings, payloads, publish and pull |
| `lib/runs.mjs` | autonomy: contracts, runs, receipts, leases, briefs, metrics |
| `lib/runtime.mjs` | unattended runs through agent CLIs; the `cli`/`sdk`/`mcp` switches in config and policy |
| `sdk/` | the engine as a library and the adapters for the Claude Agent, GitHub Copilot, Codex and OpenCode SDKs |
| `lib/retro.mjs`, `lib/routing-test.mjs` | retro and upstream; skill-routing tests |
| `lib/consolidate.mjs`, `lib/incubate.mjs`, `lib/federation.mjs` | memory consolidation, prototype incubation, parent/child hubs |
| `lib/install.mjs` | install, upgrade, init, link, doctor, overlays, agent generation |
| `lib/mcp.mjs` | the MCP server (registered per tool by `fw install`) |
| `design/*` | design knowledge, tokens and DESIGN.md, lint, colour, render checks |
| `dashboard/*` | the dashboard server, v4 view data and UI |
| `adapters/opencode-plugin.mjs`, `launcher/fw.js` | the OpenCode plugin and the PATH launcher |

Data files: `workflows/` (delivery, routing, autonomy, UX track, evidence, consolidation), `schemas/`, `profiles/`, `policies/`, `mappings/`, `templates/` (agents, prompts, item templates, projection templates, hub skeleton).

## Repository build

`scripts/build.mjs` generates, from `package/.framework/templates` and `package/.github/skills`: the harness files inside `package/` (so the package is complete as shipped), the `plugin/` folder, and the three marketplace manifests. `scripts/gen-docs.mjs` generates `docs/cli.md` and `docs/skills.md`; `scripts/check-package.mjs` runs the static checks; `scripts/make-example.mjs` regenerates `examples/`. Skill sources for the generated skills are in `scripts/skills_*.py` with `scripts/gen_skills.py`.

## Decision records

The main design decisions are recorded in [adr/](adr/README.md).
