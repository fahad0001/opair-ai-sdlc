---
name: arch-configure-rules
description: "Use when an architecture or coding rule must be checkable: writes RULE- items (import boundaries, forbidden imports, layering, naming) that checks and the developer follow."
license: MIT
---

# Configure architecture rules

`fw propose new:rule --title "UI may not import the data layer directly" --set check=import-boundary --set from="src/ui/**" --set 'forbid=["src/data/"]' --set severity=error --section "Rule=..." --section "Why=..." --link decided-by=<ADR>`
- What is checkable is a rule; why is a decision; the overview is a knowledge card.
- G3 reads architecture-rules evidence (your CI or lint step reports it with `fw evidence add <REQ> --type architecture-rules --result pass|fail`).
