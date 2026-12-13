---
name: override
description: "Record an override for a failing check (a person decides)"
args: "<ID> <gate> [check]"
agent: agent
---

Run `fw check` for "$ARGUMENTS" and show the failing output. Ask the person for the reason, the risk accepted, the expiry and a follow-up, then give them the `fw override` command with those values. Follow skill shared-override.
