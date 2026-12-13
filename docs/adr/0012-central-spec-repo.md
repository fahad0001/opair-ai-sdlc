# ADR 0012: A central spec repo holds several projects with one installation

Status: accepted (4.0.0)

## Context

Some organisations keep every project's specifications in one repository: one place to review, one set of permissions, one framework version. Installing the framework per project inside that repository would duplicate the managed files and let versions drift; a single shared memory would mix IDs, locks and gates across projects.

## Decision

A `central` topology installs the framework once at the repository root and keeps each project in a folder under `projects/<key>/` with its own `project/` settings and `memory/`. Projects are federation children of the root, so they inherit its policy and profiles and read each other's items as `KEY:ID`, while each writes only its own memory. The project is chosen by the folder, `--project`, `FW_PROJECT` or a code repo's link; hooks at the root infer it from the files an agent touches. Install, upgrade, the lock and git hooks resolve to the root installation; root files and every project's ledger stay read-only for agents working in a project.

## Consequences

One framework version and one guardrail baseline for all projects, separate IDs, gates and concurrency per project, and no copying. Agents started at the root need the project named (the workspace file sets `FW_PROJECT`); without it, commands work on the root, whose memory holds what every project shares.
