---
name: dev-e2e-write-tests
description: "Use in the e2e component: writes end-to-end tests that verify a requirement across slices on the running app, tagged with the criteria they cover."
license: MIT
---

# Write end-to-end tests

1. `fw context <REQ> --for developer --slice e2e`.
2. One scenario per criterion that crosses components; tag it with the sub-IDs.
3. Stable selectors (roles, labels, test IDs), seeded data, no sleeps; screenshots on failure.
4. The e2e slice verifies the requirement end to end; its evidence feeds G4's smoke check.
