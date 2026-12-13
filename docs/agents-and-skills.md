# Agents and skills

## The roles

| Agent | Tier | Does | Never does | Exit gate | Subagents |
| --- | --- | --- | --- | --- | --- |
| **conductor** | light | Reads state, gate results and findings; picks the next agent; routes verifier findings back by cause; runs autonomous flows within the contract | Writes specs or code | — | researcher, log-reader, tracker-writer |
| **business-analyst** | standard | Turns stakeholder input into features with objective, scope and success measures; reports status; drafts sign-off packs | Writes requirements | feature-ready | researcher, tracker-writer |
| **requirements-engineer** | standard | Writes requirements with criteria, unhappy flows, error and edge cases; extracts prototype claims; derives draft test cases; imports and consolidates requirements | Designs or codes | G1 | researcher |
| **architect** | strong | Decides design impact; records decisions and design elements per component; refines test cases; configures checkable rules | Codes features | G2 | researcher |
| **developer** | standard | Implements one requirement slice in its code repo with tagged tests, red then green; acts on build digests | Edits requirements, decisions or tests' expectations | G3 | log-reader, lint-fixer, test-tagger |
| **verifier** | strong | Verifies a built requirement independently, in a fresh context, from the spec, the diff and the evidence; records findings with a cause; gives the verdict | Fixes what it reviews | G4 | log-reader, design-critic |
| **ux-prototyper** | standard | Builds prototypes with the product's design system and rules; declares claims; sets the visual direction; incubates kept code | Changes requirements | prototype-ready | design-critic, lint-fixer |

**Strong variants** (`business-analyst-strong`, `requirements-engineer-strong`, `developer-strong`, `ux-prototyper-strong`) have the same instructions on the strong tier. The engine recommends them after `models.escalateAfterFailures` failed checks in a row (default 2); the conductor or the person switches.

**Helpers** run on the light tier with narrow tools, only as subagents (hidden from the picker):

| Helper | Does | Tools |
| --- | --- | --- |
| log-reader | reads a long build or test log, returns the failing step, the first error and the files, in at most 20 lines | read |
| lint-fixer | fixes lint, format and type-check findings in the caller's files without changing behaviour | read, edit, run |
| test-tagger | adds criterion sub-ID tags to existing tests and sets automated test IDs, only where the test truly verifies the criterion | read, edit, run |
| tracker-writer | writes short tracker texts (story summaries, subtask descriptions, comments) for review | read, run |
| learning-extractor | turns retro output and failure records into learning cards | read, run |
| researcher | explores code, docs or memory in a fresh context and returns a cited digest | read, search, run |
| design-critic | reviews UI in a fresh context with the design lint and render checks | read, search, run |

### Write scopes

Each role's policy (`roles.<role>` in the default policy, changeable in yours) says which memory types it may change through `fw propose` and which paths its file tools may touch. For example the developer may write code, tests and `test`, `knowledge` and `learning` items, and may not touch `memory/**`, `project/**` or `prototypes/**` with file tools. The pre-tool hook enforces the path rules; `fw propose` enforces the memory types. An unknown role (no `--role` and nothing registered for the session) is unrestricted in the open preset and read-only in the guarded, strict and regulated presets.

## Model tiers

Agents name a tier, not a model. `project/fw.config.json` maps tiers to models per harness:

```json
"models": {
  "tiers": {
    "light":    { "copilot": ["Claude Haiku 5.5 (copilot)", "GPT-6.1 Luna (copilot)"],  "claude": ["haiku"],  "opencode": [], "codex": [] },
    "standard": { "copilot": ["Claude Sonnet 5.5 (copilot)", "GPT-6.1 Terra (copilot)"], "claude": ["sonnet"], "opencode": [], "codex": [] },
    "strong":   { "copilot": ["Claude Opus 5.5 (copilot)", "GPT-6.1 Sol (copilot)"],     "claude": ["opus"],   "opencode": [], "codex": [] }
  },
  "policy": { "light": "required", "standard": "required", "strong": "preferred" },
  "escalateAfterFailures": 2,
  "contextBudget": { "developer": 4000, "verifier": 6000, "default": 3000 }
}
```

- For Copilot the list becomes the agent's `model` list (first available wins) and `model-policy: required` keeps cheaper agents from silently running on an expensive model; `preferred` lets strong agents fall back.
- For Claude Code the first entry becomes `model:` (aliases `haiku`, `sonnet`, `opus` or a full model ID).
- OpenCode and Codex lists are empty by default: those harnesses then use the model you selected. Fill them in with your provider's model IDs.
- Guardrails can restrict models (`models.allow`, `models.deny`); generated files only name allowed models.
- `fw report models` shows runs per role and tier, first-pass gate rate and escalations, so you can move a role down a tier when it passes reliably.

