---
name: re-derive-tests
description: "Use when a requirement needs test cases: derives one test case per criterion and error case (TC-), with steps, expected results, level and slice, linked by verifies to the sub-ID."
license: MIT
---

# Derive test cases

1. `fw query trace <REQ> --json` lists criteria and existing test cases.
2. For each AC and ERR without one: `fw propose new:test --title "<behaviour>" --set level=integration|unit|e2e|manual --set slice=<component> --link verifies=<REQ>.<AC2> --section "Objective=..." --section "Steps=Given ... When ... Then ..." --section "Expected results=..."`.
3. Edge cases get a test where the risk justifies it; say why when not.
4. G2 needs a test case for every criterion and error case: `fw check G2 <REQ>`.
