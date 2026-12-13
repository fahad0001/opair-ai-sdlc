---
name: arch-audit-codebase
description: "Use when assessing a code repo against the architecture: structure, dependencies, layering, rule violations, hot spots; findings become rules, decisions or findings with evidence."
license: MIT
---

# Audit a codebase

1. Map structure and dependencies with read-only tools (or the `researcher` helper for large repos).
2. Compare with rules (`fw query list --type rule`) and accepted decisions.
3. Record: checkable constraints as rules (skill `arch-configure-rules`), choices as decisions, violations as findings (`cause: design-conflict`) with file:line evidence.
4. Summarise risks and the three changes that would help most.
