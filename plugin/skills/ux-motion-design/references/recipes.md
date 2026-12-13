# Motion recipes

**Press feedback** (buttons): scale 0.97 on press with snappy spring; no motion under reduced motion.
**Menu / popover**: enter opacity 0→1 + translateY(4px→0), 150 ms enter curve; exit 100 ms exit curve; origin at the trigger.
**Dialog**: backdrop fade 220 ms; panel opacity + scale 0.98→1, 220 ms; focus moves into the dialog after the first frame; exit faster.
**List insert/remove**: `layout` on items + `AnimatePresence`; height changes via layout animation, never animating `height` directly.
**Route change**: View Transitions API cross-fade 220 ms; shared element for the clicked card when meaningful.
**Toast**: slide 8 px + fade from the edge it lives on; auto-dismiss timer pauses on hover/focus; never the only place an error appears.
**Skeleton**: static shimmer-free placeholder under reduced motion; subtle 1.2 s pulse otherwise; shown only after 300 ms.
**Number change**: no rolling counters for values people compare; highlight the changed cell briefly instead.
**Scroll progress**: `useScroll` → a thin progress bar; skip under reduced motion.
