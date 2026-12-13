---
name: dev-incubate-prototype
description: "Use when a graded prototype moves into a code repo: runs fw incubate on a generated branch, reviews the moved components and opens the pull request under the normal gates."
license: MIT
---

# Incubate a prototype

1. The prototype passed Prototype ready and the architect confirmed the Conformance grades.
2. `fw incubate <PROTO> --repo <component> --dry-run` shows the plan; then without `--dry-run`.
3. On the branch: run the product's tests and lint; refactor what the grades say; screenshot baselines are under `tests/visual/baselines/<PROTO>/`.
4. Commit with the requirement IDs, push, open the pull request (`fw pr-summary`). Then freeze the prototype: `fw move <PROTO> frozen`; later revisions import from the product's component library.
