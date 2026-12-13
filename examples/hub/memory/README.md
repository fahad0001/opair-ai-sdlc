# Project memory

One unified memory for every repo of the project. Git files here are the master copy; `fw` compiles them into a local graph index (`.fw-cache/index.sqlite`).

| Folder | Layer | What lives here | Who writes it |
| --- | --- | --- | --- |
| `spec/` | L1 Spec (normative) | features, requirements, decisions, design, tests, prototypes, findings, risks — one Markdown file per item | agents with `fw propose`, people through pull requests |
| `knowledge/` | L3 Knowledge (curated) | project and per-component context, conventions, glossary, architecture, rules, learnings, preferences | architect, retro job, people |
| `ledger/` | L2 Ledger (factual record) | `ledger/<ITEM>/<session>.jsonl`: every write, gate result, approval, override, evidence, publish | hooks and `fw` only, append-only |
| `proposals/` | | change proposals waiting for review | `fw propose --review`, publish drift |
| `baselines/` | | named snapshots for "as of" views | `fw baseline create` |
| `runs/` | | autonomous runs: contracts, receipts, hand-offs | `fw run`, `fw verify` |
| `aliases/` | | IDs in other tools (documents, trackers) per connector | `fw publish`, `fw pull` |

Never edit `ledger/` by hand. Change items with `fw propose`; check them with `fw check <gate> <ID>`.
