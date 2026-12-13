---
name: re-write-criteria
description: "Use when a requirement needs acceptance criteria: writes AC1..n in Given/When/Then, one behaviour each, measurable, covering the statement."
license: MIT
---

# Write acceptance criteria

- One criterion, one observable behaviour: `AC1: Given <context>, when <action>, then <outcome>`.
- Measurable outcomes (values, messages, states), no implementation details.
- Cover the statement fully; add NAC for what must not happen.
- Keep IDs stable: append AC4; mark removals "AC2 (removed: reason)".
- `fw propose <REQ> --section "Acceptance criteria=AC1: Given ...\nAC2: Given ..."`, then `fw check G1 <REQ>`.
