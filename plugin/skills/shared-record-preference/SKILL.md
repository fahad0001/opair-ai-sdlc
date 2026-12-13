---
name: shared-record-preference
description: "Use when a person states a lasting preference (\"always\", \"never\", \"we prefer\") or corrects your output the same way twice: records it with fw prefer, within the guardrails."
license: MIT
---

# Record a preference

**Is it lasting?** "From now on…", "we always…", "never…", "I prefer…", or the same correction twice. A one-off instruction for this task is not a preference.

```
fw prefer <ID>
```
- **Precedence**: policy > project/org "must" > team > project > personal > hints. A personal preference never overrides a project convention; conflicts are reported.
- **Guardrails** refuse preferences that weaken safety (skip tests, bypass review, commit secrets, force push, disable checks) and personal preferences in categories the policy locks.
- **Must** = guardrail: checked after every edit and by gates. Ask the person to promote it (`fw prefs promote <id>`).
- Confirm what you recorded in one line; mention conflicts.
