---
name: cond-write-contract
description: "Use before an autonomous run or a delegated slice: writes the task contract (acceptance, verify commands, scope, budget, decisions reserved for people)."
license: MIT
---

# Write the contract

Finish the sentence "I will accept this change when…" before asking for the change. If the answer is "when it looks right", define what you will inspect.

```bash
fw contract REQ-CART-K7Q2 \
  --goal "Correct discount rounding and reject out-of-range discounts" \
  --scope "src/pricing/**" --protected "test/pricing/**" --protected "scripts/verify-pricing.sh" \
  --input-domain "Non-negative integer prices in cents; integer discount_percent" \
  --verify "npm test -- pricing" --attempts 3 --minutes 30 \
  --decision "changing the rounding rule" --done-when "attest:review"
```
Repeat a flag for a list; `--set '<json>'` sets any field at once. `fw contract <ID>` alone shows the contract with the defaults filled in. The contract is stored as a YAML block in the item's Contract section, so it is versioned with the item.

- **Goal**: one sentence a verifier can judge.
- **Scope**: the smallest set of paths that must change. Everything else is out of bounds.
- **Protected**: the acceptance tests and verifier. The builder cannot edit them during the run; receipts flag any change.
- **Input domain**: what inputs are in scope. Others are separate product questions — not silently decided by an agent.
- **Acceptance**: the item's `ACn` criteria (taken automatically) or explicit lines.
- **Verify**: commands that exit non-zero when the behaviour is wrong. Make the bug fail first: the verifier must fail on the current code.
- **Budget**: small attempt count and wall-clock limit; when spent, the run escalates with a handoff.
- **Decisions**: kinds of choices reserved for people (scope change, new dependency, API change, data migration, spend, security exceptions).
- **Done when**: `receipt:pass` always; add `attest:review`, `attest:design-review`, `evidence:render`, `evidence:mutation` as the work needs.
Check the suggested formation in the output (solo, pair, squad, swarm) — it follows the size of the contract and the autonomy level.
