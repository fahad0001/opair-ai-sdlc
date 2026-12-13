# Harnesses and the plugin

The framework is technology-agnostic: one set of templates, skills and hook handlers produces the files each coding agent reads. Pick harnesses at install (`fw init --harness copilot,claude` or `fw install --harness …`); several can share one hub, and each person uses the agent they prefer.

## What each harness gets

| | GitHub Copilot (VS Code, CLI) | Claude Code | OpenCode | Codex |
| --- | --- | --- | --- | --- |
| Agents | `.github/agents/<name>.agent.md` | `.claude/agents/<name>.md` (subagents) | `.opencode/agents/<name>.md` | `.codex/agents/<name>.toml` |
| Skills | `.github/skills` (also reads `.claude/skills`, `.agents/skills`) | `.claude/skills` | reads `.opencode/skills`, `.claude/skills`, `.agents/skills` | `.agents/skills` |
| Prompts / commands | `.github/prompts/fw-*.prompt.md` | `.claude/commands/fw-*.md` | `.opencode/commands/fw-*.md` | — |
| Instructions | `AGENTS.md`, `.github/copilot-instructions.md`, `.github/instructions/fw-*.instructions.md` | `CLAUDE.md` → `@AGENTS.md` | `AGENTS.md` | `AGENTS.md` |
| Hooks | `.github/hooks/fw.json` + per-agent `hooks:` | `.claude/settings.json` | `.opencode/plugins/fw.js` | `.codex/hooks.json` |
| Model per agent | `model` list + `model-policy` from the tiers | `model` alias from the tiers | your selected model (set tiers to pin) | your selected model (set tiers to pin) |
| Subagents | `agents:` list and the `agent` tool | Task tool with the generated subagents | `mode: subagent` helpers | agent TOML files |

### GitHub Copilot

Agent files use the fields VS Code documents for custom agents: `name`, `description`, `tools`, `agents`, `model` (a list; the first available model is used), `model-policy`, `user-invocable` (helpers are hidden from the picker), `disable-model-invocation`, and `hooks`. `handoffs` are written only for the local VS Code harness, which supports them. Open the hub's `.code-workspace` so the hub's customisations apply to every code repo folder. Hooks need a trusted workspace and `chat.useHooks` on; the generated workspace file turns it on.

### Claude Code

Agents become subagents the main session can delegate to, with `model` set from the tiers (`haiku`, `sonnet`, `opus` or full model IDs). Prompts become slash commands (`/fw-status`, `/fw-next`, …). Hooks are merged into `.claude/settings.json`, keeping any settings already there. Start Claude Code in the hub folder; add the code repos as additional directories, or start it in a code repo whose `.fw/repo.json` points at the hub (the launcher finds the hub either way).

### OpenCode

The conductor is a primary agent, roles are available as both primary agents and subagents, and helpers are subagents only. Read-only agents get `permission: { edit: deny }`. The plugin `.opencode/plugins/fw.js` maps OpenCode's events to fw's and loads the engine from `.framework/lib`. Model lists are empty by default, so agents use the model you selected; add your provider's model IDs to `models.tiers.*.opencode` to pin them.

### Codex

Agents are TOML files in `.codex/agents/`, skills live in `.agents/skills`, and hooks in `.codex/hooks.json`. Model lists are empty by default.

### Cursor and Gemini CLI

`--harness cursor` writes `.cursor/hooks.json` (sessionStart, beforeSubmitPrompt, beforeShellExecution, beforeMCPExecution, beforeReadFile, afterFileEdit, stop). `--harness gemini` writes a `.gemini/extensions/fw` extension with `GEMINI.md` importing `AGENTS.md` and hooks (SessionStart, BeforeAgent, BeforeTool, AfterTool, AfterAgent, SessionEnd). Both are **experimental**: they follow those tools' published hook formats but are not covered by this repository's tests. Skills and agents for them come from the folders they already read (`AGENTS.md` and the skill folders above).

### Any other agent

Everything works from a terminal: `fw context`, `fw propose`, `fw check` and the rest are plain commands with `--json` output. Point your agent's instructions at `AGENTS.md`, and call `fw hook <event> --harness claude` from its hook mechanism if it has one (the Claude format is the most widely copied).

## The launcher

`fw install` writes `~/.fw/bin/fw` (and `fw.cmd` on Windows). From any folder it finds the hub (directly, through a code repo's `.fw/repo.json`, or by walking up) and runs **that hub's pinned engine** (`.framework/fw.mjs`), so every project uses the version in its own `framework.lock`. Outside a hub, `fw` falls back to its own engine for `init`, `install` and `help`, and hook calls exit quietly. Add `~/.fw/bin` to your PATH; `fw install` prints the exact line for your shell when it is missing.

## Plugin and marketplaces

`npm run build` generates `plugin/`: one plugin for Claude Code, GitHub Copilot CLI and Codex, with the agents, skills, prompts and hooks. Its hooks call the launcher (`${CLAUDE_PLUGIN_ROOT}/.framework/launcher/fw.cjs`), which uses the hub's own engine and does nothing outside a hub. The repository root carries a marketplace manifest for each:

| Harness | Manifest | Add the marketplace | Install |
| --- | --- | --- | --- |
| Claude Code | `.claude-plugin/marketplace.json` | `/plugin marketplace add fahad0001/opair-ai-sdlc` | `/plugin install ai-sdlc@opair` |
| Copilot CLI | `.github/plugin/marketplace.json` | `copilot plugin marketplace add fahad0001/opair-ai-sdlc` | `copilot plugin install ai-sdlc@opair` |
| Codex | `.agents/plugins/marketplace.json` | `codex plugin marketplace add fahad0001/opair-ai-sdlc` | `/plugins` in Codex, then install it from that marketplace |

The marketplace is called `opair` and the plugin `ai-sdlc`; a local path to a clone works in place of `fahad0001/opair-ai-sdlc`. To run your **own marketplace**, fork or mirror this repository (or copy `plugin/` and the three manifests into your marketplace repository) and point your teams at it. Your guardrails then travel with it: put an organisation policy file next to it and set `FW_ORG_POLICY` on managed machines (see [guardrails](guardrails.md)).

The plugin brings the agent-side files to a person's machine. A project still needs a hub: run `fw init` in the spec repo once, and commit it.

## CLI, SDK and MCP

Every harness above also runs without an editor, and all of it is on by default:

- `fw run-agent <role> <ID> --harness claude|copilot|codex|opencode` runs one unattended agent through that tool's CLI, with the hub's agents, skills and hooks.
- `fw run-agent <role> <ID> --sdk`, or your own program with the `sdk/` folder, runs it through the Claude Agent SDK, the GitHub Copilot SDK, the Codex SDK or the OpenCode SDK, with the same hooks wired in-process.
- `fw mcp` serves the fw commands as MCP tools, and `fw install` registers it in each tool's MCP file (`.mcp.json`, `opencode.json`, `.codex/config.toml`, `.cursor/mcp.json`, `.gemini/settings.json`).

[CLI, SDK and MCP](sdk.md) has the command lines, the SDK adapters, and how to switch each one off in configuration (`capabilities`) or forbid it in policy (`runtime`).

`capabilities.hubCi` and `capabilities.centralGraph` are reserved switches, read by nothing yet: a hub with its own CI (which can already run `fw check` and `fw audit` like any command) and a shared index service. fw always works from the local index.
