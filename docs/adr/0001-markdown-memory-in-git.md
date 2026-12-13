# ADR 0001: Memory is Markdown in git

Status: accepted (4.0.0)

## Context

Projects need specifications, decisions and knowledge that people and agents both read and change, with history, review and offline work. Databases or SaaS tools add servers, accounts and sync problems, and agents read files well.

## Decision

Every memory item is a Markdown file with YAML front-matter in the hub's git repository. Indexes and caches are derived from the files and never committed.

## Consequences

Reviews, branches, history and offline work come from git. Any machine can rebuild the index. Concurrency needs care (see ADR 0008). Very large memories need the index for speed, not for correctness.
