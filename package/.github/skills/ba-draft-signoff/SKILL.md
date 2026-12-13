---
name: ba-draft-signoff
description: "Use when a feature or requirement is ready for acceptance: generates the sign-off pack (gates, approvals, overrides, evidence) and drafts the sign-off section for the owner."
license: MIT
---

# Draft the sign-off

1. `fw signoff <FEAT-ID or REQ-ID>` writes `memory/baselines/signoff/<ID>.md` (committed with the memory) and records it as evidence.
2. Check: every requirement verified, overrides named with risk and expiry, projections published with no drift.
3. Draft the feature's **Sign-off** section (`fw propose <FEAT-ID> --section "Sign-off=..."`) and ask the owner to approve G5 or feature-signoff. The owner decides; you never approve.
