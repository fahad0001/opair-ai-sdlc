---
name: dev-implement-slice
description: "Use when writing production code for one requirement slice: smallest change per criterion, tagged tests, red then green, push, then fw check G3."
license: MIT
---

# Implement a slice

1. `fw context <REQ> --for developer --slice <component>`; follow the next step it names.
2. **Red first.** For each untested criterion write the test (skill `dev-write-tests`), run it, see it fail.
3. **Smallest change** that makes it pass within this repo; no drive-by refactors outside the slice.
4. **Tag** tests with the sub-ID (`REQ-AREA-XXXX.AC2`) and commits with the requirement ID.
5. **Prove it** (skill `dev-prove-red-green`), commit in this code repo, push. The build result comes back as a digest at your next step.
6. `fw check G3 <REQ>`. Acceptance tests and the verifier's files are not yours to change; if a test is wrong, record a finding (`cause: test-gap`).
