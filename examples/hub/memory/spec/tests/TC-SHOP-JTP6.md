---
id: TC-SHOP-JTP6
type: test
title: Browse products leaves the empty cart
state: draft
version: 1
links:
  verifies:
    - REQ-SHOP-W31A.AC2
created: 2026-12-13T16:03:19.270Z
updated: 2026-12-13T16:03:19.270Z
author: carol
level: unit
slice: frontend
---

## Objective

Covers REQ-SHOP-W31A.AC2

## Steps

Given the empty state
When "Browse products" is selected
Then the product list opens

## Expected results

As stated in the criterion
