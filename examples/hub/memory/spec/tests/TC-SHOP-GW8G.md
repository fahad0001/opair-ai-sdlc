---
id: TC-SHOP-GW8G
type: test
title: Empty cart shows the empty state
state: draft
version: 2
links:
  verifies:
    - REQ-SHOP-W31A.AC1
created: 2026-12-13T16:03:19.141Z
updated: 2026-12-13T16:03:19.794Z
author: carol
automatedId: src/cart/CartPage.test.tsx
level: unit
slice: frontend
---

## Objective

Covers REQ-SHOP-W31A.AC1

## Steps

Given an empty cart
When the cart page opens
Then the empty state and "Browse products" are visible

## Expected results

As stated in the criterion
