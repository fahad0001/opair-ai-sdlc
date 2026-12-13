# Autonomy

Agents can do more on their own as a team gains confidence, without giving up control. Autonomy in this framework rests on one rule: **done is a passing receipt, not a claim**.

## Levels

| Level | Name | Runs unattended | People |
| --- | --- | --- | --- |
| A0 | Assist | nothing | drive every step in chat |
| A1 | Propose | drafting specs, design and tests on branches | review pull requests and approve every gate |
| A2 | Execute | build and verify loops up to the gate, with retries | approve specified, designed and accepted; handle escalations |
| A3 | Deliver | everything except final acceptance | sign off and audit a sample |

Set the level in `project/fw.config.json`: `"autonomy": { "level": "A1", "byPriority": { "P0": "A0" } }` (more urgent work can be held at a lower level). A policy layer caps it with `autonomy.max`, and the regulated preset locks it at A1.

## Contracts

Before an autonomous run, the work gets a contract (the `cond-write-contract` skill):

```bash
fw contract REQ-CART-K7Q2 \
  --goal "Undo restores a removed line" \
  --scope "src/cart/**" --protected "src/cart/*.test.tsx" \
  --input-domain "Quantities 1 to 99; one undo per removal" \
  --verify "npm test -- cart" --verify "npm run lint" --attempts 3 --minutes 30 \
  --decision "a new dependency" --done-when receipt:pass --done-when attest:review
```

| Field | Meaning |
| --- | --- |
| goal | one sentence a verifier can judge (defaults to the item's title) |
| scope | the paths the change should touch. Briefs tell builders to stay inside it, the review pack shows the diff within it, and receipts hash it to spot a run that repeats a failure with no new change. To keep other runs out of it, lease it (`fw lease`) |
| protected | acceptance tests and verifier files the builder may not edit: the pre-tool hook refuses an agent's writes to them during the run (the verifier and people may), and receipts detect changes by hash |
| input domain | which inputs are in scope; others are product questions, not the agent's to decide |
| acceptance | the item's criteria (taken automatically) or explicit lines |
| verify | commands that exit non-zero when the behaviour is wrong; make them fail on the current code first |
| budget | attempts and minutes; when spent, the run escalates with a hand-off |
| decisions | kinds of choices reserved for people (scope change, new dependency, API change, data migration, spend, security exceptions) |
| done when | `receipt:pass` always, plus `attest:review`, `attest:design-review`, `evidence:render`, `evidence:mutation` as the work needs |

The contract is a YAML block in the item's `Contract` section, versioned with the item. `fw contract <ID>` shows it with defaults filled in and the suggested formation.

## Prove it: runs and receipts

```bash
fw lease "src/cart/**"                # optional: one writer per area across runs
fw run start REQ-CART-K7Q2           # binds the item to its contract and starts the budget
fw verify REQ-CART-K7Q2              # runs the verify commands itself and writes a receipt
fw run status REQ-CART-K7Q2
fw run block REQ-CART-K7Q2 "Which undo window: 5 or 10 seconds?"   # a decision for a person; the run moves on
fw run finish REQ-CART-K7Q2
```

- `fw verify` runs the contract's verify commands, records each command's exit code, duration, a hash of its log and a redacted tail, checks the hashes of the protected files, and signs the receipt with an HMAC key kept on the machine (`~/.config/fw/receipt.key`, or `FW_KEY_HOME`). A receipt is evidence that the commands passed on that code, on that machine.
- The loop: write or confirm the contract → make the smallest change that could satisfy the failing criterion → `fw verify` → on failure, feed the output into the next attempt → stop when attempts or minutes run out, or when the same failure repeats with no new change.
- The stop hook keeps an agent working while its run has no passing receipt and budget remains, and escalates with a hand-off when the budget is spent or the run stalls.
- `fw run brief`, `fw run handoff` and `fw run metrics` write a task brief for a helper (task, output, tools, boundary, done-when, budget), a hand-off for the next session or person, and accepted-work metrics (runs accepted, escalated and abandoned, acceptance rate, attempts per accepted change, median minutes, stop-hook blocks, results by formation).

## Formations

| Formation | Seats | Highest level that allows it |
| --- | --- | --- |
| solo | one agent, for trivial changes | A0 |
| pair | a builder and a fresh-context verifier | A1 |
| squad | conductor, read-only researchers, one builder, verifier | A2 |
| swarm | conductor and one squad per slice, each slice leased to one builder | A3 |

`fw contract` suggests a formation from the contract's size (criteria and scope), capped by the autonomy level and by the team profile (`autonomy.formations`). The `cond-orchestrate-team` skill runs it: add a seat only when the last one has become boring.

## Leases

`fw lease "src/cart/**"` claims an area (or `fw lease REQ-…` a requirement) for a run, so two runs never edit the same files; `--release` frees it, leases expire after their minutes, and the pre-tool hook refuses writes into an area another run holds.

## Provisions for unattended runs

- No mid-step questions: an agent that needs a decision records it with `fw run block`, and the run moves on to other work. Decisions wait in `fw queue` and the dashboard.
- The pull request is the unit of change: runs work on a branch, never push to the main branch, and put the `fw pr-summary` block in the description.
- Unattended runs (`FW_UNATTENDED=1`) never override a gate, never approve and never publish; those become queue items for a person.
- Runs are resumable: each run keeps its attempts, receipts, notes and hand-off in `memory/runs/<run>/`, and the next session starts from the hand-off. Leases stop two runs colliding.
- Every run records the framework version, role, tier and model.
- One switch stops everything: `fw kill on` (and `fw kill off`). Context packs and the dashboard show it.

## Unattended runs: CLI and SDK

`fw run-agent <role> <ID>` starts an agent without an editor through its CLI (`--harness claude|copilot|codex|opencode`) or its SDK (`--sdk`), with `FW_UNATTENDED=1` and the run's time budget. Your own programs do the same with the `sdk/` folder, for example to run the architect with one SDK and the developer with another. Every path keeps the rules above: the same hooks and gates, questions to the queue, no overrides or approvals, the definition-of-done check before the agent may stop. Both are on by default; `capabilities.headless` and `capabilities.sdk`, or `runtime.cli` and `runtime.sdk` in policy, switch them off. See [CLI, SDK and MCP](sdk.md).

## Retros and learning

`fw retro [--since <date>]` summarises failures by cause, loops back, overrides, escalations and stalled runs, and lists learning candidates; the `learning-extractor` helper turns them into learning items with a remedy. `fw report models` shows which roles pass reliably on their tier, so you can move work to cheaper models with evidence.

## Where the ideas come from

The receipts, contracts with protected acceptance files, formations and harness-first design draw on public discussions of making coding agents prove their work, structuring agent teams, and engineering the harness around a model rather than the prompt. See [NOTICE](../NOTICE).
