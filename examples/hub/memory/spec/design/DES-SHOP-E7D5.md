---
id: DES-SHOP-E7D5
type: design
title: CartLine quantity stepper
state: draft
version: 1
owner: bob
component: frontend
links:
  satisfies:
    - REQ-SHOP-DEYP.AC1
  decided-by:
    - ADR-SHOP-W2ZP
created: 2026-12-13T16:03:22.415Z
updated: 2026-12-13T16:03:22.415Z
author: bob
viewpoint: structure
---

## Description

CartLine renders a stepper (1..99). Changes are debounced by 300 ms, sent to PATCH /cart/lines/:id and the returned line and total replace local state.
