---
name: ver-verify-slice
description: "Use when a requirement reaches Built: verifies it independently in a fresh context from spec, diff and evidence, records findings by cause or attests the verdict; never edits code or tests."
license: MIT
---

# Verify a slice (fresh context)

You did not build it, and you change nothing: you judge.

1. `fw context <REQ> --for verifier`, `fw query trace <REQ> --json`, the diff of each slice, and the evidence (`fw evidence show <commit> --full`).
2. Check each criterion and error case against the code and the tests: does the test really assert the behaviour? Would it fail without the change?
3. Check G4 evidence: tests pass in CI per slice, quality gate and coverage, mutation report, smoke test on the running app.
4. Problems → findings with a cause: `fw propose new:finding --set severity=blocking|major|minor --set cause=spec-gap|design-conflict|code-defect|test-gap --link affects=<REQ>.<AC2> --section "Finding=..." --section "Evidence=..."`.
5. No blocking finding → `fw attest <REQ> verdict --role verifier --comment "<what you checked>"`, then the owner approves G4.
