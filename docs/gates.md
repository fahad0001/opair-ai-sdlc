# Gates

A gate guards a lifecycle transition. It is a list of **checks** that the engine evaluates deterministically, plus the **approvals** it needs. `fw move <ID> <state>` runs the gate of that transition and refuses while a check with error severity fails, unless that check carries a valid override. `fw check <gate> <ID>` runs a gate without moving anything.

## The requirement lifecycle

```text
draft ──G1──▶ specified ──G2──▶ designed ──G3──▶ built ──G4──▶ verified ──G5──▶ accepted
  ▲               ▲  ▲              ▲                │               │
  │               │  └── spec gap ──┴────────────────┴───────────────┘   (designed, built, verified → specified)
  │               │                 └── design conflict (built, verified → designed); code defect (verified → built)
  └── change (any later state → draft)                                  any state → retired
```

Loops back go to the state that matches the cause. They need no gate, and they are recorded like any move. Other types have their own lifecycles in the document profile: features draft → ready → in-delivery → signed-off; decisions proposed → accepted → superseded or rejected; design draft → approved; tests draft → ready → automated → passing or failing; prototypes draft → ready → incubated → frozen; findings open → resolved or rejected; knowledge and rules active → stale; learnings candidate → active → applied; risks open → mitigated, accepted or closed. Every type can be retired. `fw way` prints them all.

## The canonical gates

| Gate | Moves | Checks (error unless marked *warn*) | Approval |
| --- | --- | --- | --- |
| `feature-ready` | feature draft → ready | required sections; an owner; no placeholders | owner |
| `feature-signoff` | feature in-delivery → signed-off | every requirement that refines it is accepted or retired; a sign-off pack | owner |
| **G1** | requirement draft → specified | required sections; owner, priority and verification method; acceptance criteria in Given/When/Then; unhappy flows, error and edge cases considered; *warn* ambiguous words ("fast", "user-friendly", "etc."); no placeholders; every prototype claim of the feature resolved (taken into a requirement or rejected with a reason); the item projects to a valid payload for each configured deliverable | owner |
| **G2** | specified → designed | design impact recorded (not required, with a reason; or required, with linked decisions and design elements); a test case for every criterion; a test case for every error case | architect |
| **G3** | designed → built | for each slice, the CI build of the pushed commit passes; for each slice, no type-check, lint or format issues; every criterion and error case has a test tagged with its sub-ID in code; red-green proof (the new tests fail on the base commit and pass on the head); *warn* architecture rules pass | none |
| **G4** | built → verified | for each slice, all tagged tests pass in CI; for each slice, the quality gate passes with coverage at or above `gates.coverageMin`; mutation score on changed code (report or gate mode); a smoke test on the running app; no open blocking findings; the independent verifier's verdict | owner |
| **G5** | verified → accepted | a sign-off pack; every configured deliverable published (or nothing to publish); *warn* external approval recorded where a tool's workflow approves (for example a Polarion review state pulled back with `fw pull`); no open blocking findings; every override still valid (not expired) | owner |
| `decision-ready` | decision proposed → accepted | required sections; no placeholders | architect |
| `prototype-ready` | prototype → ready | the prototype builds; required sections; *warn* accessibility, design tokens, API contract, design lint | none |

Thresholds live in `project/fw.config.json` → `gates`: `coverageMin` (default 85), `mutationOnChanged` (`mode: report` records the score, `mode: gate` fails below `breakBelow`, default 70), `verifyLoops` (default 3).

## Check kinds

Profiles compose gates from these check kinds; a project can add gates or checks with its own profile or an overlay.

| Kind | Passes when |
| --- | --- |
| `sections` | every section the type requires has content |
| `fields`, `field` | required fields are set, or one field has an allowed value |
| `links` | required links exist (with target types) |
| `subitems` | every sub-item of a section (`AC1`, `ERR1`) has an inbound link of a relation (`verifies`), optionally counting a link to the whole item |
| `children` | linked children are in given states |
| `no-placeholders` | no `TBD`, `TODO`, `???`, `<…>` placeholders |
| `lint` | a text rule holds in a section (`given-when-then`, `ambiguity`) |
| `flows` | unhappy flows, error cases and edge cases are filled or explicitly "None: reason" |
| `claims-resolved` | every claim of the feature's prototypes is taken into a requirement (`derives-from`) or rejected with a reason |
| `design-impact` | the `designImpact` field is complete and its linked decisions and design elements exist |
| `projection` | the item maps to a valid payload for each configured deliverable |
| `evidence` | the latest evidence of a type has the wanted result (and metric threshold) |
| `slices-evidence` | the same, for every slice the requirement names |
| `criteria-tagged` | every criterion and error case has a test tagged with its sub-ID in a code repo |
| `trace-code` | code references the item |
| `mutation` | the mutation score on changed code meets the threshold (gate mode) |
| `findings` | no open finding of a blocking severity concerns the item |
| `attest` | an attestation of a topic from a role exists (`fw attest`) |
| `overrides-valid` | no override on the item has expired |
| `published` | each deliverable that projects this item has a publish record for its current content |
| `external-approval` | the outside tool's workflow state, pulled back with `fw pull`, is an approving one |
| `preferences` | must-strength preferences in a category are met (where a check exists) |
| `design` | the design lint passes at a tier |
| `script` | a command exits 0 (for project-specific checks) |

