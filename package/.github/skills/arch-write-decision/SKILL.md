---
name: arch-write-decision
description: "Use when a design, UX or process choice must be recorded: context, at least two options with trade-offs, the decision and its consequences, scoped to a component."
license: MIT
---

# Write a decision record

`fw propose new:decision --title "<what was decided>" --set scope=product|ux|process|architecture --set component=<shared|frontend|...> --section "Context=..." --section "Options=1. ... (pros, cons)\n2. ..." --section "Decision=..." --section "Consequences=..." --link affects=<REQ>`
- Real options only; the rejected ones say why.
- Framework decisions never go here: they belong in the framework repo (`docs/adr`).
- `fw check decision-ready <ADR>` then the architect approves; superseding: new decision with `--link supersedes=<old>`.
