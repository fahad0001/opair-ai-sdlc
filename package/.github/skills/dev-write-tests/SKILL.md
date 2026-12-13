---
name: dev-write-tests
description: "Use when a criterion or error case of the current requirement has no tagged test: writes the test, tags it with the criterion ID and shows it failing before the fix."
license: MIT
---

# Write tests

1. `fw context <REQ> --for developer --untested` lists the untested criteria.
2. Follow the repo's test conventions (`templates/test-tagging.md` in the skill folder for tag formats).
3. Put the sub-ID in the test name or a comment: `it('shows the empty state [REQ-AREA-XXXX.AC1]', ...)`.
4. Run the new test, confirm it fails for the right reason, and continue with the implementation.
