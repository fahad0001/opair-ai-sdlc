---
name: shared-consolidate
description: "Use only when merging several memories into one hub (other repos, older framework versions, another project): import, find the base, match, three-way merge, reviewed report, apply."
license: MIT
disable-model-invocation: true
---

# Consolidate memories (slash command only)

1. Import each source into staging: `fw consolidate import <folder> --as A --importer canonical|frontmatter|csv [--map map.yaml] [--repo <git repo>]`. Custom importers: `project/connectors/importers/<name>.mjs`.
2. No shared commit between two copies? `fw consolidate find-base --source <copy> --repo <original repo> --path <memory folder>` finds the commit the copy came from (confidence shown).
3. `fw consolidate match A B`: pairs by document IDs and tracker keys, then original IDs, then title and criteria similarity; low confidence goes to review.
4. `fw consolidate merge A B --base BASE`: one-sided changes are taken; both-sided are conflicts; one requirement held by two components becomes one requirement with both slices.
5. `fw consolidate report` → resolve each conflict with the owner (`fw consolidate resolve "<key>" --take a|b|base`); resolutions are kept, so re-runs stay resolved.
6. Re-run until cut-over, then `fw consolidate apply --yes` (writes items and `memory/aliases.csv`).
Every run is a dry run until apply.
