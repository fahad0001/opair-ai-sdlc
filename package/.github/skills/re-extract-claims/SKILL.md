---
name: re-extract-claims
description: "Use when a prototype declares claims: turns each claim into criteria, flows or error cases of a requirement, or rejects it with a reason; G1 refuses while claims are open."
license: MIT
---

# Extract prototype claims

1. `fw show <PROTO> --section Claims` lists CLM1..n.
2. For each claim: add it to a requirement (criterion, flow or error case) and link `derives-from: <PROTO>.<CLMn>` (`fw propose <REQ> --link derives-from=<PROTO>.CLM2`), or mark it in the prototype as `CLM3 rejected: <reason>` (the UX prototyper or a person edits the prototype).
3. `fw check G1 <REQ>` shows any claim still open.
