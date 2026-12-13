---
name: shared-trace-impact
description: "Use when asked what implements, tests or depends on an item, or what a change would touch: answers from the compiled graph (fw query trace / impact), never from guesses."
license: MIT
---

# Trace and impact

- `fw trace --scan` refreshes code links from trace tags in every code repo and in commit messages.
- `fw query trace <ID> --json`: per criterion, the test cases, design elements and tagged tests; decisions, code locations, latest evidence, published state.
- `fw query impact <ID> --depth 3`: everything within three typed links, plus code files. Use it for change proposals and before reopening an accepted requirement.
- `fw query stale`: test cases older than the requirement they verify.
- Gaps are findings: a criterion with no test case blocks G2, one with no tagged test blocks G3.
Answer with IDs and file:line; say "no link found" rather than inferring one.
