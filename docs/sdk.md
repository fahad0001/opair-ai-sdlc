# CLI, SDK and MCP: running agents without an editor

The framework works the same from an editor, from an agent CLI and from an agent SDK. Each path gets the same agents, skills, hooks, guardrails, gates and memory, because each one calls the same engine. All three are **on by default**; [switching them off](#switching-off) takes one line in configuration or policy.

| Path | Start it with | Hooks come from | Definition-of-done check |
| --- | --- | --- | --- |
| Editor (VS Code, Claude Code, OpenCode, Codex app) | the agent picker | the harness files `fw install` writes | the harness's stop hook |
| Agent CLI | `fw run-agent <role> <ID> --harness claude\|copilot\|codex\|opencode` | the same harness files | the same stop hook |
| Agent SDK | `fw run-agent <role> <ID> --sdk`, or your own program with `sdk/` | in-process callbacks (Claude, Copilot), the harness files (Codex, OpenCode) | the stop hook (Claude) or the runner (Copilot, Codex, OpenCode) |
| MCP | `fw mcp` (registered for each tool by `fw install`) | the calling agent's own hooks | — |

## Agent CLIs: `fw run-agent`

```bash
fw run-agent developer REQ-AUTH-7Q2K --harness claude --dry-run   # print the command line
fw run-agent developer REQ-AUTH-7Q2K --harness claude             # run it
fw run-agent verifier REQ-AUTH-7Q2K --harness copilot --budget 20
```

The agent starts in the hub (or in the linked code repo, when you run the command there) with `FW_UNATTENDED=1`, `FW_ROLE`, `FW_HARNESS` and `FW_RUN_ITEM` set, inside the run's time budget. Its prompt tells it to start from `fw context <ID> --for <role>`, never ask questions (`fw run block` instead), work on a branch and end with `fw pr-summary`. The prompt has no quotes, percent signs or angle brackets, so it passes through any shell, Windows included.

The command lines use flags from each CLI's own reference:

| CLI | Command line |
| --- | --- |
| Claude Code | `claude -p <prompt> --output-format json --agent <role> --permission-mode acceptEdits --allowedTools Bash,Read,Edit,Write,Glob,Grep,mcp__fw` |
| GitHub Copilot CLI | `copilot -p <prompt> --agent <role> -s --allow-all-tools` |
| Codex | `codex exec --json --sandbox workspace-write <prompt>` (Codex has no agent flag; the prompt points at `.codex/agents/<role>.toml`) |
| OpenCode | `opencode run --format json --agent <role> <prompt>` |

Tune them in `project/fw.config.json` → `runtime.cli.<name>`: `permissionMode`, `allowedTools` and `maxTurns` (Claude), `allowAllTools` and `allowTools` (Copilot), `sandbox` (Codex), `model`, `bin` and `extraArgs` (all). `runtime.commands.<name>` replaces a whole command line, with `{prompt}`, `{role}`, `{agent}`, `{id}` and `{model}` placeholders, for a wrapper script or a CLI fw does not know.

The hub must have that harness installed (`fw install --harness copilot,claude`), so the CLI finds its agents, skills and hooks; `run-agent` says so and stops otherwise. The run is recorded in the ledger (`headless.started`, `headless.finished` with the exit code, session and, for Claude, the cost).

## Agent SDKs

The `sdk/` folder is the engine as a library plus one adapter per SDK. The framework depends on none of the SDKs: you install the one you use and pass its module in.

| SDK | Package | Adapter |
| --- | --- | --- |
| Claude Agent SDK | `@anthropic-ai/claude-agent-sdk` | `runClaudeAgent`, `claudeAgentOptions`, `claudeHookCallbacks` |
| GitHub Copilot SDK | `@github/copilot-sdk` | `runCopilot`, `copilotSessionConfig`, `copilotHooks` |
| OpenAI Codex SDK | `@openai/codex-sdk` | `runCodex`, `codexThreadOptions` |
| OpenCode SDK | `@opencode-ai/sdk` | `runOpencode`, `opencodePromptBody` |

From the command line, `--sdk` runs the same role through the SDK instead of the CLI, loading the package installed in the hub, the code repo or globally:

```bash
npm install @anthropic-ai/claude-agent-sdk
fw run-agent developer REQ-AUTH-7Q2K --harness claude --sdk
```

From your own program:

```js
import { query } from '@anthropic-ai/claude-agent-sdk';
import { openHub, runClaudeAgent } from './.framework/sdk/index.mjs'; // in a hub
// or: import { openHub, runClaudeAgent } from '@opair/ai-sdlc/sdk';   // npm install @opair/ai-sdlc

const hub = openHub({ cwd: '/work/shop-frontend', role: 'developer' });
const result = await runClaudeAgent({ query }, hub, { id: 'REQ-AUTH-7Q2K' });
```

[`examples/sdk/`](../examples/sdk/) has a script per SDK, the engine on its own, and a small pipeline that uses a different SDK per role.

### The engine as a library

`openHub({ cwd, role, session })` finds the hub from the hub, a folder in it, or a linked code repo, and gives you:

| Member | What it does |
| --- | --- |
| `run(argv)` | any `fw` command in-process; returns what `fw <command> --json` prints. Role scopes and policy apply as for an agent. |
| `context(id, role)` | the budgeted context pack |
| `hook({ event, tool, prompt })` | one canonical hook event (`tool.before`, `agent.stop`, …): the same decision the editor gets |
| `agents(harness)`, `agent(role)` | the framework's agents: name, description, prompt (the same instructions as the agent files), model from the tiers, skills |
| `skillDirectories()` | the hub's installed skill folders |
| `mcpServer()` | the fw MCP server as a stdio command |
| `allowed(kind, name)` | whether `cli`, `sdk` or `mcp` (and a named tool) is allowed here, and why not |
| `stopCheck()`, `startContext()` | the definition-of-done check and the session context, for SDKs without those hooks |
| `env()`, `session` | the environment that makes the agent's own `fw` calls share this session |

### What each adapter does

- **Claude Agent SDK.** The SDK's callback hooks take the same input and return the same JSON as Claude Code's shell hooks, so fw registers callbacks for SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, SubagentStart, SubagentStop, Stop and SessionEnd that reuse the Claude Code adapter. When the hub's `.claude/settings.json` already has the fw hooks and the SDK loads project settings, the shell hooks run instead and no callbacks are added, so nothing runs twice. The options also carry the role's instructions (appended to the Claude Code system prompt), the agents as programmatic subagents when the hub has no `.claude/agents`, the fw MCP server, `permissionMode: acceptEdits`, the allowed tools, and the hub as an additional directory when you start in a code repo.
- **GitHub Copilot SDK.** The session gets the fw agents as custom agents with the role pre-selected, the hub's skill folders, the fw MCP server, and hooks (`onSessionStart`, `onUserPromptSubmitted`, `onPreToolUse`, `onPostToolUse`, `onSessionEnd`) that call the canonical fw hooks. Copilot's own permission prompt is approved because the fw pre-tool hook decides; pass `onPermissionRequest` to change that. The SDK has no stop hook, so after each reply the runner runs the definition-of-done check and, when it refuses, sends the reason back as the next prompt.
- **OpenAI Codex SDK.** The SDK drives the codex CLI, which reads `AGENTS.md`, `.agents/skills`, `.codex/agents`, `.codex/hooks.json` and the MCP server in `.codex/config.toml` (project files load in trusted projects). The runner starts the thread in the working folder with `sandboxMode: workspace-write`, adds the session context to the prompt when the hub has no Codex hooks, and runs the definition-of-done check after each turn.
- **OpenCode SDK.** The OpenCode server loads the hub's fw plugin, so guards, context and capture run in-process. The runner creates a session in the working folder, prompts the role's agent (and `runtime.sdk.opencode.model` as `provider/model`), and runs the definition-of-done check after each reply, because the plugin can only warn when a session goes idle.

`runtime.followUps` (default 1) caps how often a runner sends the agent back. The check itself refuses a stop once in a row, like the editor's stop hook, and records `stop.refused` or `stop.let-through` in the ledger.

## MCP

`fw mcp` serves the same commands as MCP tools (`fw_status`, `fw_context`, `fw_propose`, …; each takes an `args` array) over stdio. It is a thin wrapper that runs `fw <command> … --json`, so tools and commands cannot drift apart. Commands that change the installation or start agents (`install`, `upgrade`, `init`, `link`, `hook`, `kill`, `run-agent`, `dashboard`, …) are not exposed.

`fw install` registers the server for each harness in the file that tool reads, adding or removing only the `fw` entry and keeping your other servers:

| Harness | File | Entry |
| --- | --- | --- |
| Claude Code, GitHub Copilot (VS Code) | `.mcp.json` | `mcpServers.fw` (`type: stdio`, `node .framework/fw.mjs mcp`) |
| OpenCode | `opencode.json` | `mcp.fw` (`type: local`) |
| Codex | `.codex/config.toml` | `[mcp_servers.fw]` between `# fw:start` and `# fw:end` (trusted projects) |
| Cursor | `.cursor/mcp.json` | `mcpServers.fw` |
| Gemini CLI | `.gemini/settings.json` | `mcpServers.fw` |

The server starts from the folder you open in the tool (the hub root). Switch MCP off and the next `fw install` removes the entries.

## Switching off

Everything is allowed until you say otherwise, in two places:

```jsonc
// project/fw.config.json: the project's choice
"capabilities": { "mcp": true, "headless": true, "sdk": true }
```

```yaml
# any policy layer: organisation, project, team or local
runtime:
  cli: true            # false: no fw run-agent through a CLI
  sdk: true            # false: no SDK runs
  mcp: true            # false: fw mcp refuses and fw install registers nothing
  allow: []            # e.g. ["cli:claude", "sdk:*"]: only these
  deny: []             # e.g. ["sdk:copilot"]
enforce: [runtime]     # in an organisation layer: later layers can only tighten
```

`fw policy` shows the effective values and the layer each came from; a refused run names the setting that refused it. With `enforce`, `runtime.cli`, `runtime.sdk` and `runtime.mcp` keep `false` once any layer sets it, `deny` lists add up, and `allow` lists narrow.

## Limits

- SDKs and CLIs change. The command lines and options here follow the published references in December 2026; when a flag changes, `runtime.cli.<name>.extraArgs`, `runtime.commands` and the adapters' `options`/`config` overrides let you follow without waiting for a release.
- The adapters are tested against stand-ins that implement the documented interfaces, not against live services, which need accounts and tokens.
- An SDK runner keeps one session's environment in `process.env` while it runs (Copilot, Codex, OpenCode), so run one of those at a time per process, or start each in its own process. The Claude adapter passes the environment through the SDK's `env` option and has no such limit.
