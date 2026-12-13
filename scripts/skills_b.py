from skills_a import S, sk

sk('ba-kickoff-feature', 'Use when a new feature starts: writes the feature brief (objective, scope in and out, stakeholders, success measures, owner) and takes it to Feature ready.', '''
# Kick off a feature

1. `fw context <FEAT-ID> --for business-analyst` (or create it: `fw propose new:feature --title "..." --set owner=<person>`).
2. Fill **Objective** (outcome, for whom, how success is measured), **Scope** ("In scope: ... / Out of scope: ..."), **Stakeholders**, **Success measures**. Use the stakeholders' words; mark unknowns as open questions, never invent them.
3. Record IDs in other tools as aliases (`--set 'aliases={"tracker":"ABC-12"}'`).
4. `fw check feature-ready <FEAT-ID>`; the owner approves (`fw approve <FEAT-ID> feature-ready`).
5. Hand over to the requirements engineer with the list of needs to turn into requirements.
''', ['Start the new wishlist feature', 'Write the feature brief for multi-currency checkout', 'Is the export feature ready for requirements?', 'Capture scope for the reporting feature', 'Kick off feature FEAT-SHOP-E37S'])

sk('ba-elicit-needs', 'Use when stakeholder input (notes, interviews, tickets, emails) must become clear needs and open questions for a feature, before requirements are written.', '''
# Elicit needs

1. Read the input; list each need as "who needs what, so that what", with its source.
2. Separate needs from solutions; keep solutions as constraints or ideas.
3. List conflicts and open questions explicitly, each with who can answer.
4. Store needs in the feature (Objective, Scope, Stakeholders) or as knowledge cards for context (`fw propose new:knowledge --set kind=context`).
5. Never fill a gap with an assumption; ask, or record it as an open question.
''', ['Turn these meeting notes into needs', 'What do the stakeholders actually want from the dashboard?', 'Extract needs from these support tickets', 'List the open questions for the billing feature', 'Interview summary attached, what are the requirements candidates?'])

sk('ba-report-status', 'Use when someone asks for status: builds a short report from dashboard data (states, slices, gates, overrides, build results, risks), with IDs and no guessing.', '''
# Report status

1. `fw status --json`, `fw queue`, `fw report models` and, per feature, `fw query list --type requirement --linked-to <FEAT-ID>`.
2. Report: progress by state and slice; blocked items with the blocking check; open overrides with expiry; latest build and quality results; decisions waiting for people.
3. Numbers come from fw output only. Link the dashboard view instead of pasting long tables.
''', ['Give me a status update for the checkout feature', 'What is blocked right now?', 'Weekly report for the stakeholders', 'Which overrides expire this week?', 'How far along is the checkout work?'])

sk('ba-draft-signoff', 'Use when a feature or requirement is ready for acceptance: generates the sign-off pack (gates, approvals, overrides, evidence) and drafts the sign-off section for the owner.', '''
# Draft the sign-off

1. `fw signoff <FEAT-ID or REQ-ID>` writes `memory/baselines/signoff/<ID>.md` (committed with the memory) and records it as evidence.
2. Check: every requirement verified, overrides named with risk and expiry, projections published with no drift.
3. Draft the feature's **Sign-off** section (`fw propose <FEAT-ID> --section "Sign-off=..."`) and ask the owner to approve G5 or feature-signoff. The owner decides; you never approve.
''', ['Prepare the sign-off for the checkout feature', 'Generate the acceptance pack for REQ-SHOP-PN6T', 'Is the feature ready to be signed off?', 'Draft the sign-off section', 'What still blocks acceptance?'])

sk('ba-plan-iteration', 'Use when planning work for a sprint, cycle or flow replenishment: picks specified requirements by priority and capacity, respecting the methodology profile and WIP limits.', '''
# Plan an iteration or replenish the flow

1. `fw way` shows the methodology: cadence, board columns (lifecycle states), WIP limits, estimation unit.
2. Candidates: `fw query list --type requirement --state specified` sorted by priority; check dependencies (`fw query links <ID>`).
3. Scrum, XP, Shape Up: create the iteration (`fw propose new:iteration --title "Sprint 12" --section "Goal=..." --section "Scope=REQ-..., REQ-..."`) and move it to active after planning (`fw move <ITR-ID> active`). Kanban: pull while a column has room; WIP warnings come from the board.
4. Estimates are fields on the requirement (`--set estimate=5`); never commit more than capacity.
''', ['Plan the next sprint', 'What should we pull into development next?', 'Replenish the kanban board', 'Pick work for the six-week cycle', 'Do we have capacity for REQ-SHOP-PN6T this sprint?'])

sk('re-elicit-requirement', 'Use when a need, feature scope or prototype behaviour must become one well-formed requirement: one statement, rationale, source and owner.', '''
# Elicit a requirement

1. One requirement states one thing: "[When <condition>,] the <system> shall <response>". Split compound needs.
2. Record the rationale and the source (person, document, prototype claim).
3. Create it under its feature: `fw propose new:requirement --title "..." --set feature=<FEAT> --link refines=<FEAT> --set 'owner={"human":"<named person>"}' --set priority=P2 --set verification=test`.
4. Set `slices` to the code repos that will implement it (e.g. `[frontend, backend]`).
5. Continue with criteria (skill `re-write-criteria`).
''', ['Turn this need into a requirement', 'Write the requirement for showing an empty state', 'Split this paragraph into separate requirements', 'Create a requirement from prototype claim CLM2', 'Who owns this requirement and which repos implement it?'])

