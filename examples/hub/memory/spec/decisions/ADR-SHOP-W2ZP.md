---
id: ADR-SHOP-W2ZP
type: decision
title: The backend computes cart totals
state: accepted
version: 2
owner: bob
links:
  affects:
    - REQ-SHOP-DEYP
created: 2026-12-13T16:03:22.006Z
updated: 2026-12-13T16:03:22.291Z
author: bob
reversible: costly
scope: product
---

## Context

Totals must match what checkout charges; prices and stock live in the backend.

## Options

1. Compute totals in the UI: fast, but can disagree with checkout.
2. Compute totals in the backend and return them with each change: one source of truth, one round trip per change.

## Decision

Option 2, chosen by bob (architect). The UI shows "updating" while the request runs.

## Consequences

One request per quantity change; debounce the stepper by 300 ms.
