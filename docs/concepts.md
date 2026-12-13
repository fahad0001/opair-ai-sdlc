# Concepts

This page explains the ideas the rest of the documentation builds on. Each section links to the page with the details.

## Three kinds of actor

- **The engine (`fw`)** is deterministic code. It reads and writes memory, runs gate checks, records events, composes context, applies guardrails and talks to outside tools. It never guesses.
- **Agents** (in Copilot, Claude Code, OpenCode, Codex) do the work that needs judgement: analysing, specifying, designing, coding, testing, reviewing. They act through `fw` commands and their harness's tools, and their hooks call `fw` at every step.
- **People** own items, approve gates, decide what agents may not decide, and accept the result.

The split is the core rule of the framework: *agents propose, the engine checks and records, people approve*. An agent can never record a human approval, move an item past a gate whose checks fail, or write outside its role's scope, because the engine refuses, not because a prompt asks nicely.

## Hub and spokes

Each project has one **hub**: a git repository (usually the spec repo) that holds the framework's managed files, the project settings and the **memory**. Code lives in **spokes**: code repositories that hold only a small link file (`.fw/repo.json`) and trace tags in code, tests and commit messages. A VS Code multi-root workspace (or your harness's equivalent) opens the hub and the spokes together, so the hub's agents, skills, instructions and hooks apply to every repo.

The same model covers other layouts: in a single repo the hub and the code are one repository; in a monorepo components are paths; in a central spec repo the framework is installed once and each project is a folder under `projects/`; in a federation, parent and child hubs in separate repositories read each other's memory. See [ways of working](ways-of-working.md#topologies-where-the-framework-lives).

## Managed and owned files

**Managed** files come from the framework and are replaced on upgrade: `.framework/`, the generated agents, skills, prompts, instructions and hooks, `.githooks/`, `AGENTS.md`. Their hashes are pinned in `.framework/framework.lock`, `fw doctor` reports local edits, and `fw upgrade` merges them three ways. **Owned** files are yours: `project/` (settings, policy, overlays, mappings, profiles, connectors), `memory/` and `prototypes/`. The framework never overwrites them. See [upgrading](upgrading.md).

## Memory

The memory is a folder of Markdown files with YAML front-matter, one file per item, grouped by type:

- `memory/spec/`: features, requirements, decisions (ADRs), design elements, test cases, prototypes, findings, risks and, for iterative methods, iterations.
- `memory/knowledge/`: project and per-component knowledge, rules, learnings and preferences.
- `memory/ledger/`: the record of everything that happened to each item.

Every item has a stable ID such as `REQ-CART-K7Q2` (prefix, area, four random characters) and every criterion, flow or claim inside it has a sub-ID such as `REQ-CART-K7Q2.AC2`. Code and tests carry these IDs as **trace tags**; that is how the framework knows what is implemented and tested. See [memory](memory.md).

### The ledger

Approvals, attestations, overrides, evidence, publish records, gate results and hand-offs are **events** in `memory/ledger/<ITEM>/<session>.jsonl`, not fields an agent could edit. One file per item per session means two people or agents never write the same file, and the `merge=union` attribute lets git merge ledger files without conflicts. The engine folds events into the item's view when it needs them, and `fw audit` finds item changes that have no matching ledger record.

### The index

`.fw-cache/index.sqlite` is a derived graph index of the memory (nodes, typed edges, full-text search, optional embeddings, code links). It is never committed; any machine rebuilds it from the Markdown in seconds. It powers `fw search`, impact queries, context packs and the dashboard.

## Lifecycle and gates

Items move through lifecycles defined by the document profile. A requirement goes:

```text
draft --G1--> specified --G2--> designed --G3--> built --G4--> verified --G5--> accepted
```

A **gate** is a list of checks (deterministic tests on memory, code and evidence) plus the approvals it needs. `fw move` runs the gate; it refuses while a check fails, unless someone records a visible, expiring **override** with reason, risk and the failing output. When checks fail, the item loops back to the state that matches the cause (a design gap goes back to `specified`, a failed build stays `designed`). See [gates](gates.md).

## Roles, agents and skills

Seven roles do the work: the **conductor** (routes work and keeps the queue moving), **business analyst**, **requirements engineer**, **architect**, **developer**, **verifier** and **UX prototyper**. Four have a **strong** variant on a stronger model for hard cases, and seven **helpers** do narrow chores on the lightest model (reading logs, fixing lint, tagging tests, writing tracker entries, extracting learnings, researching, critiquing design). Each role has a write scope: a developer writes code and tests but cannot rewrite a requirement; a requirements engineer writes requirements but not code.

**Skills** are packaged procedures (`SKILL.md` plus references and templates). Agents load a skill only when its "Use when …" description matches the task, so instructions stay short and cheap. The routing workflow names the next step and the skill for it in every context pack. See [agents and skills](agents-and-skills.md).

## Context packs

`fw context <ID> --for <role>` returns a summary of what that role needs, within a token budget (3,000 by default, 4,000 for developers and 6,000 for verifiers; a typical pack uses far less, often 600 to 900) for that item: the statement, criteria, linked design, code locations, untested criteria, the last build, findings, overrides and the next step with its skill. Hooks inject it at session start and whenever a prompt mentions an ID. Light models do most of the work because they never have to read the whole memory.

## Evidence

After a push, a background watcher asks the CI and quality tools (through connectors) for the results **of that commit**, writes a short digest and puts it in front of the agent at its next prompt. Gate checks read evidence records from the ledger: build per slice, static checks, red-green proof, tests, quality gate, mutation score, smoke tests, render checks. See [evidence and connectors](evidence-and-connectors.md).

## Deliverables and projections

Any document of the document set (an SRS, a design description, a test specification, a PRD, your own) is **generated** from memory with `fw generate`. Items can also be **projected** into outside systems (Jira stories with subtasks, Polarion work items, Azure DevOps work items, GitHub or GitLab issues) through mapping files; publishing is a dry run unless someone passes `--apply`. See [publishing](publishing.md).

## Ways of working

What the framework enforces comes from four composable **profiles**: a document set, a methodology, a team shape and a repository topology. A project picks one of each in `project/fw.config.json`, and can extend any of them with its own profile file. See [ways of working](ways-of-working.md).

## Guardrails and preferences

Out of the box nearly everything is allowed. **Guardrails** (policy files in layers: organisation, federation parent, project, team, local) add limits: shell commands to deny or confirm, paths to protect, roles' write scopes, models allowed, approval rules, autonomy ceilings, connector write rules. A lower layer can **lock** a key so higher layers may only tighten it. **Preferences** are softer: recorded tastes ("prices use tabular numerals") that agents apply and can learn, and that guardrails can lock or forbid. See [guardrails](guardrails.md) and [preferences](preferences.md).

## Autonomy

Agents can work at four levels, from A0 (a person drives every step) to A3 (agents run end to end within a contract and budget, a person reviews the result). Every autonomous run has a **contract** (goal, scope, protected files, acceptance, verify commands, budget, decisions reserved for people) and ends with a **receipt** that proves the verify commands passed on the final code. A single kill switch stops all automation. See [autonomy](autonomy.md).
