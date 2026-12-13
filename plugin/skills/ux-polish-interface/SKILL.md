---
name: ux-polish-interface
description: "Use when a working UI needs the finishing pass: states, focus, spacing rhythm, copy, contrast, motion; records render evidence."
license: MIT
---

# Polish an interface

## Harden
- Content extremes: empty, one, many, very long words and titles, missing images, 40% longer strings (translation), RTL layouts, user-generated content with emoji and markup.
- Network: slow (skeletons after 300 ms), failing (retry with explanation), offline, partial data; double-submit protection; optimistic updates with undo for reversible actions.
- Input: keyboard only, touch, pen, screen readers, zoom to 200%, high-contrast mode.

## Clarify copy (UX writing)
- Buttons say what happens: "Save changes", "Send invoice" — not "OK", "Submit", "Get started".
- Errors: what went wrong, why if useful, how to fix — next to the field, announced to assistive tech.
- Empty states: what this area is for and the one next action.
- Consistent terms with the product's domain language; no exclamation-mark enthusiasm, no blame.

## Adapt
Phones (thumb zone, bottom actions), tablets, large screens (do not stretch text beyond 72ch), print styles for documents, reduced motion and reduced transparency.

## Optimise
Images sized and declared (width/height or aspect-ratio), modern formats, lazy below the fold; fonts self-hosted with `font-display: swap` and subset; no layout shift from late content; animate only transform and opacity; avoid shipping unused component libraries.

## Onboard
First run: show the product's value with the user's own data as soon as possible; progressive disclosure over tours; sample data clearly labelled.

Re-run `fw design check` and the render check; attach evidence (`fw evidence add <ID> --type render --result pass --summary "<what you checked>"`).
