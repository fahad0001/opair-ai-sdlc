---
name: ba-report-status
description: "Use when someone asks for status: builds a short report from dashboard data (states, slices, gates, overrides, build results, risks), with IDs and no guessing."
license: MIT
---

# Report status

1. `fw status --json`, `fw queue`, `fw report models` and, per feature, `fw query list --type requirement --linked-to <FEAT-ID>`.
2. Report: progress by state and slice; blocked items with the blocking check; open overrides with expiry; latest build and quality results; decisions waiting for people.
3. Numbers come from fw output only. Link the dashboard view instead of pasting long tables.
