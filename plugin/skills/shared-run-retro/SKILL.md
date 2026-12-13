---
name: shared-run-retro
description: "Use when running the retro job or turning a recurring failure into a lesson: fw retro counts gate failures, findings by cause, loops and overrides, and proposes learning cards for a person to curate."
license: MIT
---

# Run the retro

1. `fw retro [--since <date>]` writes `.fw-cache/out/retro-<date>.md` and creates candidate learning cards (`LRN-`) for recurring failures.
2. With the `learning-extractor` helper, sharpen each candidate: what happened, why (could not see, act or detect; spec unclear; test wrong), and the remedy that makes it the last time (a rule, gate check, test, hook, skill, preference or doc).
3. A person moves useful cards to active and applies the remedy. Framework-scoped lessons (`scope: framework`) go upstream: `fw upstream` bundles them for the framework maintainers.
