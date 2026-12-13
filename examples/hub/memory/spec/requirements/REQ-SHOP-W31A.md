---
id: REQ-SHOP-W31A
type: requirement
title: Empty cart state
state: accepted
version: 7
owner:
  human: alice
priority: P1
links:
  refines:
    - FEAT-SHOP-NTC0
  derives-from:
    - PROTO-SHOP-996D.CLM1
created: 2026-12-13T16:03:18.177Z
updated: 2026-12-13T16:03:21.883Z
author: alice
category: functional
designImpact:
  required: false
  reason: reuses the existing EmptyState component
feature: FEAT-SHOP-NTC0
level: software
slices:
  - frontend
verification: test
---

## Statement

When the cart has no items, the cart page shall show an empty state with a way back to the products.

## Acceptance criteria

AC1: Given an empty cart, when the shopper opens the cart page, then an empty state with a "Browse products" action is shown.
AC2: Given an empty cart, when the shopper selects "Browse products", then the product list opens.

## Unhappy flows

UF1: the cart request is slow; a skeleton is shown until it answers.

## Error cases

ERR1: the cart request fails; an error message with a retry action is shown.

## Edge cases

EDGE1: the last line is removed while the page is open; the empty state replaces the list without a reload.
