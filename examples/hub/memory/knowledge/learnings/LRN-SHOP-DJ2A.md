---
id: LRN-SHOP-DJ2A
type: learning
title: Floats crept into money arithmetic
state: candidate
version: 1
owner: bob
links:
  learned-from:
    - VER-SHOP-025X
  relates-to:
    - RULE-SHOP-QF2N
created: 2026-12-13T16:03:24.247Z
updated: 2026-12-13T16:03:24.247Z
author: bob
diagnosis: other
remedy: doc
scope: product
---

## What happened

Decimal prices from the price service were multiplied as floats.

## Remedy

Rule RULE-SHOP-QF2N applies to every service boundary; convert to minor units on input and add a property test for totals.
