---
name: ux-motion-design
description: "Use when adding or reviewing animation and transitions: purposeful motion with durations, easings and reduced-motion support."
license: MIT
---

# Motion

Motion explains change: where something came from, where it went, what responded to the user. It never decorates by default.

## Tokens (from DESIGN.md / design/tokens.css)
Durations: instant 80 ms · quick 150 ms · base 220 ms · slow 320 ms · deliberate 480 ms. Easing: standard `cubic-bezier(0.2,0,0,1)`, enter `cubic-bezier(0,0,0.2,1)`, exit `cubic-bezier(0.4,0,1,1)`. Springs: snappy (stiffness 500, damping 32), gentle (180, 26), bouncy (300, 14). Stagger 30 ms, capped at 240 ms.

## Rules
- Animate `transform` and `opacity`; never width/height/top/left/margin.
- Small things fast, large surfaces slower; UI feedback under 500 ms; exits ~70% of the entrance duration.
- Springs for direct manipulation (drag, toggles, press); curves for system transitions.
- Every animation has a reduced-motion version (fade or none). Never convey meaning only through motion.
- No parallax or large zooms by default (vestibular triggers); scroll-linked effects are optional enhancements.
- Do not animate text people are reading or numbers they are comparing; loading motion appears only after 300 ms.

## Implementation
- **CSS**: `transition: transform var(--duration-quick) var(--ease-standard), opacity …;` plus `@media (prefers-reduced-motion: reduce) { … }`. View Transitions for route/state changes with a no-JS fallback.
- **Motion (React)** — `npm i motion`, `import { motion, AnimatePresence, MotionConfig } from "motion/react"`:
  - wrap the app in `<MotionConfig reducedMotion="user">`;
  - `<motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 500, damping: 32 }} />`;
  - `<AnimatePresence>` around elements that unmount so exits can play;
  - `layout` / `layoutId` for reorders and shared-element transitions;
  - `useScroll` + `useTransform` for progress-linked effects; `useReducedMotion()` to swap in fades.
- **Vanilla**: `import { animate } from "motion"; animate(el, { opacity: [0, 1] }, { duration: 0.22 })`. **Vue**: `motion-v`.
- Motion docs are available to agents at motion.dev (llms.txt) and through its MCP server.
See references/recipes.md. The design check flags `transition: all`, layout-property animation and missing reduced-motion handling.
