---
name: ver-review-ui
description: "Use when verifying UI work in a fresh context: runs design lint and render checks at several widths and records findings with evidence; never edits the code."
license: MIT
---

# Review a design

Inputs: the ux-spec/story (the job), DESIGN.md, the changed files, render evidence. Not the designer's conversation.

1. **Automated**: `fw design check <files>` (floor, reflex, finish) and `fw design render <url|file>` at 360–1440 px when a browser is available (overflow, low-contrast text, small targets, hero fit, missing alt).
2. **Heuristic scores** (1–5, one sentence each):
   - Job fit and hierarchy — can a newcomer do the primary task in five seconds?
   - Clarity — labels, copy, errors say what happens and what to do.
   - Consistency — tokens, components and patterns match DESIGN.md.
   - Feedback and states — loading, empty, error, success, disabled, offline designed.
   - Accessibility — keyboard path, focus, names, contrast, reduced motion, zoom.
   - Responsiveness — layouts at phone, tablet, desktop; no clipped content.
   - Distinctiveness — does it look made for this product, or like a template?
3. **Findings**: P0 (floor violations, broken flows, dishonest content), P1 (unjustified reflex defaults, serious usability issues), P2 (polish), P3 (ideas). Each with location and a concrete fix.
4. **Verdict**: `fw attest <ID>` only when no P0/P1 remain; otherwise record findings with `fw run note` or on the item.
See references/heuristics.md for prompts per score.
