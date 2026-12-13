---
name: dev-fix-from-digest
description: "Use when a build digest, failing check or finding reports a problem: reads the digest, reproduces the first error, fixes the cause, and pushes again."
license: MIT
---

# Fix from the digest

1. `fw evidence show <commit>` (add `--full` for failing tests and the log excerpt). The digest maps failing tests to requirement IDs.
2. Reproduce the first error locally; fix the cause, not the symptom. Quality gate failures name the condition (coverage on new code, new issues with file:line).
3. Findings routed to you (`cause: code-defect` or `test-gap`): fix, then resolve them with the evidence (`fw move <VER> resolved`).
4. Push; the watcher brings the next digest. If the same failure repeats with no new information, stop and say what is missing.
