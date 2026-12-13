---
name: ver-review-pr
description: "Use when reviewing a pull request: checks the change against the requirements it claims, the rules and the tests, and posts findings with file:line; LLM review adds findings but never opens a gate."
license: MIT
---

# Review a pull request

1. `fw pr-summary --base <target branch>` lists the requirements and gate status for the change.
2. For each claimed criterion: is it implemented, tested and tagged? Anything outside the slice?
3. Rules and decisions: `fw query list --type rule`; security, error handling, performance at boundaries.
4. Findings with file:line and a cause; style nits only when a rule says so. Checks decide pass or fail; your review adds findings.
