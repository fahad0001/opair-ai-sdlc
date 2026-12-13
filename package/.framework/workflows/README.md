# Workflows

| File | What it defines | Used by |
| --- | --- | --- |
| `delivery.yaml` | The end-to-end flow: stages, agents, gates, hand-offs, failure loops, change path | conductor, dashboard (timeline, slices), docs |
| `routing.yaml` | Next step and skill per role, type, state and condition; findings routed by cause | `fw context`, conductor, stop hook |
| `autonomy.yaml` | Autonomy levels A0 to A3, unattended provisions, the prove-it loop | `fw run`, conductor, policy |
| `ux-track.yaml` | Prototype build, claims, Prototype ready, extraction, conformance, incubation, freeze | UX prototyper, requirements engineer, architect, developer |
| `evidence.yaml` | Build and quality feedback after a push: trigger, wait, fetch, digest, deliver | evidence watcher, hooks |
| `consolidation.yaml` | Merging several memories into one hub | `fw consolidate` |

The lifecycles and gate checks themselves live in the document profile (`profiles/documents/canonical.yaml`), because a document set may add types and gates; `fw way` prints the composed result. Projects add routing rules in `project/overlays/routing.yaml` and may only tighten gates.
