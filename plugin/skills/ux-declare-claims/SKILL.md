---
name: ux-declare-claims
description: "Use when a prototype's behaviour must be declared: lists screens, states and interactions as claims CLM1..n that the requirements engineer extracts or rejects."
license: MIT
---

# Declare claims

Each claim is one behaviour the prototype shows: `CLM1: On the cart page with no items, an empty state with a "Browse products" action is shown.` Cover every screen's states (loading, empty, error, success), validations and interactions. A helper can list routes and components so you only confirm. Write: `fw propose <PROTO> --section "Claims=CLM1: ...\nCLM2: ..."`.
