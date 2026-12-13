---
name: ux-design-system
description: "Use when the project needs design tokens or a DESIGN.md (colour, type, spacing, radius, motion) generated from a direction, or regenerated after DESIGN.md changed."
license: MIT
---

# Design system

## New system
```bash
fw design system --direction warm-craft --hue 32 --name "Clay & Co" --job "find and buy a piece" --audience "collectors"
```
Writes `DESIGN.md` (front-matter tokens + sections: visual theme, colour roles with contrast ratios, typography scale, components with states, layout, depth, do's and don'ts, responsive behaviour, motion, agent prompt guide) and `design/tokens.css`, `design/tokens.json` (DTCG), `design/preview.html`.
Change the front-matter (colours, fonts, radius) and run `fw design tokens` to regenerate. Never edit generated token files.

## Wire tokens into the stack
`fw design search "<stack>" --domain stack` — for example Tailwind theme variables, shadcn CSS variables, MaterialTheme, SwiftUI asset colours. Components read tokens, never raw hex.

## Existing UI without a system
1. Inventory: fonts, sizes, colours, radii, shadows, spacing used in the code (the design check's project rules list families, sizes and hard-coded colours).
2. Cluster into a scale; pick the closest direction as a base; write DESIGN.md with the real values.
3. Map hard-coded values to tokens in small batches; verify contrast in every theme after each batch.

## Rules that keep it honest
- Every text/background pair in the roles table meets WCAG AA (body 4.5:1, large 3:1); the generator checks accent and muted text.
- At most two families plus a monospace; a real type scale; tabular numerals where numbers are compared.
- Status colours always pair with an icon or text.
- A dark theme is designed with its own tokens, not inverted.
