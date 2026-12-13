---
name: re-review-requirements
description: "Use when reviewing requirements for quality before G1 or after import: ambiguity, testability, completeness, conflicts and duplicates, with findings as IDs."
license: MIT
---

# Review requirements

Check each requirement for: one statement; measurable criteria; flows and cases present; no vague terms; no conflict with accepted decisions (`fw query links`); no duplicate (`fw search "<title words>"`); a named human owner.
Record problems as findings (`fw propose new:finding --set severity=major --set cause=spec-gap --link affects=<REQ> --section "Finding=..." --section "Evidence=..."`) or fix them directly if you own the requirement.
