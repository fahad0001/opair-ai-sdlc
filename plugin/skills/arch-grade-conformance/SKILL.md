---
name: arch-grade-conformance
description: "Use when a prototype is ready to incubate: grades each component keep, refactor or rewrite by rule violations, coupling, testability and design-system use, and confirms the grades."
license: MIT
---

# Grade prototype conformance

For each component in the prototype: run the product's lint and rules on it, check coupling to prototype-only code, testability and design-system use. Grade: **keep** (meets the rules), **refactor** (small, listed changes), **rewrite** (cheaper to rebuild). Write the grades in the prototype's Conformance section as `- keep: <path> -> <target path>` so `fw incubate` can move them, and confirm as architect.
