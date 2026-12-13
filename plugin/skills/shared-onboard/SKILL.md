---
name: shared-onboard
description: "Use when setting up the framework for a project or a new person: runs fw install and fw init, links the code repos, fills tokens, and checks everything with fw doctor."
license: MIT
disable-model-invocation: true
---

# Onboard a project or a person

**New project (once):**
1. Create or open the spec repo (the hub). From the framework repo: `node <framework>/package/.framework/fw.mjs install --target . --harness copilot` (add claude, opencode, codex as needed).
2. `fw init` asks once for the project key and name, document set, methodology, team shape, topology, code repos (component=folder), harnesses and the owner. It writes `project/fw.config.json`, the memory skeleton, the workspace file and `.env.example`.
3. In each code repo: `fw link <path to hub> --component <name> --test "<test command>"`.
4. Configure evidence sources, deliverables and connectors (skill `shared-connect-tool`), then `fw doctor` until every check is green.

**New person:** clone the hub and the code repos side by side, open `<key>.code-workspace`, copy `.env.example` to `.env` and fill your own tokens, run `fw doctor`.

Report what `fw doctor` still flags; never invent settings a person did not give (base URLs, project IDs, tokens).
