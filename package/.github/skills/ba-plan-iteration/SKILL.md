---
name: ba-plan-iteration
description: "Use when planning work for a sprint, cycle or flow replenishment: picks specified requirements by priority and capacity, respecting the methodology profile and WIP limits."
license: MIT
---

# Plan an iteration or replenish the flow

1. `fw way` shows the methodology: cadence, board columns (lifecycle states), WIP limits, estimation unit.
2. Candidates: `fw query list --type requirement --state specified` sorted by priority; check dependencies (`fw query links <ID>`).
3. Scrum, XP, Shape Up: create the iteration (`fw propose new:iteration --title "Sprint 12" --section "Goal=..." --section "Scope=REQ-..., REQ-..."`) and move it to active after planning (`fw move <ITR-ID> active`). Kanban: pull while a column has room; WIP warnings come from the board.
4. Estimates are fields on the requirement (`--set estimate=5`); never commit more than capacity.
