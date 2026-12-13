---
id: REQ-SHOP-DEYP
type: requirement
title: Quantity change updates the total
state: designed
version: 5
owner:
  human: alice
priority: P1
links:
  refines:
    - FEAT-SHOP-NTC0
  derives-from:
    - PROTO-SHOP-996D.CLM2
  decided-by:
    - ADR-SHOP-W2ZP
created: 2026-12-13T16:03:18.321Z
updated: 2026-12-13T16:03:23.651Z
author: alice
category: functional
designImpact:
  required: true
  reason: new interaction and a new API contract
  decisions:
    - ADR-SHOP-W2ZP
  elements:
    - DES-SHOP-E7D5
feature: FEAT-SHOP-NTC0
level: software
slices:
  - frontend
  - backend
verification: test
---

## Statement

When the shopper changes the quantity of a line, the cart shall update the line price and the cart total.

## Acceptance criteria

AC1: Given a line with quantity 1 at 1999 cents, when the shopper sets quantity 3, then the line shows 5997 cents and the total updates.
AC2: Given any quantity change, when the backend answers, then the total equals the sum of line prices in minor units.

## Unhappy flows

UF1: the backend is slow; the stepper stays usable and the total shows "updating".

## Error cases

ERR1: the backend rejects the quantity (stock); the previous quantity is restored with a message.

## Edge cases

EDGE1: quantity 0 removes the line (see removal).
