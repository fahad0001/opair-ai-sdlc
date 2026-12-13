# Preferences

Guardrails say what may not happen. Preferences say how people like work done: "prices use tabular numerals", "prefer small pure functions over classes", "name test files after the component". Agents apply them, can learn them from what people say and correct, and guardrails can lock or forbid them.

## Recording one

```bash
fw prefer "Prices use tabular numerals so columns line up" --category ui-design --scope project
fw prefer "Never use default exports" --category code-style --scope team --strength must
```

Agents record preferences too, through the `shared-record-preference` skill, when a person states one ("we always…", "don't ever…", "I prefer…").

## Scopes

| Scope | Stored in | Shared |
| --- | --- | --- |
| organisation | read-only, from the organisation policy (`preferences.orgDir`) | everyone under that policy |
| project | `memory/knowledge/preferences/<category>.md` | committed with the memory |
| team | `memory/knowledge/preferences/teams/<team>/<category>.md` | committed; applies when the team is selected |
| user | `~/.config/fw/preferences/<category>.md` | personal, never committed |

## Strengths

| Strength | Effect |
| --- | --- |
| `must` | always in the relevant context; when it carries a `check` (for example a regular expression), hooks and gates verify it and report violations. Only a person can set or promote a preference to `must`, because it then acts like a guardrail. |
| `prefer` (`--strength should`) | guidance in the context when relevant |
| `hint` | lower confidence, included only if the context budget has room |
| `candidate` | learned but not yet confirmed; stored, not used |

When two preferences share a key, the order is: organisation must > project must > team must > team prefer > project prefer > user prefer > hints.

## Categories

`code-style`, `naming`, `architecture`, `testing`, `tooling`, `libraries`, `docs`, `git`, `review`, `process`, `communication`, `ui-design`, `motion`, `copy`, `accessibility`, `security`, `performance`, `data`, `other`. Each role sees the categories relevant to it (a developer sees code style, naming, testing, libraries…; the UX prototyper sees UI design, motion, copy, accessibility), within a token budget (`preferences.budgetTokens`, default 600).

## Learning

With `preferences.learning: observe` (the default), fw collects **signals**: a person's corrections to agent output (the same change made again and again), statements in prompts, and, with `fw prefs learn --from repo`, conventions found in the existing code of the current repository. Repeated signals become candidates; `fw prefs learn` turns signals with enough evidence into preferences, and with `autoPromote` a candidate is promoted once it reaches `promoteAt` (default confidence 0.8 with 3 pieces of evidence). Other modes: `explicit` (only stated preferences are recorded) and `off`.

```bash
fw prefs                    # preferences in effect for you and your role
fw prefs --all              # including candidates and retired ones
fw prefs promote <ID>       # candidate → prefer, or prefer → must (a person only)
fw prefs retire <ID> --reason "we moved to the new design system"
```

## Guardrails on preferences

Preferences never weaken safety. fw refuses a preference that amounts to skipping or disabling tests, checks, hooks or type checking; putting secrets in code; force pushing or `--no-verify`; bypassing review, CI or gates; ignoring failures; weakening tests to make them pass; or claiming done without evidence. A preference that names a command the shell policy denies is refused too. Organisations can add their own:

```yaml
# in any policy layer
preferences:
  forbid: ["/\\buse jquery\\b/"]      # patterns no preference may contain
  locked: [security, libraries]       # categories where personal (user-scope) preferences do not apply
  learning: explicit                  # the strictest learning mode across layers wins
```

## Preferences and design

Design preferences feed the design kit: `fw design deal <ID>` ranks visual directions with recorded `ui-design` preferences in mind, and the design lint and render checks report must-strength UI preferences that are broken. See [design and UX](design.md).
