# Dashboard

```bash
fw dashboard              # http://127.0.0.1:4870, live
fw dashboard --open       # and open the browser
fw dashboard --export snapshot.html   # one self-contained file, no server needed
```

The dashboard is a local web page served by the engine. It reads the memory, ledger, index and evidence of the hub, and updates **live**: file changes (or polling where file watching is unavailable) are pushed to every open page over server-sent events, so an approval recorded in a terminal, an agent's `fw propose` or a build digest appears within a second or two.

## Views

| View | Shows |
| --- | --- |
| Overview | items by type and state, gates passing, open findings, runs, queue |
| Project map | the delivery chain per feature: requirements, design, tests, code, evidence |
| Memory graph | items and typed links as an interactive graph (Cytoscape.js) |
| Traceability flow | feature → requirement → criteria → tests → code → evidence, with gaps highlighted |
| Traceability matrix | requirements × criteria × tests × code tags × latest evidence |
| Slices board | each requirement's slices (frontend, backend, …) by state and build result |
| Gates & overrides | latest gate results, missing approvals, active and expired overrides |
| Quality | build, test, coverage, quality-gate and mutation results per slice |
| Deliverable sync | published items, remote IDs, drift between memory and what was published, review states pulled back |
| Impact | what an item affects through its links and code |
| Baselines | named baselines and what changed since |
| Memory structure | folders, counts, invalid files and merge conflicts |
| Timeline | ledger events over time |
| Consolidation | progress of a memory consolidation: sources, matches, conflicts |
| Framework health | version and lock, managed-file drift, hooks, tokens, index |
| Models & cost | runs per role and tier, first-pass gate rate, escalations |
| Items, Runs, Decisions, Activity, Sessions & locks, Preferences, Documents, Design, Guardrails, Projects | lists and details, the decision inbox, who holds which lock, generated documents, the design system, the effective policy, federated hubs |

## Actions

Some views have buttons: approve, attest, override, move an item, decide a pending decision, apply or reject a proposal, release a stale lock, promote or retire a preference, finish a run. Actions go through the same engine calls as the commands, so every rule applies (roles, owners, separation of duties, policy), and each is recorded in the ledger under the person running the dashboard.

Actions need the session token printed when the dashboard starts (sent as the `X-Fw-Token` header by the page itself); set `FW_DASHBOARD_TOKEN` to choose it. Policy can turn actions off (`dashboard.actions: false`).

## Security

- The server binds to `127.0.0.1` only. Binding to another address needs `dashboard.allowRemote: true` in policy and `--host`; put it behind your own authentication if you do.
- `.env` and tokens are never served.
- The export is a static snapshot (data and the vendored Cytoscape.js, MIT licensed, inlined); it has no actions and no connection back.

## API

The page uses a small JSON API that scripts can use too (local only): `/api/status`, `/api/items`, `/api/item?id=…`, `/api/graph`, `/api/trace`, `/api/ledger`, `/api/runs`, `/api/locks`, `/api/sessions`, `/api/proposals`, `/api/prefs`, `/api/policy`, `/api/way`, `/api/docs`, `/api/design`, `/api/baselines`, `/api/federation`, and the v4 views under `/api/v4/` (`map`, `matrix`, `slices`, `gates`, `quality`, `sync`, `impact`, `structure`, `timeline`, `consolidation`, `health`, `models`, `trace`). Live events stream from `/api/events`.
