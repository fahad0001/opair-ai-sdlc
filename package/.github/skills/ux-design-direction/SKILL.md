---
name: ux-design-direction
description: "Use when a screen, page or product needs a visual direction before building: picks a named direction, type pairing and palette from the knowledge base and records it as a UX decision."
license: MIT
---

# Design direction

Structure comes from the job a page does; the look comes from the product, the audience and the brand. Defaults (one sans everywhere, purple-blue gradients, icon tiles, three-card feature grids) come from nowhere and say nothing.

## 1. Context first (read before asking)
- `fw context <ID> --for <role>`: needs, personas, features, decisions, `ui-design` / `motion` / `copy` preferences.
- `DESIGN.md` if present (then you are extending, not choosing).
- Existing UI: fonts, colours, framework, components already in the code.
Ask only what is missing, at most four questions: who uses it and in what situation; the one job the screen must do; brand constraints (logo, colours, voice); what **real** material exists (copy, photos, screenshots, numbers).

## 2. Deal three directions
`fw design deal <ID> [--product <type>]` ranks directions from the knowledge base (`fw design directions`) by fit to the product type, density and motion level, and the brief's words; it keeps the three different from each other and reflects recorded design preferences. Present each with: mood, why it fits, type pairing, palette rule, two signature moves, two don'ts. Recommend one.

## 3. Decide and record
- Create a decision item (Context: job, audience, constraints; Options: the three; Decision; Consequences).
- If the person states a taste ("warmer", "no serif"), record it as a `ui-design` preference (shared-record-preference).
- Continue with ux-design-system to write DESIGN.md and tokens.

Product types known to the kit include dashboards, developer tools, finance, healthcare, shops, marketplaces, portfolios, docs, public services, AI products, games, internal tools, analytics and more: `fw design search "<words>" --domain product`.
