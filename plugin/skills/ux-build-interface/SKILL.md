---
name: ux-build-interface
description: "Use when building or changing UI code: works inside the design system, avoids generic AI-looking defaults, and passes the design lint floor before handing over."
license: MIT
---

# Build an interface

## Before code
- Read DESIGN.md and the ux-spec/story; `fw prefs <ID>`.
- Pre-flight: framework and component library in use, existing tokens, fonts, real copy and images available. Missing real material → ask, or use clearly marked placeholders tracked as tasks. Never invent statistics, testimonials, customer logos, awards, prices or photos.

## Build order
1. **The job first**: the primary task or the hero (what the page is for) — a booking page centres booking, a shop centres buying, a dashboard centres the exception that needs action.
2. Render it and look (or run `fw design render`), fix, then build the rest.
3. **States** for every data view: empty (with the next action), loading (skeleton after 300 ms), error (what happened, how to recover), success, offline/permission where relevant.
4. **Responsive** from 360 px up; no horizontal scroll; the primary action visible in the first viewport; touch targets ≥ 44 px on phones.
5. **Accessible by construction**: native elements (button, a, label, input, dialog), visible focus, labels for every control, alt text, heading order, colour never alone, keyboard path, reduced motion.

## Check before "done"
```bash
fw design check src/routes/checkout       # floor = must fix; reflex = fix or justify; finish = polish
fw design render http://localhost:5173/checkout   # when Playwright/Puppeteer is available
```
Justify a deliberate reflex choice inline: `/* fw-design-ok gradient-text: brand wordmark per guideline 4.2 */`. Floor findings cannot be justified (except a sourced claim).
For redesigns, protect what must survive: `fw design snapshot <file>` before, `fw design compare <file>` after (links, form fields, handlers, headings, ids).

## The tells to avoid
Purple-to-blue gradients; gradient headline text; one font for everything; emoji as icons; an uppercase label above every heading; one coloured word per headline; icon tiles above every card; cards inside cards; glass blur everywhere; grey text on colour; centred paragraphs; "Get started / Unlock / Supercharge" copy; lorem ipsum and stock photos; a closing signup on every page; a hero taller than the screen. See references/tells.md.
