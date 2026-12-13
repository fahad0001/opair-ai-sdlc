---
name: re-import-requirements
description: "Use when requirements exist in another tool or document (ALM, tracker, Word, CSV, wiki): imports them through a connector or importer, keeping their IDs as aliases."
license: MIT
---

# Import requirements

1. From a document folder or export: `fw consolidate import <folder|file.csv> --as <label> --importer frontmatter|csv --map map.yaml`, then `match`, `merge`, `report`, `apply` (skill `shared-consolidate`, a person runs it).
2. From a connected tool: `fw pull <deliverable>` brings back states and IDs of what was published; for a first import use the tool's export and the importer.
3. Every imported item keeps the original ID as an alias, so references in the tool still resolve (`fw query aliases <ID>`).
4. Run `fw check G1` on imported requirements: imports are drafts until they pass.
