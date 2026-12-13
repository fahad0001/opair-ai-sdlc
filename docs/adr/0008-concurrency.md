# ADR 0008: Optimistic versioning across machines, locks on one machine

Status: accepted (4.0.0)

## Context

Several people and agents change the memory at once, on one machine and across many. Central locking would need a server.

## Decision

Every write carries the version it was based on (compare-and-set) and merges three ways at field and section level when changes do not overlap. On one machine, leased locks (atomic exclusive create) with wait-die and journaled transactions give isolation and crash safety. Across machines, a git merge driver merges items and resolves ID clashes by renumbering one side.

## Consequences

No server and no lost updates. Real conflicts surface as conflicts, inside the section that conflicts. Locks are advisory outside fw, which is why agents' file edits to memory go through fw by default.
