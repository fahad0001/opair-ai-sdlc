---
name: dev-plan-slice
description: "Use before coding a slice: plans the smallest sequence of changes in this repo that satisfies the criteria in scope, with the tests first."
license: MIT
---

# Plan a slice

1. `fw context <REQ> --for developer --slice <component>`.
2. List the criteria and error cases in this slice; for each, the test to write first and the code to change (files from the pack's Code line).
3. Order: tests that fail first, smallest change per criterion, refactor last.
4. Note risks and decisions you must not make yourself (new dependency, API change): ask or block.
Keep the plan in your working notes; it is not a memory item.
