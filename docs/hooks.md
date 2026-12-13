# Hooks

Hooks are where the framework meets the agent at every step. Each hook entry is one short call, `node .framework/fw.mjs hook <event> --harness <h>` (agents add `--role <role>`), that reads the event JSON on stdin and answers with one JSON object. All logic lives in the engine (`lib/hooks.mjs`), shared by every harness; `lib/adapters.mjs` translates each harness's event names and answer format.

Hooks give guidance and guard tool calls; they are not the only line of defence. Every check a hook does is repeated by the git hooks and by `fw check`, because some harnesses can disable hooks, time them out, or not load them in every folder.

## Events

| fw event | Copilot | Claude Code | Codex | What fw does |
| --- | --- | --- | --- | --- |
| `session-start` | sessionStart | SessionStart | SessionStart | Adds the session context: project and way of working, autonomy level and kill switch, memory counts and how to use `fw`; the context pack of the item in focus; open findings; working memory saved before a compaction; the last hand-off (within 7 days); unseen build digests; open autonomous runs; preferences in effect; warnings about edited managed files or a version mismatch; active guardrails. |
| `prompt` | userPromptTransformed | UserPromptSubmit | UserPromptSubmit | Redacts token-shaped strings in the prompt; records the intent in the ledger; resolves IDs and aliases (tracker keys, document IDs) named in the prompt and adds their context packs. |
| `pre-tool` | preToolUse | PreToolUse | PreToolUse | Registers the session's role and item from the agent's first `fw context` call; asks a person before `fw publish --apply`, overrides, approvals, the kill switch and upgrades (denies them in unattended runs); applies the guardrails to shell commands and paths (deny, ask, read-only, read-deny); enforces the memory edit mode (refuse file edits to memory and point to `fw propose`, or take the item's lock); checks writes against an active run's contract scope and protected files. Every refusal is logged as a `policy.deny` or `policy.ask` event. |
| `post-tool` | postToolUse | PostToolUse | PostToolUse | Adopts and validates direct memory edits (when allowed); runs the design lint on changed UI files and the must-strength preference checks; after `git push`, starts the background build watcher for that commit; delivers unseen build digests; records `tool.used` with redacted command text. |
| `pre-compact` | preCompact | PreCompact | — | Saves a working-memory summary from the transcript to the session scratch file and the ledger; the next session start loads it back. |
| `subagent-start` | subagentStart | — | — | Gives the subagent a small context pack (about 1,500 tokens) for the item in focus. |
| `subagent-stop` | subagentStop | SubagentStop | — | Records the subagent's result for the parent's hand-off. |
| `stop` | agentStop | Stop | Stop | Definition of done: refuses to end the turn, with the reasons, while the developer's item has criteria without a tagged test, a requirements engineer's draft has no acceptance criteria, prototype claims are unresolved, memory files are invalid, or a pushed build is still running. A second refusal in a row is let through and logged (`stop.let-through`), so an agent is never trapped. Writes the hand-off. |
| `session-end` | — | SessionEnd | SessionEnd | Writes the hand-off and closes the session record. |

OpenCode runs the same handlers through a plugin (`.opencode/plugins/fw.js`) that maps its events (`session.created`, `tool.execute.before`, `tool.execute.after`, `session.idle`, …) to these fw events. Experimental hook files are also written for Cursor (`.cursor/hooks.json`) and Gemini CLI (a `.gemini/extensions/fw` extension); see [harnesses](harnesses.md#cursor-and-gemini-cli).

## Where hooks live

| Harness | File | Notes |
| --- | --- | --- |
| Copilot (VS Code, CLI) | `.github/hooks/fw.json`, plus a `hooks:` block in each agent file | Each entry has `command`, `bash`, `powershell`, `cwd: "."` and `timeoutSec`. The agent-level `preToolUse` passes `--role`, so the write-scope guard knows which agent is active. |
| Claude Code | `.claude/settings.json` → `hooks` | Merged into an existing settings file; other settings are kept. |
| Codex | `.codex/hooks.json` | |
| OpenCode | `.opencode/plugins/fw.js` | Loads the engine from `.framework/lib`. |

`fw install --user-hooks` also writes the hooks at user level for Copilot (`~/.copilot/hooks`). They do nothing outside an fw hub, and cover a harness that does not load repository hooks in every folder of a multi-root workspace.

## Answer contract

The handler returns `{ decision: allow|deny|ask, reason, context, systemMessage, block, blockReason }`. Adapters translate it:

- **context** becomes additional context for the model (for Copilot inside a `<fw-context>` tag);
- **deny** blocks the tool call with the reason the model sees;
- **ask** asks the person to confirm (where the harness supports it; otherwise it is treated as deny with an explanation);
- **block** (stop events) keeps the agent working with `blockReason` as its instruction.

Outside a hub, the launcher and the hooks exit 0 silently, so a user-level hook never disturbs other projects.

## Limits to know

- Hook support differs by harness and version. Copilot's hooks need a trusted workspace and can be switched off with `chat.useHooks`, which an organisation can enforce. A Copilot command hook gets 30 seconds by default; fw keeps each call short and starts slow work (the build watcher) in the background.
- Context can be added only at some events (session start, after a tool call, at subagent start and through the prompt event); fw puts its context there.
- A pre-tool hook that crashes blocks the tool call in Copilot, while a timeout falls through to normal permissions. fw catches its own errors and answers `allow` with a warning rather than blocking work on an engine bug, except for guardrail denials.

## Git hooks

`core.hooksPath` points at `.githooks/` in the hub; `fw link` sets the same in each code repo, where the scripts find the engine through `.fw/repo.json`.

| Hook | Where | Checks |
| --- | --- | --- |
| `pre-commit` | hub | schema and link checks on staged memory files; duplicate IDs; edits to managed framework files (refused unless `FW_ALLOW_MANAGED=1` for a deliberate local patch); token-shaped strings in staged files |
| `commit-msg` | code repo | a requirement tag in the message (warn or block, by policy and `trace.requireTagInCommits`) |
| `pre-push` | both | the full check of the pushed range; in a code repo it also starts the build watcher for the pushed commit |

Skipping a hook with `--no-verify` is possible, and it is visible: `fw audit` and the gate checks still see what is missing.
