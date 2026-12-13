---
name: re-write-requirement
description: "Use when completing a requirement to pass G1: statement, criteria, happy and unhappy flows, error and edge cases (or \"None: reason\"), constraints, risks and open questions."
license: MIT
---

# Write the requirement (to G1)

Sections and sub-IDs (stable, never renumbered):

| Section | Sub-ID | Rule |
| --- | --- | --- |
| Statement | — | one "shall", testable |
| Acceptance criteria | AC1..n | Given / When / Then (skill `re-write-criteria`) |
| Non-acceptance criteria | NAC1..n | what must not happen |
| Happy flows | HF1..n | main path, step by step |
| Unhappy flows | UF1..n | at least one, or "None: <reason>" |
| Error cases | ERR1..n | at least one, or "None: <reason>" |
| Edge cases | EDGE1..n | at least one, or "None: <reason>" |
| Constraints and non-functional needs | — | measurable (ms, %, users) |
| Risks and open questions | — | each with who answers |

Write with `fw propose <REQ> --section "..."`, then `fw check G1 <REQ>` and fix every failing check. Avoid vague words (fast, easy, appropriate). Ask the owner to approve: `fw approve <REQ> G1` is theirs to run.