Each check result carries a message naming what is missing, which the context pack and the agent's next step use directly.

## Approvals

```bash
fw approve REQ-SHOP-K7Q2 G1                    # as the owner
fw approve REQ-SHOP-K7Q2 G2 --role architect   # as a person with the architect role
```

An approval is a `gate.approved` ledger event, never a field. The engine accepts it only when:

- the approver holds a role the gate asks for. People's roles come from `people.<name>.roles` in the config (the solo team profile gives the one person every role). The role is taken from the gate when the approver holds exactly one wanted role, or from `--role`;
- for `owner` approvals, the approver is the item's named human owner (`owner.human`). Agents can never approve as owner;
- an agent may approve only in its own agent seat and only when the gate asks for that seat (out of the box, G2 and `decision-ready` ask for `architect`, so the architect agent's approval counts unless policy says otherwise). It can never act in a people role such as `product-owner` or `tester`. List gates that need a person in `approvals.humansOnly` (the strict preset lists G1, G4, G5 and `feature-signoff`; the regulated preset lists every gate);
- with separation of duties on (`approvals.separationOfDuties`, set by the guarded, strict and regulated presets), the approver is not the item's author;
- with several teams (the multi-team profile), a person's approval counts only when they belong to the team that owns the item's component.

The solo team profile lets the owner approve their own work. The single-team and multi-team profiles do the same unless separation of duties is turned on.

## Attestations

```bash
fw attest REQ-SHOP-K7Q2 verdict --role verifier --comment "pass: every criterion has a passing tagged test"
```

An attestation is a judgement by a role, recorded as `gate.attested`. G4's `attest` check needs the verifier's verdict. The verifier is an agent role, so an agent session with the verifier role can attest; a person can too. The verifier runs in a fresh context and did not write the code, which is what makes the verdict independent.

## Overrides

Sometimes the right call is to continue without a passing check: a flaky smoke environment, a coverage floor that does not fit generated code. Overrides make that visible instead of impossible:

```bash
fw override REQ-SHOP-K7Q2 G4 e2e-smoke --reason "staging is down until Monday" \
  --risk "smoke behaviour unverified on the real environment" --expires 7d \
  --follow-up "rerun the smoke test when staging is back" --evidence "manual check on a preview build, screenshots in the PR"
```

- Each override is a `gate.override` ledger event with who, when, reason, risk, expiry, follow-up and the failing output at that moment.
- Policy decides who may override, which checks may never be overridden (`overrides.forbid`), whether evidence is required and the default expiry (`overrides.expiresDays`).
- Unattended runs (`FW_UNATTENDED=1`) never override; the decision goes to the queue for a person.
- Context packs, the dashboard, the sign-off pack and `fw pr-summary` all list active overrides. G5's `overrides-valid` check fails when one has expired.

## Escalation and the queue

`fw check` records each result as `gate.checked`. When the same gate fails for the same item `models.escalateAfterFailures` times in a row (default 2), the engine records `escalation.recommended`, and the next context pack tells the agent to hand over to the strong variant of its role. Beyond that, the item is added to the **queue** (`queue.added`), which lists decisions and approvals waiting for a person: `fw queue`, and `fw queue resolve <key>` once handled.

## Audit and pull-request summary

- `fw audit` lists item files whose current content hash has no matching ledger record: hand edits that bypassed `fw`, or edits from a tool that did not record them. In agent sessions with `memory.directEdits: lock`, the post-tool hook records direct edits as they happen; otherwise make changes through `fw propose` so they are recorded.
- `fw pr-summary --base origin/main` prints a block for the pull request description: items touched, their states, gate results, overrides and evidence.
- The pre-push git hook runs the checks for the pushed range, so a push with a broken memory file or an untagged commit (when policy requires tags) is stopped before it leaves the machine.
