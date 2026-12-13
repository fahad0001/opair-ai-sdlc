---
name: shared-generate-deliverable
description: "Use when someone needs a document generated from memory (SRS, SDD, STD, a PRD, or any deliverable of the document set): renders it with fw generate; never writes documents by hand."
license: MIT
---

# Generate a deliverable

1. `fw way` lists the deliverables of the document set in use.
2. `fw generate <name> [--format md|html|json] [--out file]`; output defaults to `.fw-cache/out/`.
3. Baseline views: `fw baseline create <name>` first, then generate from it for "as of" documents.
Wrong content is fixed in memory (`fw propose`), then regenerated; never edit the output.
