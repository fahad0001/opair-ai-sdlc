# ADR 0002: Approvals and evidence are ledger events, not fields

Status: accepted (4.0.0)

## Context

If an approval or a test result is a field in a file an agent can edit, nothing stops an agent from writing "approved". Records also need actor, session, time and the version they refer to.

## Decision

Approvals, attestations, overrides, evidence, publish records and gate results are appended by the engine to memory/ledger/<ITEM>/<session>.jsonl. The engine folds them into the item's view when it needs them. Item writes record a content hash so fw audit can find unrecorded edits.

## Consequences

Agents cannot forge records through file edits (the ledger is read-only to them). One file per item per session means no two writers share a file and git merges ledgers with merge=union. Reading an item's full state needs the fold, which the engine does.
