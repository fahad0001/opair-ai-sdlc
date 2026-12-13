# ADR 0010: Outside documents and items are projections

Status: accepted (4.0.0)

## Context

Teams must deliver specific documents (an SRS, a design description, a PRD, their own formats) and keep trackers and ALM tools current, without maintaining the same content twice.

## Decision

Deliverables are generated from memory; outside items are projected through mapping files, created as drafts, updated by payload hash and remote ID, and never moved through the outside tool's workflow. Publishing is a dry run unless --apply is given.

## Consequences

One source of truth and no double maintenance. The outside tool keeps its own review and approval workflow. Each organisation adapts field mappings once in project/mappings.
