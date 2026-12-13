# Changelog

All notable changes are recorded here. The format follows Keep a Changelog (https://keepachangelog.com) and versions follow Semantic Versioning (https://semver.org).

## 4.0.0

First release of the v4 framework, and the new version of `@opair/ai-sdlc` (fahad0001/opair-ai-sdlc). It replaces the 0.1.0 alpha line completely: a new engine, memory model, command set and file layout.

- npm package `@opair/ai-sdlc` with two commands, `ai-sdlc` and `fw`, that run the same launcher (inside a hub, the engine version that hub pinned); `npx @opair/ai-sdlc init` creates a hub. The SDK is importable as `@opair/ai-sdlc/sdk`.
- Plugin `ai-sdlc` in the `opair` marketplace for Claude Code, Copilot CLI and Codex, served from this repository.

- Engine `fw` with one shared memory per project (Markdown items, JSON Lines ledger, SQLite graph index with hybrid search), safe concurrent writes (compare-and-set, three-way merge, leased locks with wait-die, journaled transactions, git merge driver with ID-clash handling).
- Canonical memory model and lifecycle with gates G1 to G5, feature and decision gates, approvals, attestations, expiring overrides, escalation, queue and audit.
- Profiles for six document sets (IEEE by default: SRS, SDD, STD), six methodologies, three team shapes and six repository topologies (single repo, monorepo, hub and spokes, multi-repo, central spec repo, federated), composable and extensible; `fw profile new` scaffolds your own document pattern.
- A central spec repo holds several projects under `projects/<key>/` with the framework installed once (`fw init --topology central`, `fw project new`, `fw project add`, `--project`, `FW_PROJECT`, `fw link --project`).
- Seven agent roles, four strong variants and seven helpers, generated for GitHub Copilot, Claude Code, OpenCode and Codex (experimental hook files for Cursor and Gemini CLI) from one set of templates with model tiers.
- 60 skills in eight packs with routing tests.
- Hooks for session start, prompts, tool calls, compaction, subagents and stop (definition of done); git hooks.
- Evidence connectors (Bamboo, Jenkins, GitHub, GitLab, Azure DevOps, Bitbucket Server, SonarQube) with commit-matched digests; publishing connectors (Jira, Polarion, GitHub, GitLab, Azure DevOps, Confluence, Markdown) through mappings, dry run by default.
- Layered guardrails (organisation, federation parent, project, team, local) with presets and locked keys; preferences with learning and guardrails.
- Design kit (directions, product types, pairings, rules, tokens, lint, render checks) and the UX track from prototype claims to incubation.
- Autonomy levels A0 to A3 with contracts, signed receipts, formations, leases, budgets and a kill switch.
- Editor, CLI and SDK alike: `fw run-agent` through the Claude Code, Copilot, Codex and OpenCode CLIs or, with `--sdk`, their SDKs; an `sdk/` library with adapters for the Claude Agent, GitHub Copilot, Codex and OpenCode SDKs; the MCP server registered per tool by `fw install`. All on by default, switchable in `capabilities` and forbiddable in policy (`runtime`).
- Realtime dashboard with export, plugin and marketplace manifests for Claude Code, Copilot CLI and Codex, a worked example hub and full documentation.

### Replaced: the 0.1.0 alpha line

The 0.1.0 alpha line (TypeScript `ai-sdlc` CLI, `docs/agent-memory/`, `R-XXXX` requirements) stays in the git history at the tag `legacy-0.1.0-alpha.5` and on npm as `0.1.0-alpha.4`. There is no automatic import of its memory into 4.0.0. It had these features, which 4.0.0 does not have:

- `brainstorm` (interactive wizard and `--ai` dialog) and `create --from-brief`;
- `adopt` (`--deep`) for retrofitting an existing repository, and capability categories with `add`;
- 13 stack overlays (`next-app-router-ts`, `expo-router`, `node-fastify-ts`, `node-commander-ts`, `tsup-changesets-ts`, `turborepo-pnpm`, `docusaurus-ts`, `terraform-cdktf-ts`, `tauri-ts`, `playwright-ts`, `python-dlt-dbt`, `python-langgraph`, `generic`);
- rule files for Windsurf, Cline, Aider and Continue, and a generic MCP `agents.json` (4.0.0 generates for Copilot, Claude Code, OpenCode and Codex, with experimental hook files for Cursor and Gemini CLI);
- `sbom-check`, `sbom-diff`, `threat-coverage`, `provenance-verify`, `attest-pack` and `verify-attest`, `dora-export`, `release-notes`, `changelog` and `msrd`;
- the Anti-Hallucination Charter linter, sha256-pinned memory hashes and `verify-pack`, `graph --format mermaid|dot`, `ki`, `adr new`, `claim` and `release`, and `autopilot` with `AGENT_MEM_RUNNER`;
- Node.js 20 as the minimum (4.0.0 needs 22.13 for its SQLite index and falls back to a JSON index on older versions).
