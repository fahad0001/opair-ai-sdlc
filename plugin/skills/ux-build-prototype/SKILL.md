---
name: ux-build-prototype
description: "Use when building or revising a prototype in the prototype workspace: uses the product's design system, tokens, components and rules, with relaxed coverage, and keeps the prototype node current."
license: MIT
---

# Build a prototype

1. `fw context <PROTO> --for ux-prototyper`. Work in `prototypes/<PROTO-ID>/`.
2. Use the product's design system, tokens and component library; the same lint and architecture rules apply (coverage is relaxed).
3. Mock data comes from the shared API contract, not invented shapes.
4. Keep the node current: Screens, States (loading, empty, error), Interactions (skill `ux-declare-claims`).
5. `fw check prototype-ready <PROTO>`: the build must pass; accessibility, tokens and contract checks are advisory.
