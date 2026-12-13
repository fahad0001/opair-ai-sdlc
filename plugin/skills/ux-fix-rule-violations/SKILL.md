---
name: ux-fix-rule-violations
description: "Use when the prototype or UI breaks lint, design or architecture rules: fixes each violation for the designer and explains it in plain words."
license: MIT
---

# Fix rule violations (for designers)

1. `fw design check <files>` and the repo's lint output.
2. Fix each violation; explain in one plain sentence what the rule protects (contrast for readability, tokens for consistency, import rules for maintainability).
3. Floor findings must be fixed; reflex findings need a fix or a stated reason (`fw-design-ok <rule>: <reason>`).
