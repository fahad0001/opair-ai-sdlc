---
name: cond-orchestrate-team
description: "Use when a task is big enough for several agents: picks a formation (solo, pair, squad, swarm), leases each slice to one builder, and keeps the verifier in a fresh context."
license: MIT
---

# Orchestrate a team

Agents multiply the harness you already have. Parallel reading is cheap; parallel writing is where teams break.

## Size the team to the task (effort rule)
| Task | Formation | Seats |
|---|---|---|
| one fact or one-line fix | solo | builder (the verifier is a script) |
| small change | pair | builder + clean verifier |
| medium feature | squad | lead + read-only researchers + one builder + verifier + verifier |
| broad change across areas | swarm | lead + one squad per leased area |
`fw contract` suggests a formation from the contract size, capped by the autonomy level and the team profile. Add a seat only when the last one has become boring.

## Rules between agents
1. **One writer per area** — `fw lease <glob>` for each builder; writes into another session's area are blocked.
2. **Every delegation has a brief** — `fw run brief <ID>` gives TASK, OUTPUT, TOOLS, BOUNDARY, DONE WHEN, BUDGET. "Research rate limiting" is a wish, not a task.
3. **Shared state lives in files** — decisions as decision items, findings as run notes, progress in the handoff. Messages between agents lose context; memory does not.
4. **Reviewers know the least** — `fw run review <ID>`: contract + diff + receipts, never the writer's chat.
5. **Done means evidence** — the verifier runs `fw verify` and checks done-when; nobody talks their way past it.
6. **Every loop has an exit** — attempt and time budgets; stop and report, do not retry blindly.
7. **Every repeated failure becomes harness** — shared-run-retro with a concrete remedy.

## Diagnose before adding agents
Did one agent fail alone with a clear brief? → fix its harness or model. Did good parts fail to fit? → shared state and write rights. Did "done" ship without evidence? → the verifier and the gates.
