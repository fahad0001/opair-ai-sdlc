---
name: shared-propose-change
description: "Use when memory must change (a field, a section, a link, a new item): writes a field-level patch with fw propose so fw renders the Markdown, checks your role scope and keeps concurrent edits safe."
license: MIT
---

# Change memory with fw propose

You never edit memory files. You propose field-level patches; `fw` applies the change types your role may make, renders the Markdown, records the write in the ledger and merges concurrent edits.

```
fw propose new:requirement --title "..." --set feature=FEAT-X --set 'owner={"human":"<name>"}' --set priority=P1 \
   --section "Statement=When ..., the system shall ..." --section "Acceptance criteria=AC1: Given ..., when ..., then ..." \
   --link refines=FEAT-X
fw propose REQ-X --append "Error cases=ERR3: ..."          # add to a section
fw propose REQ-X --set 'designImpact={"required":false,"reason":"..."}'
fw propose TC-X --set automatedId=src/cart/CartSummary.spec.ts
fw propose REQ-X --expect-version 7 --section "..."         # refuse if someone changed it since you read v7
fw propose REQ-X --review --section "..."                   # outside your role: files a proposal for a person
```

- Read before you write: note the version from `fw show`. Without `--expect-version`, fw merges field by field and section by section; a real clash is refused, never silently overwritten.
- One change, one reason (`--reason "..."`). Keep sub-IDs stable: never renumber AC1..n; add AC4, retire with "AC2 (removed: ...)".
- Allowed types per role come from the policy (`fw policy explain`). A refusal names what you may change; use `--review` for anything else.
- State changes go through gates: `fw move <ID> <state>` or `fw propose <ID> --state <state>`.
