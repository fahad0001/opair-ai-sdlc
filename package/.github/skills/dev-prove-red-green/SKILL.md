---
name: dev-prove-red-green
description: "Use before claiming a slice is done: proves the new tests fail on the base commit and pass on the head, and records that as red-green evidence; done means proven, not said."
license: MIT
---

# Prove it: red then green

1. Run the new tagged tests on the base commit (`git stash` or a worktree of the base) and keep the failing output.
2. Run them on your head commit and keep the passing output.
3. Record: `fw evidence add <REQ> --type red-green --result pass --slice <component> --commit <sha> --summary "N new tests fail on <base>, pass on <head>"`.
4. In an autonomous run, `fw verify <REQ>` writes a signed receipt instead; the stop hook refuses "done" without a passing receipt.
A test that passes on the base proves nothing: rewrite it until it captures the change.
