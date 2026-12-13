---
name: shared-way-of-working
description: "Use when choosing or changing how the team works: document set (IEEE by default, FRS/SRS/SDD/STS, ISO 29148, V-model, lean, or your own), methodology, team shape, topology, or a custom profile."
license: MIT
---

# Define the way of working

The way of working is four profiles composed in `project/fw.config.json` → `way`:

| Kind | Built-in | Decides |
| --- | --- | --- |
| documents | ieee (default), frs-srs-sdd-sts, iso-29148, v-model, lean, canonical, or your own (`fw profile new documents <name> --from ieee`) | which documents are generated from the canonical model, and extra types |
| methodology | kanban, scrum, scrumban, xp, waterfall, shape-up | board columns, WIP, cadence, metrics, iteration items |
| team | solo, single-team, multi-team | roles, who approves which gate, separation of duties, ownership |
| topology | single-repo, hub-and-spokes, monorepo, multi-repo, federated | where memory and code live, trace globs, parent and child hubs |

Steps: `fw profiles <kind>` to list, `fw way` to see the composed result. To customise, add `project/profiles/<kind>/<name>.yaml` with `extends: <built-in>` and only what differs (`remove:` drops inherited types or gates). Gates may only be tightened by overlays. Run `fw doctor` afterwards; existing items keep their IDs.
