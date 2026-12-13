# ADR 0007: One hub per project, code repos as spokes

Status: accepted (4.0.0)

## Context

Specifications serve several code repos (frontend, backend, tests). Copying the framework into every repo leads to drift; putting code into the spec repo is not an option for most teams.

## Decision

The spec repo is the hub: it holds the framework, the memory and the prototypes. Code repos hold a small link file and trace tags. A multi-root workspace opens them together; the launcher finds the hub from any folder. Other layouts (single repo, monorepo, federated hubs) are profiles of the same model.

## Consequences

One memory and one framework version per project. People need the workspace (or the launcher) for full behaviour; a code repo opened alone still gets the git hook checks.
