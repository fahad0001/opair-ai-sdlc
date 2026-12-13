---
name: shared-work-across-repos
description: "Use when work spans the hub and code repos: where to commit what, how code repos link to the hub, and how trace tags connect code to requirements."
license: MIT
---

# Work across repos

- **Hub and spokes.** Memory lives only in the hub; code repos hold `.fw/repo.json` and trace tags. Open the project workspace so the hub's agents, skills and hooks apply everywhere.
- **Commits stay in their own repo.** Code changes are committed in the code repo, memory changes in the hub. Never commit memory into a code repo or code into the hub.
- **Trace tags.** Tag tests and code with sub-IDs (`REQ-AREA-XXXX.AC2`) in test names or comments, and commit messages with the requirement ID; `fw trace --scan` finds them. A code repo commit never writes into the hub.
- **One requirement, several slices.** A slice per code repo; Built and Verified need every slice's evidence.
- **Monorepo:** components are paths (`components.<name>.paths`). **Parent and child hubs:** the parent reads children for cross-project trace; IDs show a node key.
