---
applyTo: "**/{test,tests,__tests__,e2e}/**,**/*.{test,spec}.*"
---
Every test that verifies a criterion carries its sub-ID (`REQ-AREA-XXXX.AC2`). Write the test first and see it fail on the base commit. Acceptance tests written by others are not edited to make code pass; record a finding with cause test-gap instead.
