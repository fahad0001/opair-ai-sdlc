# Ways of working

What the framework enforces is composed from four profiles, chosen in `project/fw.config.json`:

```json
"way": { "documents": "ieee", "methodology": "scrum", "team": "single-team", "topology": "hub-and-spokes" }
```

`fw way` prints the composed result: types, fields, sections, lifecycles, gates, deliverables, approvals and limits. Profiles live in `.framework/profiles/<kind>/`; your own go in `project/profiles/<kind>/<name>.yaml` and can `extends` a shipped one.

## Document sets

Every document set keeps the same **canonical memory model** (features, requirements, decisions, design, tests, prototypes, findings, risks, knowledge, rules, learnings) and the same gates. What changes is the set of **deliverables** generated from it, and the names and order of their sections. That is why switching or adding a document set never means migrating memory.

| Profile | Deliverables | Typical use |
| --- | --- | --- |
| `ieee` (default) | SRS (ISO/IEC/IEEE 29148), SDD (IEEE 1016), STD (IEEE 829), with requirement-to-design and requirement-to-test matrices | the default for new hubs |
| `frs-srs-sdd-sts` | FRS, SRS, SDD/SDS, STS | classic functional/software requirements, design and test specs |
| `canonical` | requirements, design, tests, decisions | the plain memory model, no prescribed document names |
| `iso-29148` | StRS (stakeholder), SyRS (system), SRS (software) | ISO/IEC/IEEE 29148 requirement levels |
| `v-model` | requirements by level, verification by level | V-model with a verification level for each specification level |
| `lean` | PRD, decision log, test plan | light product teams |

```bash
fw generate SRS --out deliverables/SRS.md     # or --format html | json
```

### Your own document pattern

Most organisations have their own document names, tiers and section orders. Start from any shipped set and change it:

```bash
fw profile new documents acme-specs --from ieee --title "Acme specifications" --use
```

This writes `project/profiles/documents/acme-specs.yaml` with a copy of the IEEE deliverables to rename, reorder, split or extend, selects it in `project/fw.config.json` and leaves the memory untouched. Each deliverable is a list of sections: fixed text, a list of items of a type (filtered by state, grouped by a field, with chosen fields and sections), or a matrix (for example requirements × tests). A document profile can also rename sections, add fields or types, add gates or tighten checks. `fw profile list` shows what is available; `examples/profiles/documents/product-docs.yaml` is a complete small example. The same command starts your own methodology, team or topology profile.

## Methodologies

A methodology profile adds cadence, board columns, WIP limits, metrics and practices. The iterative ones (scrum, scrumban, xp, shape-up) also add an `iteration` (`ITR-…`) type with its lifecycle (planned → active → review → closed) and an `iteration-start` gate.

| Profile | Adds |
| --- | --- |
| `kanban` | continuous flow; WIP limits (designed 4, built 3); weekly replenishment; lead time, cycle time, throughput, WIP age, flow efficiency |
| `scrum` | two-week sprints as iterations; planning, daily, review and retro cadence; velocity, burndown, commitment reliability, escaped defects |
| `scrumban` | flow with WIP limits (designed 5, built 4) and on-demand planning; biweekly review and retro |
| `xp` | one-week iterations; WIP limit on built (2); pairing and test-first practices; velocity, defect rate |
| `waterfall` | phases (requirements → design → implementation → verification → acceptance) as the cadence; phase-exit, requirements volatility and defects-by-phase metrics |
| `shape-up` | six-week cycles with a two-week cool-down; features as pitches with an appetite |

WIP limits are **reported, not enforced**: `fw move` warns and records `wip.exceeded`, because pull decisions stay with people. Gates are the same for every methodology; only the rhythm around them changes.

## Team shapes

| Profile | Approvals | Notes |
| --- | --- | --- |
| `solo` | the one person holds every role and approves their own gates | the verifier agent still checks independently, in a fresh context |
| `single-team` | owner for feature-ready, G1, G4, G5; architect for G2 and decision-ready | turn on separation of duties in policy if authors must not approve |
| `multi-team` | as single-team, and a person's approval counts only for items owned by their team (`people.<name>.teams`, `components.<name>.team`) | team policy layers (`project/teams/<team>/policy.yaml`) and team preferences (`memory/knowledge/preferences/teams/<team>/`); changes across teams need the owning team's approval |

People and their roles are configured once:

```json
"people": {
  "alice": { "roles": ["owner", "product-owner"], "teams": ["web"] },
  "bob":   { "roles": ["architect", "tech-lead"], "teams": ["web", "platform"] }
}
```

## Topologies: where the framework lives

The framework fits three basic places, and combinations of them:

