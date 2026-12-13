---
id: REQ-SHOP-WFDH
type: requirement
title: Undo a line removal
state: draft
version: 1
owner:
  human: alice
priority: P1
links:
  refines:
    - FEAT-SHOP-NTC0
  derives-from:
    - PROTO-SHOP-996D.CLM3
created: 2026-12-13T16:03:18.450Z
updated: 2026-12-13T16:03:18.450Z
author: alice
category: functional
feature: FEAT-SHOP-NTC0
level: software
slices:
  - frontend
verification: test
---

## Statement

When the shopper removes a line, the cart page shall offer to undo the removal for 5 seconds.

## Acceptance criteria

AC1: Given a removed line, when the shopper selects "Undo" within 5 seconds, then the line returns with its quantity.
