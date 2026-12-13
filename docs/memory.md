# Memory

The memory is the single source of truth for a project: plain Markdown and JSON Lines in the hub's git repository, written through the `fw` engine so every change is validated, versioned and recorded.

## Layout

```text
memory/
  spec/
    features/        FEAT-…   what and why, scope, stakeholders
    requirements/    REQ-…    statement, criteria, flows, error and edge cases
    decisions/       ADR-…    context, options, decision, consequences
    design/          DES-…    design elements (components, interfaces, data)
    tests/           TC-…     test cases linked to criteria
    prototypes/      PROTO-…  prototype screens and claims
    findings/        VER-…    review and verification findings
    risks/           RSK-…
    iterations/      ITR-…    sprints, cycles, phases (iterative methodologies only)
  knowledge/
    project/         KNW-…    glossary, domain, context
    <component>/     KNW-…    per-component knowledge (frontend, backend, …)
    rules/           RULE-…   rules every agent must follow
    learnings/       LRN-…    what went wrong and the remedy
    preferences/              recorded preferences (their own format, see preferences.md)
  ledger/<ITEM>/<session>.jsonl    events per item per session; _project/ for project events
  baselines/                       named snapshots; signoff/<ID>.md sign-off packs
  proposals/                       changes waiting for review
  runs/                            autonomous run records and receipts
  aliases/<connector>.json         remote IDs in outside tools
  consolidation/                   resolutions when merging memories
```

The folder names and the type set come from the document profile; the canonical profile is shown here. Other document sets rename deliverables, not folders (see [ways of working](ways-of-working.md)).

## An item

```markdown
---
id: REQ-SHOP-35CM
type: requirement
title: Undo a line removal
state: draft
version: 1
owner:
  human: alice
priority: P1
links:
  refines: [FEAT-SHOP-EB6N]
  derives-from: [PROTO-SHOP-HQCJ.CLM3]
feature: FEAT-SHOP-EB6N
slices: [frontend]
verification: test
---

## Statement

When the shopper removes a line, the cart page shall offer to undo the removal for 5 seconds.

## Acceptance criteria

AC1: Given a removed line, when the shopper selects "Undo" within 5 seconds, then the line returns with its quantity.
```

- **Front-matter** holds fields; the schema for each type is in `.framework/schemas/node-<type>.json` and the document profile adds or narrows fields.
- **Sections** (`## Name`) hold text. Lines that start with a key (`AC1:`, `UF1:`, `ERR1:`, `EDGE1:`, `CLM1:`) are **sub-items** with their own IDs (`REQ-SHOP-35CM.AC1`).
- **Links** are typed. The canonical profile defines `refines`, `derives-from`, `satisfies`, `verifies`, `decided-by`, `affects`, `constrains`, `depends-on`, `part-of`, `supersedes`, `mitigates`, `relates-to`, `documents` and `learned-from`, each with an inverse (`verified-by`, `satisfied-by`, …), and says which links each type usually has and to which types. An unknown relation is refused, so a typo cannot silently break traceability. `fw relate` adds or removes links; the index keeps them in both directions.
- Approvals, evidence and other records are **not** in the file. They are ledger events.

Agents do not edit these files with their file tools: the default policy (`memory.directEdits: propose`) makes the pre-tool hook refuse such edits and point to `fw propose`, which writes the Markdown from fields and sections. A project can relax this to `lock` (an agent may edit an item file directly while holding its lock; the post-tool hook adopts the edit, validates it and records it) or tighten it to `deny`. People can still edit files by hand: the pre-commit hook validates staged memory files (schema, links, duplicate IDs), and `fw audit` lists edits that have no ledger record.

## IDs

