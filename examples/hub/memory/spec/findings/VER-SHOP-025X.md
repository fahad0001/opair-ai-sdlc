---
id: VER-SHOP-025X
type: finding
title: Totals computed with floating point
state: open
version: 1
owner: bob
links:
  affects:
    - REQ-SHOP-DEYP.AC2
created: 2026-12-13T16:03:24.124Z
updated: 2026-12-13T16:03:24.124Z
author: verifier
cause: code-defect
severity: major
---

## Finding

The price service returns decimal prices; the cart multiplied them as floats, so one total was off by a fraction of a cent.

## Evidence

Backend build #17: totals.test.ts expected 6497, received 6496.999 (fw evidence show a1b2c3d --repo backend)
