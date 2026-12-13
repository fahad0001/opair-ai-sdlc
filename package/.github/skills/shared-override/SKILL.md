---
name: shared-override
description: "Use only when a person decides to continue without a passing check: records the override with reason, risk, expiry, follow-up and the failing output."
license: MIT
disable-model-invocation: true
---

# Override a check (slash command only)

A person can continue without approval or a passing check, but never invisibly.

1. `fw check <gate> <ID>` and copy the failing check's output.
2. `fw override <ID> <gate> <check|*> --reason "<why it is acceptable>" --risk "<what could go wrong>" --expires 14d --follow-up "<item or task that removes the need>"`.
3. The override shows in the dashboard and the sign-off pack. When it expires the gate reopens; G5 refuses expired overrides.
Agents never override on their own, and unattended runs never override: they queue the decision (`fw queue`).
