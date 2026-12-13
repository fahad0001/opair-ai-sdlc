---
name: shared-use-memory
description: "Use when you need facts from project memory: loads the context pack for an item and role, then expands only what the task needs (digest first, full text on request)."
license: MIT
---

# Read project memory

Memory is the hub's single source: requirements, decisions, design, tests, prototypes, knowledge, the ledger and evidence. Read it through `fw`, never by opening folders.

1. **Start with the pack.** `fw context <ID> --for <your role>` (add `--slice <component>` in a code repo). It ends with the next step and the skill to use: follow that pointer.
2. **Exact lookup first.** `fw show <ID>` gives the digest; `fw show <ID> --section "Error cases"` one section; `--full` only when you must quote it.
3. **Structured questions.** `fw query trace <ID> --json` (criteria → test cases → design → code → evidence), `fw query impact <ID>` (what a change touches), `fw query stale` (tests older than their requirement), `fw query list --type requirement --state designed`.
4. **Search when you lack an ID.** `fw search "<words>"` (exact ID, full text, vectors when on, fused). Add `--derived` for hints from wikis and comments; hints never decide anything.
5. **Cite IDs.** Every fact you use carries its ID (`REQ-AREA-XXXX.AC2`), so the next agent can expand it.

Never read `.fw-cache/`, `memory/ledger/` or `.env`. If the pack is missing something, ask for exactly that (`fw show`), not for the whole folder.
