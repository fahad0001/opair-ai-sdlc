---
name: re-elicit-requirement
description: "Use when a need, feature scope or prototype behaviour must become one well-formed requirement: one statement, rationale, source and owner."
license: MIT
---

# Elicit a requirement

1. One requirement states one thing: "[When <condition>,] the <system> shall <response>". Split compound needs.
2. Record the rationale and the source (person, document, prototype claim).
3. Create it under its feature: `fw propose new:requirement --title "..." --set feature=<FEAT> --link refines=<FEAT> --set 'owner={"human":"<named person>"}' --set priority=P2 --set verification=test`.
4. Set `slices` to the code repos that will implement it (e.g. `[frontend, backend]`).
5. Continue with criteria (skill `re-write-criteria`).
