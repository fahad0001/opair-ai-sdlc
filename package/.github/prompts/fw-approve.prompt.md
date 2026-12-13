---
description: Approve a gate (a person runs this)
agent: agent
argument-hint: <ID> <gate>
---

Show the gate result with `fw check` for the item and gate in "${input:args}". If every check passes, tell the person the exact command to approve: `fw approve <ID> <gate>`. Agents never approve on a person's behalf.
