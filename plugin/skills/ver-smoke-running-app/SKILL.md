---
name: ver-smoke-running-app
description: "Use for G4 smoke evidence: starts or opens the running app, walks the requirement's happy flow and one error case, and records the result with screenshots."
license: MIT
---

# Smoke test the running app

1. Start the app (or open the deployed preview) the way the repo documents it.
2. Walk HF1 and the most important ERR case; capture screenshots.
3. Record: `fw evidence add <REQ> --type e2e-smoke --result pass|fail --ref <screenshot or report path> --summary "<what was walked>"`.
A smoke test that cannot run (no environment) is a finding with `cause: environment`, not a pass.
