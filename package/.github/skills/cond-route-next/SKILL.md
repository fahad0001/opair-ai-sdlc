---
name: cond-route-next
description: "Use when deciding who acts next on a requirement, feature or prototype: reads state, gate results and findings, and routes failures back by cause."
license: MIT
---

# Route the next step (conductor)

You do not author spec, design or code. You read and route.

1. `fw status <ID> --json` (state, next gates and their blocking checks) and `fw context <ID> --for conductor` (next step).
2. Route by state: draft → requirements-engineer; specified → architect; designed → developer (one per slice); built → verifier (fresh context); verified → the owner for acceptance after `fw signoff`.
3. Route findings by cause: spec-gap → requirements-engineer, design-conflict → architect, code-defect or test-gap → developer, environment → a person.
4. After two failures of the same gate, recommend the strong variant of the role; after a third, put it in front of a person (`fw queue`).
5. Write the assignment as one line: role, item, slice, what done means, the skill to use.
