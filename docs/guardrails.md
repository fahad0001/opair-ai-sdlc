# Guardrails

Out of the box nearly everything is allowed. The framework protects only what it must for its own integrity and your secrets: managed files, the ledger and the cache are written by `fw` only; `.env` is never read by an agent; commands that would print tokens are refused. Everything else (which commands may run, which paths and tools agents may touch, who may approve, how autonomous agents may be, which outside systems may be written to) is for each organisation, team and project to decide, through **policy layers**.

## Layers

Policies merge in this order; later layers add to earlier ones:

| Layer | File | Who owns it |
| --- | --- | --- |
| 1. framework defaults | built in (`lib/policy.mjs`) | the framework |
| 2. presets | `extends: guarded` (or `open`, `strict`, `regulated`) in any layer | the framework |
| 3. organisation | the file in `FW_ORG_POLICY`, or `~/.config/fw/policy.yaml` | your organisation, rolled out to machines |
| 4. federation parent | the parent hub's `project/policy.yaml`, when the child inherits `policy` | the programme or platform |
| 5. project | `project/policy.yaml` in the hub | the project |
| 6. team | `project/teams/<team>/policy.yaml`, chosen by `FW_TEAM` or `team` in the config | the team |
| 7. local | `project/policy.local.yaml` (gitignored) | one person |

### Merging rules

- **Lists that restrict** (`deny`, `ask`, `readonly`, `readDeny`, `forbid`, `requireProposal`, `redact`, `humansOnly`) are **unioned**: a later layer can add entries but never remove an earlier layer's.
- **Booleans and limits** take the later value, unless the key is **locked**.
- **`enforce: [key, …]`** locks keys: later layers may only make them stricter. For example an organisation that enforces `approvals.separationOfDuties` keeps it on whatever a project says; an enforced `autonomy.max: A2` can be lowered to A1 but not raised to A3. Strictness is defined per key (a smaller autonomy level, `dryRunOnly: true`, `allowWrite: false`, `overrides.allowed: false`, `requireEvidence: true`, `dashboard.actions: false`, a stricter memory edit mode, …).

`fw policy` prints the effective guardrails and which layer set each one; `fw policy check --kind shell --command "git push --force" --role developer` explains a single decision.

## Presets

| Preset | Adds |
| --- | --- |
| `open` | nothing beyond the framework defaults (the default for new hubs) |
| `guarded` | denies destructive and unreviewable commands (`rm -rf /`, force pushes, `--no-verify`, piping curl into a shell); asks before pushes, publishing packages and infrastructure changes; protects key files; an unregistered agent session may not write; overrides need evidence and expire after 30 days; separation of duties; secrets are refused in memory |
| `strict` | guarded, plus confirmation for commits and dependency installs, overrides expire after 14 days and some checks may not be overridden, people approve G1, G4, G5 and feature sign-off, autonomy at most A2 |
| `regulated` | strict, plus memory changes only through `fw propose` (no direct edits even with a lock), people approve every gate, overrides expire after 7 days, autonomy at most A1, an example redaction pattern (US social security numbers), and those settings locked with `enforce` |

Start a project with `extends: guarded` in `project/policy.yaml`, or roll an organisation layer out to everyone (see `examples/policies/org-baseline.yaml`).

## What you can limit

| Key | Effect |
| --- | --- |
| `shell.deny`, `shell.ask`, `shell.allow` | command patterns (globs like `git push --force*`, or `/regex/`) refused, confirmed by a person, or explicitly allowed |
| `paths.deny`, `paths.ask`, `paths.readonly`, `paths.readDeny` | file globs agents may not touch, need confirmation for, may read but not write, or may not even read |
| `tools.deny`, `tools.ask` | tool names or kinds (`write`, `web`, `mcp:<server>`, …) |
| `network.allow`, `network.deny` | domains for web fetch tools |
| `mcp.allow`, `mcp.deny` | MCP servers agents may use |
| `roles.<role>` | per-role scope: `tools`, `paths`, `write` (allowed write globs), `memoryTypes` (types it may change through `fw propose`), `requirementFields`, `memory` (edit mode) |
| `memory.directEdits` | `propose` (default: agents change memory only through `fw propose`), `lock` (direct file edits while holding the item's lock, adopted by the post-tool hook) or `deny` |
| `memory.requireProposal` | roles whose changes always become reviewed proposals |
| `approvals.separationOfDuties` | the author of an item may not approve its gates |
| `approvals.humansOnly` | gates that only a person may approve (`"*"` for all) |
| `overrides.allowed`, `forbid`, `requireRole`, `requireEvidence`, `expiresDays` | whether and how gates can be overridden |
| `autonomy.max` | the highest autonomy level (A0–A3) any run may use |
| `models.allow`, `models.deny` | models that may appear in generated agent files |
| `connectors.allow`, `deny`, `dryRunOnly`, `allowWrite` | which connectors may run, and whether they may write to outside systems |
| `runtime.cli`, `runtime.sdk`, `runtime.mcp`, `runtime.allow`, `runtime.deny` | whether agents may run through agent CLIs, agent SDKs and the MCP server, and which ones (`cli:claude`, `sdk:*`); see [CLI, SDK and MCP](sdk.md#switching-off) |
| `checks.scripts`, `checks.timeoutSec` | whether `script` gate checks may run, and their time limit |
| `data.redact`, `data.blockSecretsInMemory` | extra regular expressions to redact from prompts, the ledger and receipts; refuse memory writes that look like secrets |
| `session.releaseLocksOnEnd` | release a session's locks when it ends |
| `dashboard.allowRemote`, `dashboard.actions` | allow binding the dashboard beyond localhost; allow actions (approve, move) from it |

## Where guardrails are enforced

- **Pre-tool hook**, on every tool call of every agent: shell, paths, tools, network, MCP, role scopes, memory edit mode, run contract scope. Refusals are recorded as `policy.deny` and `policy.ask` events.
- **The engine**, on every command, whoever runs it: role memory types in `fw propose`, approvals and overrides, autonomy level, connector writes, model lists in generated files, secrets in memory.
- **Git hooks**: managed files, tokens in staged files, memory validity, tags.
- **The dashboard**: binding and actions.

Hooks can be disabled by a harness setting, so anything that must hold no matter what is also checked by the engine and the git hooks.

## Rolling out an organisation layer

1. Write the organisation policy (start from `examples/policies/org-baseline.yaml`) and keep it in a repository your organisation controls.
2. On managed machines set `FW_ORG_POLICY` to its path, or place it at `~/.config/fw/policy.yaml`.
3. Lock what must not be loosened with `enforce:`.
4. If you run your own plugin marketplace, ship the policy beside it and document the variable in your onboarding.

Teams and projects then add their own layers on top; `fw policy` always shows the whole stack.

## Unknown sessions

A session with no registered framework role (someone using plain agent mode in the hub) gets `roles.unknown`. It is open in the `open` preset and read-only in `guarded`, `strict` and `regulated`, so an unconfigured agent cannot change files where a team has chosen protection.