`PREFIX-AREA-XXXX`: the type prefix, an area (a component or the project's default area, up to 8 characters) and four random Crockford base-32 characters, which avoid look-alike letters. On one machine the store reserves an ID with an exclusive lock and checks the file does not exist, so IDs never repeat.

Across machines, two people can, rarely, draw the same ID for different items (with four characters, about a 2% chance once an area holds 200 items of one type; set `"ids": { "length": 5 }` for large projects). The file then exists on both sides of a merge. The memory merge driver recognises the clash (no common ancestor, different creation times), keeps your item, writes the other one under a fresh ID with a `renumbered-from` field, prints what it did and stops the merge so you add the new file and check the links and code tags that meant it.

Federated projects address another hub's items as `KEY:REQ-AREA-XXXX`. Items keep their earlier IDs (after an import or a consolidation) in an `aliases` field, and every lookup resolves them, so old references keep working; `memory/aliases.csv` lists them for people.

## Writing: one path for people and agents

```bash
fw propose REQ-SHOP-35CM --set priority=P0 --section "Edge cases=EDGE1: …" --expect-version 1
fw propose new:test --title "…" --link verifies=REQ-SHOP-35CM.AC1 --section "Steps=…"
fw relate DES-SHOP-BAKR satisfies REQ-SHOP-K7Q2.AC1
fw move REQ-SHOP-35CM specified
```

Each write:

1. checks the role's write scope (from the guardrails) and the item's schema;
2. takes the item's lock (locks in sorted ID order when a change touches several items);
3. compares the version it was based on (`--expect-version`, or the version the agent last read) with the current one;
4. renders the Markdown, writes it atomically and bumps `version`;
5. appends a ledger event with actor, session, reason and the content hash of what was written;
6. refreshes the index entry.

With `--review`, the change becomes a proposal in `memory/proposals/` instead, and a person applies or rejects it with `fw proposals apply|reject <P-ID>`.

## Concurrency and consistency

Several people and agents work on one memory at once, on one machine and across many. The guarantees:

| Guarantee | How |
| --- | --- |
| **No lost updates** | Every update carries the version it was based on (compare-and-set). If the item changed meanwhile, the write fails with `E_CONFLICT`, or, when the changes touch different fields or sections, it is merged three ways automatically. |
| **Atomic multi-item changes** | A transaction stages its files, flushes a journal (`.fw-cache/tx/<id>~<host>~<pid>/`), then renames the files into place. After a crash, recovery rolls forward a transaction whose journal says "committing" and discards one that says "prepared". |
| **Isolation** | Items are locked in sorted ID order for the validate-and-write section. |
| **No deadlocks** | Locks are atomic exclusive creates (a temporary file hard-linked into place) with leases. Contended waits follow wait-die: an older requester waits for a younger holder; a younger requester aborts at once with `E_DEADLOCK_AVOIDED` and retries. Expired locks, or locks whose process is gone on this host, are taken over and the takeover is logged. Locks are re-entrant for their owner. |
| **Merges across machines** | A git merge driver (`merge=fw` in `.gitattributes`, `fw merge-driver %O %A %B`) merges items at field, link and section level. Real conflicts get markers inside the conflicting section only; field conflicts keep "ours" and are listed in a `merge-conflicts` field that `fw doctor` and the dashboard flag. Ledger files merge with `merge=union` and never conflict because each session writes its own file. |
| **Versioning** | `version` increases with every content change; the ledger has the full event history; `fw history <ID>` shows both; baselines freeze named sets of versions; git keeps the durable history. |
| **Tamper evidence** | Every write records the hash of the text written. `fw audit` lists files whose content has no matching ledger record, which shows hand edits or edits that bypassed `fw`. |

Locks are local coordination (one machine or one shared file system). Across machines, optimistic versioning plus the merge driver does the job, as it does for code.

## The ledger

Each line in `memory/ledger/<ITEM>/<session>.jsonl` is one event:

```json
{"ts":"2026-12-12T20:13:12.689Z","seq":1,"session":"cli-alice-example","actor":{"kind":"human","name":"alice","harness":"cli","host":"…"},"type":"item.created","item":"REQ-SHOP-35CM","version":1,"tx":"tx-…","data":{"changed":["created"],"reason":"fw propose","hash":"08e6f8b7bae5ac32"}}
```

Event types include `item.created`, `item.updated`, `item.moved`, `link.added`, `gate.checked`, `gate.approved`, `gate.attested`, `gate.override`, `evidence.added`, `publish.done`, `publish.state`, `escalation.recommended`, `queue.added`, `handoff.written`, `tool.used`, `preference.recorded` and the run events. The schema is `.framework/schemas/ledger-event.json`.

Sessions: a person at the command line gets one session per day (`cli-<user>-<date>`); each agent session gets its own ID from its harness. Because every session writes its own file, there are never two writers on one ledger file.

## Baselines

```bash
fw baseline create sprint-1 --note "end of sprint 1"
fw baseline diff sprint-1          # what changed since
```

A baseline records the version and content hash of every item. Sign-off packs (`fw signoff <ID>`) are written to `memory/baselines/signoff/<ID>.md` so they are committed and reviewed with the memory.

## The graph index

`.fw-cache/index.sqlite` (Node's built-in `node:sqlite`) is rebuilt from the Markdown by content hash and never committed:

| Table | Holds |
| --- | --- |
| `files` | path, modification time, size, hash, the parsed record |
| `nodes` | id, type, title, state, component, priority, owner, path, hash, digest |
| `edges` | typed links from front-matter, used in both directions |
| `fts` | an FTS5 full-text index (porter stemming) over id, title, aliases and body |
| `vectors` | embeddings cached by content hash (only when embeddings are on) |
| `codelinks` | repo, file, line, tag and ID, found by `fw trace` in every code repo and in commit messages |
| `meta` | index version and settings |

**Search** (`fw search <text>`) tries an exact ID or alias first, then fuses full-text (BM25) and vector results by reciprocal rank. **Expansion** for context packs and impact (`fw trace`, `fw context`) runs personalised PageRank from the seed items over typed edges, weighted toward the delivery chain requirement → design → test → code → evidence.

**Embeddings** are off by default. Set `embeddings.provider` to `command` (any program that reads text and prints vectors) or `http` (an OpenAI-compatible endpoint; the key goes in `.env` as `EMBEDDINGS_TOKEN`), then run `fw index embed`. Embedding calls run in a child process so hooks stay synchronous.

Without `node:sqlite` (Node before 22.13), or with `FW_INDEX=json`, the same API runs on `.fw-cache/index.json` with BM25 search.

## Knowledge, rules and learnings

- **Knowledge** (`KNW`) is context agents read: a glossary, domain notes, per-component conventions in `memory/knowledge/<component>/`.
- **Rules** (`RULE`) are statements every agent must follow; the session-start hook and context packs include the rules that apply.
- **Learnings** (`LRN`) record what went wrong and the remedy, usually linked to a finding and a rule. The learning-extractor helper drafts them and `fw retro` finds candidates. Learnings about the framework itself (not the project) can be bundled with `fw upstream` for the framework maintainers.

## Consolidating several memories

When a project has several existing memories (older framework versions, one per team, a requirements export), `fw consolidate` merges them into one:

```bash
fw consolidate import --source frontend --path ../old-frontend/docs/agent-memory --importer frontmatter
fw consolidate import --source reqs --path export.csv --importer csv --map map.yaml
fw consolidate find-base          # a common ancestor where one exists
fw consolidate match              # identity matching across sources, scored
fw consolidate merge              # three-way merge per matched item
fw consolidate report             # a reviewed report: matches, conflicts, decisions needed
```

Importers: `canonical` (another fw memory), `frontmatter` (any Markdown with front-matter), `csv` (with a column map) and `custom` (your own module). Resolutions are recorded in `memory/consolidation/resolutions.json`, so a rerun keeps earlier decisions. The `shared-consolidate` and `re-import-requirements` skills walk an agent through it.

## Derived entities

`fw derive --from entities.json --source <name>` stores entities extracted by an AI from documents or code (level L5 in the memory model). They are hints for search and context only: they never satisfy a gate check and are never projected to an outside tool.