- **Inside one repository** (`single-repo`, `monorepo`): the code repository is the hub.
- **In a spec repo next to the code repos** (`hub-and-spokes`, `multi-repo`): one hub per project, code repos linked to it.
- **In a central spec repo for several projects** (`central`): the framework installed once, a folder per project.

`federated` connects hubs that live in separate repositories (a programme and its projects).

| Profile | Shape | How it works |
| --- | --- | --- |
| `single-repo` | code and memory in one repository | the hub is the code repository; `.framework/`, `project/` and `memory/` sit next to `src/`. Trace tags are read from the repository's code and tests, never from `memory/` or `project/` |
| `monorepo` | one repository, components by path | `components.<name>.paths` (for example `["apps/web/**"]`) map files to components: trace results and context packs carry the component. For evidence per slice, list each component in `repos` with folder `"."` and its own CI plan, job, pipeline or quality project; one pipeline for the whole repository gives every slice the same result |
| `hub-and-spokes` | one spec repo (hub) and several code repos (spokes) | `repos` in the config list the spokes; `fw link <hub>` in each spoke writes `.fw/repo.json`; the workspace file opens them together; evidence and trace tags are per spoke |
| `multi-repo` | several code repos, no shared spec repo yet | like hub-and-spokes, with the hub in the main code repo or a small dedicated repository |
| `central` | one spec repo for several projects or teams | see [below](#central-spec-repo) |
| `federated` | parent and child hubs in separate repositories (a programme and its projects, a platform and its products) | the parent lists `federation.children`, each child names `federation.parent` and what it inherits (`policy`, `profiles`); `fw project add <KEY> <path>` connects them. Items of another hub are addressed `KEY:ID` (for example `pay:REQ-API-7K2Q`) and read-only from outside; each hub writes only its own memory, so locks and transactions stay local. `fw search --federated` searches every hub of the federation and `fw show KEY:ID` reads an item of another hub |

```json
"federation": { "role": "child", "parent": { "key": "prog", "path": "../programme", "inherit": ["policy", "profiles"] } }
```

### Central spec repo

One repository holds the specifications of several projects. The agents, skills, hooks and engine are installed once, at the root; each project is a folder with its own settings and memory.

```bash
fw init --topology central --key ORG --name "Our products" --harness copilot,claude
fw project new PAY --name Payments --repos backend=../pay-backend,web=../pay-web
fw project new WEB --name "Web shop" --documents lean --methodology scrum
fw project list
```

```text
specs/                       the central spec repo
  .framework/ .github/ ...   managed: installed once
  project/                   the root's settings, policy.yaml and profiles: shared by every project
  memory/                    knowledge, rules and glossary every project shares
  projects/pay/              one project: project/fw.config.json, project/policy.yaml, memory/, prototypes/
  projects/web/
  pay.code-workspace         the spec repo and the project's code repos; terminals get FW_PROJECT=pay
```

- **Choosing the project.** Inside `projects/pay/` everything works on PAY. At the root, add `--project pay` or set `FW_PROJECT=pay` (the project's workspace file sets it for terminals); without either, commands work on the root. Hooks find the project from the files an agent touches, from `--project` or `FW_PROJECT` in a shell command, or from what the session used last, and the session context lists the projects.
- **Code repos.** `fw link ../specs --project pay --component backend` writes `.fw/repo.json` with the spec repo and the project, and points git hooks at the root's `.githooks`.
- **What is shared.** Each project inherits the root's `project/policy.yaml` and profiles (`--no-inherit` turns that off) and can add its own on top. Projects read each other's items, and the root's, as `KEY:ID`. Each project keeps its own IDs, ledger, locks and index.
- **Protection.** Root files stay read-only for agents working in a project (`.framework/**` and the other managed folders), and so do every project's ledger, baselines and cache.
- **Installing and upgrading.** `fw install` and `fw upgrade` from a project folder act on the one installation at the root. `fw doctor` in a project checks that installation.
- **Commits.** The pre-commit hook checks the memory files of each project whose files are staged.

## Combining and customising

Any combination is valid: `ieee` + `waterfall` + `multi-team` + `hub-and-spokes`, or `lean` + `kanban` + `solo` + `single-repo`, and each project of a central spec repo picks its own. To customise, write a profile that extends one:

```yaml
# project/profiles/methodologies/our-scrum.yaml
name: our-scrum
title: Scrum with three-week sprints
extends: scrum
cadence: { sprint: 3w, planning: sprint-start, review: sprint-end, retrospective: sprint-end }
board: { wip: { built: 4 } }
```

Then set `"methodology": "our-scrum"` and run `fw way` to check the result. Profile files are owned by the project and never touched by upgrades.
