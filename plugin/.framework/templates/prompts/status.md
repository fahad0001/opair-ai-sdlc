---
name: status
description: "Project or item status from fw"
args: "[ID]"
agent: agent
---

Run `fw status $ARGUMENTS` (or `fw status` when no ID is given) and summarise in five lines: where things stand, what is blocked and why, what waits for a person (`fw queue`), and the latest build results. Use only fw output.