Change tiers, then run `fw install` inside the hub to regenerate the agent files.

## Skills

60 skills in eight packs: `shared-*` (every role), `cond-*`, `ba-*`, `re-*`, `arch-*`, `dev-*`, `ver-*`, `ux-*`. The full list with descriptions and the agents that use each is in [skills](skills.md).

A skill is a folder:

```text
dev-implement-slice/
  SKILL.md          front-matter (name, description, license) and the procedure
  references/       optional: longer material loaded only when the procedure points to it
  templates/        optional: files to copy
```

- The description starts with **"Use when …"**, because harnesses load a skill only when its description matches the task. Short, specific descriptions are what keep context small.
- Skills marked `disable-model-invocation: true` (`shared-onboard`, `shared-publish`, `shared-override`, `shared-consolidate`) never load on their own; a person starts them by name, as a slash command. They change outside systems or bypass checks, so a model should not decide to run them.
- Skills call `fw` commands for everything that reads or changes memory, so the engine checks every step.

### Where each harness reads skills

| Harness | Folders it reads | What `fw install` writes |
| --- | --- | --- |
| GitHub Copilot (VS Code, CLI) | `.github/skills`, `.claude/skills`, `.agents/skills` | `.github/skills` |
| Claude Code | `.claude/skills` | `.claude/skills` |
| OpenCode | `.opencode/skills`, `.claude/skills`, `.agents/skills` | `.agents/skills` (or `.claude/skills` when Claude Code is also installed) |
| Codex | `.agents/skills` | `.agents/skills` |

`fw install` picks the smallest set of folders that covers the chosen harnesses, so no harness sees a skill twice.

### Routing: the next step and its skill

`workflows/routing.yaml` maps (role, type, state, condition) to the next step and the skill for it. Conditions are computed by the engine: `no-criteria`, `flows-missing`, `claims-open`, `design-impact-unset`, `tests-missing`, `untested-in-code`, `build-failed`, `build-running`, `quality-failed`, `mutation-missing`, `findings-open`, `gate-ready`, `always`. Every context pack ends with the first matching rule, for example:

```text
Next step: write tests for AC3 and ERR2 · skill dev-write-tests
```

A light model follows the pointer instead of choosing among 60 skills. The conductor uses the same table to decide who works next, and routes verifier findings back to the role that matches their cause (spec gap → requirements engineer, design conflict → architect, code defect → developer).

### Routing tests

Each skill has five prompts in `tests/skill-routing/<skill>.yaml` that should make a light model pick it. To test:

```bash
fw routing > prompts.json            # the 300 prompts, numbered
# give them to the light-tier agent: "for each prompt, name the one skill you would load"
fw routing --check answers.json      # passes when at least 4 of 5 prompts per skill pick the right skill
```

Run it whenever you change a skill description, and before a release; `npm run check` verifies that every skill has its five prompts.

## Instructions and prompts

- `AGENTS.md` (read by every harness; `CLAUDE.md` imports it) holds the short rules every agent follows: use `fw` for memory, tag code and tests with sub-IDs, never print tokens, stop at gates.
- `.github/copilot-instructions.md` adds Copilot-specific notes, and `.github/instructions/fw-*.instructions.md` apply by path: memory files, code, tests, prototypes and UI.
- Prompts (`/fw-status`, `/fw-next`, `/fw-check`, `/fw-approve`, `/fw-publish-preview`, `/fw-override`, `/fw-evidence`, `/fw-signoff`, `/fw-queue`, `/fw-trace`, `/fw-retro`, `/fw-onboard`, `/fw-prefer`, `/fw-routing-test`) are generated as Copilot prompt files, Claude Code and OpenCode commands, and Codex prompts.

## Customising without forking

- **Overlays.** A file at `project/overlays/<path of a managed Markdown file>` (for example `project/overlays/.github/agents/developer.agent.md` or `project/overlays/AGENTS.md`) is appended to that file in a marked block on every `fw install` and `fw upgrade`, and is part of the lock, so `fw doctor` stays clean. `project/overlays/routing.yaml` adds routing rules that are tried before the framework's. `fw doctor` reports managed files edited in place and suggests moving the edit into an overlay; `fw upgrade` merges such edits three ways when it can.
- **Your own skills and agents** go in the harness folders under names that are not the framework's (the framework's skills start with a pack prefix: `shared-`, `cond-`, `ba-`, `re-`, `arch-`, `dev-`, `ver-`, `ux-`). Files not listed in `.framework/framework.lock` are never touched by an upgrade.
- **Regenerate** after changing model tiers, harnesses or overlays: run `fw install` inside the hub. With the hub's own engine it only regenerates agents, prompts and hooks, reapplies overlays and rewrites the lock.
- **`fw upstream`** bundles framework-scoped learnings and overlay patches for the framework maintainers, when something you changed should be in the framework itself.
