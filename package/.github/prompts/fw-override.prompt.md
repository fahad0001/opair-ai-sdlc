---
description: Record an override for a failing check (a person decides)
agent: agent
argument-hint: <ID> <gate> [check]
---

Run `fw check` for "${input:args}" and show the failing output. Ask the person for the reason, the risk accepted, the expiry and a follow-up, then give them the `fw override` command with those values. Follow skill shared-override.
