---
name: cond-run-autonomous
description: "Use when running a requirement or slice unattended at autonomy A1 to A3: contract, lease, budgets, prove-it receipts, no questions mid-step, queue decisions for people."
license: MIT
---

# Run autonomously

## Start
1. Contract complete? (cond-write-contract). At autonomy A0–A2 confirm it with a person first.
2. `fw run start <ID>` — binds the contract, budgets, formation, git base and protected-file hashes.

## Loop
```
for each attempt within budget:
    make the smallest change that could satisfy the failing criterion
    fw verify <ID>                 # the receipt is the truth
    if pass: break
    if the same failure repeats with no new change: STOP and diagnose (dev-fix-from-digest)
    feed the failing check (not a guess) into the next attempt
```
What new information makes the next attempt worth paying for? If none, stop.

## Stop conditions (the stop hook enforces them)
- **Passed** → review (if done-when needs it) → `fw run finish <ID>`.
- **Budget spent / stalled** → the run escalates and writes a handoff. Do not keep trying.
- **Blocked** (missing decision, unclear rule, wrong test, broken environment) → `fw run block <ID>` and stop. "Blocked because the rounding rule is unspecified" beats twenty silent retries.
While a run is open without a passing receipt, trying to finish your turn is blocked by the stop hook with the reason — fix and verify, or block.

## Rules
- Write only inside the contract scope and your leased area; never edit protected files.
- Decisions marked for people stop the run until decided.
- Every claim in your summary points to evidence (receipt path, test name, render evidence).
- Measure accepted work, not activity: the run metrics are acceptance rate and attempts per accepted run.
