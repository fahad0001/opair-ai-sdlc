---
id: TC-SHOP-26XP
type: test
title: Cart request failure offers retry
state: draft
version: 1
links:
  verifies:
    - REQ-SHOP-W31A.ERR1
created: 2026-12-13T16:03:19.403Z
updated: 2026-12-13T16:03:19.403Z
author: carol
level: unit
slice: frontend
---

## Objective

Covers REQ-SHOP-W31A.ERR1

## Steps

Given the cart request fails
When the page opens
Then an error and a retry action are shown

## Expected results

As stated in the criterion
