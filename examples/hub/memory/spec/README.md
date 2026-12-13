# Spec (L1)

| Folder | Type | ID prefix | Lifecycle |
| --- | --- | --- | --- |
| `features/` | Feature | `FEAT-` | draft → ready (Feature ready) → in-delivery → signed-off |
| `requirements/` | Requirement | `REQ-` | draft → specified (G1) → designed (G2) → built (G3) → verified (G4) → accepted (G5) |
| `decisions/` | Decision record | `ADR-` | proposed → accepted / rejected → superseded |
| `design/` | Design element | `DES-` | draft → approved |
| `tests/` | Test case | `TC-` | draft → ready → automated → passing / failing |
| `prototypes/` | Prototype | `PROTO-` | draft → ready (Prototype ready) → incubated → frozen |
| `findings/` | Finding | `VER-` | open → resolved / rejected (routed by cause) |
| `risks/` | Risk | `RSK-` | open → mitigated / accepted → closed |

A requirement keeps short facts in front-matter and long content under fixed headings; each criterion, flow and case has a sub-ID (`REQ-AREA-XXXX.AC2`). Templates: `.framework/templates/nodes/`.
