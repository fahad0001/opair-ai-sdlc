# ADR 0004: A derived SQLite graph index

Status: accepted (4.0.0)

## Context

Context packs, search, impact and the dashboard need fast queries over links, text and code tags, without a server.

## Decision

Use Node's built-in node:sqlite for a local index (nodes, typed edges, FTS5, optional vectors, code links), rebuilt by content hash from the files, never committed, with a JSON fallback.

## Consequences

No runtime dependency and no service to run. Node 22.13 or later is needed for SQLite; older versions work slower on the JSON index. Embeddings are optional and off by default.
