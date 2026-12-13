---
name: shared-publish
description: "Use only when a person asks to publish to an outside tool (document system or tracker): dry run, show the diff, publish as drafts after approval, then pull states back."
license: MIT
disable-model-invocation: true
---

# Publish projections (slash command only)

1. `fw publish <deliverable> --dry-run` shows the payloads and the diff against what was published (create, update, unchanged) and any item that fails its mapping.
2. A person reviews and approves. Agents never publish without that approval; the pre-tool hook asks.
3. `fw publish <deliverable> --apply` sends drafts with the person's own token from `.env`. The target's own workflow takes items from draft to approved; fw never moves a workflow state.
4. `fw pull <deliverable>` brings back remote IDs, review states and drift. Drift (someone edited a published field in the tool) opens a change proposal; it is neither overwritten nor silently accepted.
Mapping problems are fixed in `project/mappings/<target>/<doc>.yaml`, not in the payload.
