---
name: ba-kickoff-feature
description: "Use when a new feature starts: writes the feature brief (objective, scope in and out, stakeholders, success measures, owner) and takes it to Feature ready."
license: MIT
---

# Kick off a feature

1. `fw context <FEAT-ID> --for business-analyst` (or create it: `fw propose new:feature --title "..." --set owner=<person>`).
2. Fill **Objective** (outcome, for whom, how success is measured), **Scope** ("In scope: ... / Out of scope: ..."), **Stakeholders**, **Success measures**. Use the stakeholders' words; mark unknowns as open questions, never invent them.
3. Record IDs in other tools as aliases (`--set 'aliases={"tracker":"ABC-12"}'`).
4. `fw check feature-ready <FEAT-ID>`; the owner approves (`fw approve <FEAT-ID> feature-ready`).
5. Hand over to the requirements engineer with the list of needs to turn into requirements.
