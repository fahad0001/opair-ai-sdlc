# ADR 0009: Evidence is matched to the pushed commit and summarised

Status: accepted (4.0.0)

## Context

Agents act on build results, but full CI logs flood context, and "the latest build" can belong to someone else's commit.

## Decision

After a push, a background watcher asks each evidence connector for results of that exact commit, writes a digest of at most 2 KB and records typed evidence on the items the push concerns. Gates read evidence from the ledger.

## Consequences

Agents get the failure that matters in a few lines. Evidence connectors need commit-level APIs (most CI and quality tools have them). A CI that builds merge commits instead of pushed commits needs configuration or manual evidence.