sk('re-write-requirement', 'Use when completing a requirement to pass G1: statement, criteria, happy and unhappy flows, error and edge cases (or "None: reason"), constraints, risks and open questions.', '''
# Write the requirement (to G1)

Sections and sub-IDs (stable, never renumbered):

| Section | Sub-ID | Rule |
| --- | --- | --- |
| Statement | — | one "shall", testable |
| Acceptance criteria | AC1..n | Given / When / Then (skill `re-write-criteria`) |
| Non-acceptance criteria | NAC1..n | what must not happen |
| Happy flows | HF1..n | main path, step by step |
| Unhappy flows | UF1..n | at least one, or "None: <reason>" |
| Error cases | ERR1..n | at least one, or "None: <reason>" |
| Edge cases | EDGE1..n | at least one, or "None: <reason>" |
| Constraints and non-functional needs | — | measurable (ms, %, users) |
| Risks and open questions | — | each with who answers |

Write with `fw propose <REQ> --section "..."`, then `fw check G1 <REQ>` and fix every failing check. Avoid vague words (fast, easy, appropriate). Ask the owner to approve: `fw approve <REQ> G1` is theirs to run.
''', ['Finish REQ-SHOP-PN6T so it passes G1', 'Add the error and edge cases to this requirement', 'Why does G1 fail on my requirement?', 'Write unhappy flows for the login requirement', 'Is this requirement ready for review?'])

sk('re-write-criteria', 'Use when a requirement needs acceptance criteria: writes AC1..n in Given/When/Then, one behaviour each, measurable, covering the statement.', '''
# Write acceptance criteria

- One criterion, one observable behaviour: `AC1: Given <context>, when <action>, then <outcome>`.
- Measurable outcomes (values, messages, states), no implementation details.
- Cover the statement fully; add NAC for what must not happen.
- Keep IDs stable: append AC4; mark removals "AC2 (removed: reason)".
- `fw propose <REQ> --section "Acceptance criteria=AC1: Given ...\\nAC2: Given ..."`, then `fw check G1 <REQ>`.
''', ['Write acceptance criteria for REQ-SHOP-PN6T', 'Turn this statement into Given/When/Then criteria', 'The criteria are vague, sharpen them', 'Add a criterion for the empty-cart case', 'Which criteria are missing for this requirement?'])

sk('re-derive-tests', 'Use when a requirement needs test cases: derives one test case per criterion and error case (TC-), with steps, expected results, level and slice, linked by verifies to the sub-ID.', '''
# Derive test cases

1. `fw query trace <REQ> --json` lists criteria and existing test cases.
2. For each AC and ERR without one: `fw propose new:test --title "<behaviour>" --set level=integration|unit|e2e|manual --set slice=<component> --link verifies=<REQ>.<AC2> --section "Objective=..." --section "Steps=Given ... When ... Then ..." --section "Expected results=..."`.
3. Edge cases get a test where the risk justifies it; say why when not.
4. G2 needs a test case for every criterion and error case: `fw check G2 <REQ>`.
''', ['Derive test cases for REQ-SHOP-PN6T', 'Which criteria have no test case yet?', 'Write the test specification for the checkout requirements', 'Add an e2e test case for the checkout flow', 'Create test cases for the error cases'])

sk('re-import-requirements', 'Use when requirements exist in another tool or document (ALM, tracker, Word, CSV, wiki): imports them through a connector or importer, keeping their IDs as aliases.', '''
# Import requirements

1. From a document folder or export: `fw consolidate import <folder|file.csv> --as <label> --importer frontmatter|csv --map map.yaml`, then `match`, `merge`, `report`, `apply` (skill `shared-consolidate`, a person runs it).
2. From a connected tool: `fw pull <deliverable>` brings back states and IDs of what was published; for a first import use the tool's export and the importer.
3. Every imported item keeps the original ID as an alias, so references in the tool still resolve (`fw query aliases <ID>`).
4. Run `fw check G1` on imported requirements: imports are drafts until they pass.
''', ['Import the requirements from our ALM export', 'Bring the CSV of requirements into memory', 'Map the old document IDs to the new requirement IDs', 'Load requirements written in Markdown files', 'Compare memory with what is in the document system'])

sk('re-extract-claims', 'Use when a prototype declares claims: turns each claim into criteria, flows or error cases of a requirement, or rejects it with a reason; G1 refuses while claims are open.', '''
# Extract prototype claims

1. `fw show <PROTO> --section Claims` lists CLM1..n.
2. For each claim: add it to a requirement (criterion, flow or error case) and link `derives-from: <PROTO>.<CLMn>` (`fw propose <REQ> --link derives-from=<PROTO>.CLM2`), or mark it in the prototype as `CLM3 rejected: <reason>` (the UX prototyper or a person edits the prototype).
3. `fw check G1 <REQ>` shows any claim still open.
''', ['Extract requirements from PROTO-SHOP-2KDM', 'Which prototype claims are not covered yet?', 'Turn the designer claims into criteria', 'Reject claim CLM4, it is out of scope', 'Why does G1 say claims are unresolved?'])

sk('re-review-requirements', 'Use when reviewing requirements for quality before G1 or after import: ambiguity, testability, completeness, conflicts and duplicates, with findings as IDs.', '''
# Review requirements

Check each requirement for: one statement; measurable criteria; flows and cases present; no vague terms; no conflict with accepted decisions (`fw query links`); no duplicate (`fw search "<title words>"`); a named human owner.
Record problems as findings (`fw propose new:finding --set severity=major --set cause=spec-gap --link affects=<REQ> --section "Finding=..." --section "Evidence=..."`) or fix them directly if you own the requirement.
''', ['Review the requirements of the checkout feature', 'Are these requirements testable?', 'Find duplicate or conflicting requirements', 'Quality check before G1', 'Review the imported requirements'])
