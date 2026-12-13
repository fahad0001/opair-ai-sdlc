---
name: dev-tag-tests
description: "Use when tests exist but are not linked to requirements: adds sub-ID tags to existing tests and sets the automated test ID on the test cases."
license: MIT
---

# Tag existing tests

1. `fw query trace <REQ> --json` shows criteria without tagged tests.
2. Find the tests that already cover them; add the sub-ID to the name or a comment (formats: `dev-write-tests/templates/test-tagging.md`).
3. `fw propose <TC> --set automatedId=<path or test name>` for the matching test case.
4. `fw trace --scan` and check the criteria now show their tests. Do not tag a test that does not actually verify the criterion.
