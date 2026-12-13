---
name: ver-check-mutation
description: "Use when judging test strength on changed code: runs or reads a mutation report, records the score as evidence, and turns surviving mutants into test proposals."
license: MIT
---

# Check mutation score

1. Run the stack's mutation tool on the changed files only (e.g. Stryker for JS/TS, PIT for Java, mutmut for Python), or read the CI report.
2. Record: `fw evidence add <REQ> --type mutation --result pass|fail --metric score=<percent> --slice <component>`.
3. `gates.mutationOnChanged` decides: `mode: report` warns, `mode: gate` blocks G4 below `breakBelow`.
4. For each surviving mutant that matters, propose a test (finding with `cause: test-gap`).
