# Design and UX

The framework has a design kit and a UX track so that interfaces built by agents look intentional, follow the product's own design system, and turn into requirements instead of drifting away from them. Everything here is deterministic and offline: knowledge files, a lint and token generation, with an optional browser for render checks.

## The design kit

`.framework/design/knowledge/` holds the knowledge the skills and commands draw on:

| File | Contents |
| --- | --- |
| `directions.yaml` | 14 visual directions (editorial, swiss-utility, terminal-mono, soft-tactile, warm-craft, data-dense-pro, calm-clinical, luxe-minimal, playful-bold, brutalist-raw, glass-depth, retro-web, nature-organic, corporate-trust), each with mood, fit, palette rule, type, signature moves and things to avoid |
| `product-types.yaml` | 32 product types (shops, dashboards, developer tools, finance, healthcare, public services, AI products, …) with the job, the usual pattern, density, motion level, musts and anti-patterns |
| `type-pairings.yaml` | 18 font pairings with their use |
| `ux-rules.yaml` | 56 rules in three tiers: **floor** (never ship: contrast, focus, touch targets, motion safety, …), **reflex** (common machine-made defaults to avoid unless you state a reason: purple-blue gradients, icon-tile grids, three identical feature cards, …), **finish** (polish advice) |
| `motion.yaml` | motion tokens (durations, easings) and rules: motion explains change, respects reduced motion, never blocks input |
| `three.yaml` | when 3D on the web helps and how to keep it fast and accessible (React Three Fiber rules, performance budgets, fallbacks) |
| `stacks.yaml` | how tokens map onto 12 stacks (CSS variables, Tailwind theme, shadcn variables, Material, SwiftUI, Compose, …) |

```bash
fw design directions                     # list directions
fw design deal <ID> --product shop       # three different directions ranked for this item's brief and recorded preferences
fw design system --direction warm-craft --hue 32 --name "Clay & Co" --job "find and buy a piece" --audience collectors
fw design tokens                         # regenerate tokens after editing DESIGN.md
fw design search "tailwind" --domain stack
fw design rules --tier floor
```

### DESIGN.md and tokens

`fw design system` writes `DESIGN.md` (the design system in words, with front-matter holding the direction, brand hue and token overrides) and generates `design/tokens.css`, `design/tokens.json` (Design Tokens Community Group format) and `design/preview.html`. Change `DESIGN.md`, run `fw design tokens`, and never edit generated token files. Colours are computed in OKLCH so contrast holds across light and dark themes.

### The design lint

`fw design check [files]` lints HTML, CSS, JSX/TSX, Vue, Svelte and Astro files without a model or network: raw colours where a token exists, ad-hoc spacing, missing focus styles, small touch targets, missing alt text and labels, motion without a reduced-motion fallback, and the reflex patterns. The post-tool hook runs it on every UI file an agent changes and tells the agent what to fix. Floor findings must be fixed; a reflex finding can be kept with a reason, in the file (`/* fw-design-ok ai-gradient: brand guideline v3 */`) or for a set of files in `project/design-ignore.yaml`.

### Render checks

`fw design render <url|file>` opens the page at 360, 390, 768, 1024, 1280 and 1440 px (or `design.widths` in the config) when Playwright or Puppeteer is installed next to the engine or in the project. It reports horizontal overflow, low-contrast text, small touch targets on narrow screens, images without alt text, and a heading or primary action that falls below the first viewport, with screenshots under `.fw-cache/evidence/render/`. Overflow, contrast and alt text fail the check; the rest are warnings. Without a browser, the static lint still runs. Record the result with `fw evidence add <ID> --type render --result pass`.

### Redesigns

`fw design snapshot <file>` before a redesign and `fw design compare <file>` after report links, form fields, event handlers, headings, element IDs and form actions that disappeared, so a new look does not silently drop behaviour.

## The UX track

`workflows/ux-track.yaml` describes how a prototype becomes product:

1. **Build** (UX prototyper, `ux-build-prototype`): the prototype lives in `prototypes/<PROTO-ID>/` and uses the product's design system, tokens, components, lint and architecture rules from the first line; only coverage gates are relaxed.
2. **Claims** (`ux-declare-claims`): every screen, state (loading, empty, error), interaction and validation the prototype shows is written down as a claim `CLM1…n` in the prototype item.
3. **Prototype ready** (gate): the prototype builds; accessibility, design tokens and the API contract are advisory checks.
4. **Extract** (requirements engineer, `re-extract-claims`): each claim becomes criteria, flows or error cases of a requirement linked with `derives-from PROTO-….CLMn`, or is rejected with a reason. G1 refuses requirements of a feature whose prototype still has unresolved claims.
5. **Grade** (architect, `arch-grade-conformance`): keep, refactor or rewrite, per component, from rule violations, coupling, testability and design-system use.
6. **Incubate** (developer, `dev-incubate-prototype`): `fw incubate <PROTO-ID> --repo <component>` copies the kept components into the code repo on a generated branch with provenance tags; the normal gates apply from there.
7. **Freeze**: incubated components are frozen in the prototype; the next revision imports them from the product library, and design changes become a new revision plus a change proposal.

The design-critic helper reviews UI work in a fresh context with the lint and render checks. UX decisions are recorded as decisions (`ADR`) so their reasons survive.

## Where the ideas come from

The design kit was written for this framework. Its ideas were informed by several open-source projects on design systems, design rules and motion for AI-built interfaces, and by the React Three Fiber documentation for 3D; see [NOTICE](../NOTICE) for acknowledgements.
