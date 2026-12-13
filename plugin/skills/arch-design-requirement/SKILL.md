---
name: arch-design-requirement
description: "Use when a specified requirement needs design: decides the design impact, records decisions and design elements per component, maps every criterion, and takes it to G2."
license: MIT
---

# Design a requirement (to G2)

1. `fw context <REQ> --for architect`.
2. **Design impact.** No impact: `fw propose <REQ> --set 'designImpact={"required":false,"reason":"<why>"}'` (the design document then skips it). Impact: continue.
3. **Decisions** for real choices (skill `arch-write-decision`); **design elements** per component: `fw propose new:design --title "..." --set component=frontend --link satisfies=<REQ>.AC1,<REQ>.AC2 --section "Description=..." --section "Interfaces=..."`.
4. Record them on the requirement: `--set 'designImpact={"required":true,"decisions":["ADR-..."],"elements":["DES-..."]}'`.
5. Refine test cases so every criterion and error case has one (skill `re-derive-tests`).
6. `fw check G2 <REQ>`; approve as architect when it passes (`fw approve <REQ> G2 --role architect`).
