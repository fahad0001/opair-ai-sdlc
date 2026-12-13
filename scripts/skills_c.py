from skills_b import S, sk

sk('arch-design-requirement', 'Use when a specified requirement needs design: decides the design impact, records decisions and design elements per component, maps every criterion, and takes it to G2.', '''
# Design a requirement (to G2)

1. `fw context <REQ> --for architect`.
2. **Design impact.** No impact: `fw propose <REQ> --set 'designImpact={"required":false,"reason":"<why>"}'` (the design document then skips it). Impact: continue.
3. **Decisions** for real choices (skill `arch-write-decision`); **design elements** per component: `fw propose new:design --title "..." --set component=frontend --link satisfies=<REQ>.AC1,<REQ>.AC2 --section "Description=..." --section "Interfaces=..."`.
4. Record them on the requirement: `--set 'designImpact={"required":true,"decisions":["ADR-..."],"elements":["DES-..."]}'`.
5. Refine test cases so every criterion and error case has one (skill `re-derive-tests`).
6. `fw check G2 <REQ>`; approve as architect when it passes (`fw approve <REQ> G2 --role architect`).
''', ['Design REQ-SHOP-PN6T', 'Does this requirement need any design?', 'Map every criterion to a design element', 'Prepare the requirement for G2', 'Record the design for the cart summary'])

sk('arch-write-decision', 'Use when a design, UX or process choice must be recorded: context, at least two options with trade-offs, the decision and its consequences, scoped to a component.', '''
# Write a decision record

`fw propose new:decision --title "<what was decided>" --set scope=product|ux|process|architecture --set component=<shared|frontend|...> --section "Context=..." --section "Options=1. ... (pros, cons)\\n2. ..." --section "Decision=..." --section "Consequences=..." --link affects=<REQ>`
- Real options only; the rejected ones say why.
- Framework decisions never go here: they belong in the framework repo (`docs/adr`).
- `fw check decision-ready <ADR>` then the architect approves; superseding: new decision with `--link supersedes=<old>`.
''', ['Record why we cache contexts for five minutes', 'Write an ADR for choosing the charting library', 'Document the decision on API pagination', 'This decision replaces ADR-SHOP-4C1D', 'Capture the UX decision for empty states'])

sk('arch-audit-codebase', 'Use when assessing a code repo against the architecture: structure, dependencies, layering, rule violations, hot spots; findings become rules, decisions or findings with evidence.', '''
# Audit a codebase

1. Map structure and dependencies with read-only tools (or the `researcher` helper for large repos).
2. Compare with rules (`fw query list --type rule`) and accepted decisions.
3. Record: checkable constraints as rules (skill `arch-configure-rules`), choices as decisions, violations as findings (`cause: design-conflict`) with file:line evidence.
4. Summarise risks and the three changes that would help most.
''', ['Audit the frontend repo architecture', 'Where does the backend break our layering rules?', 'Assess the code quality hot spots', 'Check the codebase against our decisions', 'What architectural risks does this repo have?'])

sk('arch-apply-patterns', 'Use when a design problem matches a known pattern: selects the pattern, explains the fit and trade-offs, and records it in the design element or a decision.', '''
# Apply design patterns

Name the problem first (variation, coupling, lifecycle, concurrency, data access). Choose the simplest pattern that solves it; reject patterns that add indirection without a present need. Record the choice in the design element's Description with its trade-off, or a decision when it constrains other components. Reference material: `references/patterns.md`.
''', ['Which pattern fits this plugin system?', 'How should we structure the data access layer?', 'Apply a pattern for these notification channels', 'Is a strategy pattern overkill here?', 'Design the state management for the checkout view'], refs={'patterns.md': """# Pattern notes

| Problem | Pattern | Use when | Avoid when |
| --- | --- | --- | --- |
| Behaviour varies by type or configuration | Strategy | several variants exist now | one variant today, "maybe more later" |
| Create objects whose type is decided at run time | Factory | construction is complex or conditional | a constructor call is enough |
| Many listeners to one change | Observer / events | listeners come and go | order and error handling must be strict |
| Wrap an outside system | Adapter / anti-corruption layer | the outside model differs from yours | the model is already yours |
| Add behaviour without changing a class | Decorator / middleware | cross-cutting concerns (logging, retry) | one call site |
| Coordinate a multi-step process | Saga / process manager | steps can fail and need compensation | one transaction covers it |
| Read and write models differ | CQRS | read load or shape differs strongly | simple CRUD |
| Keep UI state predictable | Single store, reducers | many components share state | local state is enough |
"""})

sk('arch-technology-blueprint', 'Use when choosing or documenting the technology stack of a component: languages, frameworks, libraries, infrastructure, with the reasons, as decisions and a knowledge card.', '''
# Technology blueprint

1. List the needs (scale, team skills, existing platforms, licences, support).
2. Compare two or three options per choice; record each real choice as a decision.
3. Summarise the stack per component in a knowledge card (`fw propose new:knowledge --set kind=architecture --set component=<name>`).
4. New dependencies are a human decision in autonomous runs (`humanDecisions: new-dependency`).
''', ['Document the frontend technology stack', 'Should we use a charting library or draw SVG?', 'Write the blueprint for the new computation service', 'Which database fits this component?', 'Record our stack choices'])

sk('arch-configure-rules', 'Use when an architecture or coding rule must be checkable: writes RULE- items (import boundaries, forbidden imports, layering, naming) that checks and the developer follow.', '''
# Configure architecture rules

`fw propose new:rule --title "UI may not import the data layer directly" --set check=import-boundary --set from="src/ui/**" --set 'forbid=["src/data/"]' --set severity=error --section "Rule=..." --section "Why=..." --link decided-by=<ADR>`
- What is checkable is a rule; why is a decision; the overview is a knowledge card.
- G3 reads architecture-rules evidence (your CI or lint step reports it with `fw evidence add <REQ> --type architecture-rules --result pass|fail`).
''', ['Make the layering rule checkable', 'Forbid importing the data layer from UI code', 'Add a naming rule for test files', 'Which architecture rules do we have?', 'Turn this decision into an enforceable rule'])

sk('arch-grade-conformance', 'Use when a prototype is ready to incubate: grades each component keep, refactor or rewrite by rule violations, coupling, testability and design-system use, and confirms the grades.', '''
# Grade prototype conformance

For each component in the prototype: run the product's lint and rules on it, check coupling to prototype-only code, testability and design-system use. Grade: **keep** (meets the rules), **refactor** (small, listed changes), **rewrite** (cheaper to rebuild). Write the grades in the prototype's Conformance section as `- keep: <path> -> <target path>` so `fw incubate` can move them, and confirm as architect.
''', ['Grade the components of PROTO-SHOP-2KDM', 'Which prototype parts can we keep?', 'Is the prototype code good enough for the product?', 'Prepare the conformance grades for incubation', 'Should the chart component be rewritten?'])

sk('dev-plan-slice', 'Use before coding a slice: plans the smallest sequence of changes in this repo that satisfies the criteria in scope, with the tests first.', '''
# Plan a slice

1. `fw context <REQ> --for developer --slice <component>`.
2. List the criteria and error cases in this slice; for each, the test to write first and the code to change (files from the pack's Code line).
3. Order: tests that fail first, smallest change per criterion, refactor last.
4. Note risks and decisions you must not make yourself (new dependency, API change): ask or block.
Keep the plan in your working notes; it is not a memory item.
''', ['Plan the frontend slice of REQ-SHOP-PN6T', 'How should I approach implementing this requirement?', 'Break this slice into steps', 'What do I change first for this requirement?', 'Plan the backend work for the checkout API'])

sk('dev-implement-slice', 'Use when writing production code for one requirement slice: smallest change per criterion, tagged tests, red then green, push, then fw check G3.', '''
# Implement a slice

1. `fw context <REQ> --for developer --slice <component>`; follow the next step it names.
2. **Red first.** For each untested criterion write the test (skill `dev-write-tests`), run it, see it fail.
3. **Smallest change** that makes it pass within this repo; no drive-by refactors outside the slice.
4. **Tag** tests with the sub-ID (`REQ-AREA-XXXX.AC2`) and commits with the requirement ID.
5. **Prove it** (skill `dev-prove-red-green`), commit in this code repo, push. The build result comes back as a digest at your next step.
6. `fw check G3 <REQ>`. Acceptance tests and the verifier's files are not yours to change; if a test is wrong, record a finding (`cause: test-gap`).
''', ['Implement REQ-SHOP-PN6T in the frontend', 'Write the code for the empty state requirement', 'Build this slice', 'Continue implementing the cart summary', 'Make the failing criteria pass'])

sk('dev-write-tests', 'Use when a criterion or error case of the current requirement has no tagged test: writes the test, tags it with the criterion ID and shows it failing before the fix.', '''
# Write tests

1. `fw context <REQ> --for developer --untested` lists the untested criteria.
2. Follow the repo's test conventions (`templates/test-tagging.md` in the skill folder for tag formats).
3. Put the sub-ID in the test name or a comment: `it('shows the empty state [REQ-AREA-XXXX.AC1]', ...)`.
4. Run the new test, confirm it fails for the right reason, and continue with the implementation.
''', ['Write tests for the untested criteria', 'AC3 has no test, add one', 'Tag a test for ERR1', 'Which criteria still need tests?', 'Write the failing test first for this requirement'], refs={'test-tagging.md': """# Tagging tests with requirement IDs

Put the sub-ID where `fw trace` can find it: the test name, a comment on the line before, or an annotation.

| Stack | Example |
| --- | --- |
| Jest / Vitest | `it('shows the empty state [REQ-SHOP-PN6T.AC1]', ...)` |
| Playwright | `test('retry after timeout @REQ-SHOP-PN6T.ERR1', ...)` |
| JUnit | `@DisplayName("REQ-SHOP-PN6T.AC2 shows one line per item")` or `// REQ-SHOP-PN6T.AC2` |
| pytest | `def test_empty_state():  # REQ-SHOP-PN6T.AC1` |
| Go | `func TestEmptyState(t *testing.T) { // REQ-SHOP-PN6T.AC1` |
| Gherkin | `@REQ-SHOP-PN6T.AC1` tag on the scenario |

Test files match the topology's test globs (`**/*.test.*`, `**/*.spec.*`, `**/tests/**`, ...).
"""})

sk('dev-tag-tests', 'Use when tests exist but are not linked to requirements: adds sub-ID tags to existing tests and sets the automated test ID on the test cases.', '''
# Tag existing tests

1. `fw query trace <REQ> --json` shows criteria without tagged tests.
2. Find the tests that already cover them; add the sub-ID to the name or a comment (formats: `dev-write-tests/templates/test-tagging.md`).
3. `fw propose <TC> --set automatedId=<path or test name>` for the matching test case.
4. `fw trace --scan` and check the criteria now show their tests. Do not tag a test that does not actually verify the criterion.
''', ['Link the existing tests to REQ-SHOP-PN6T', 'Tag these tests with requirement IDs', 'Set the automated ids on the test cases', 'Our tests are not traced, fix that', 'Which existing test covers AC2?'])

sk('dev-prove-red-green', 'Use before claiming a slice is done: proves the new tests fail on the base commit and pass on the head, and records that as red-green evidence; done means proven, not said.', '''
# Prove it: red then green

1. Run the new tagged tests on the base commit (`git stash` or a worktree of the base) and keep the failing output.
2. Run them on your head commit and keep the passing output.
3. Record: `fw evidence add <REQ> --type red-green --result pass --slice <component> --commit <sha> --summary "N new tests fail on <base>, pass on <head>"`.
4. In an autonomous run, `fw verify <REQ>` writes a signed receipt instead; the stop hook refuses "done" without a passing receipt.
A test that passes on the base proves nothing: rewrite it until it captures the change.
''', ['Prove the new tests actually catch the bug', 'Record red-green evidence for this slice', 'Am I done with REQ-SHOP-PN6T?', 'Show that the test fails before my change', 'The stop hook says not done, what do I need?'])

sk('dev-fix-from-digest', 'Use when a build digest, failing check or finding reports a problem: reads the digest, reproduces the first error, fixes the cause, and pushes again.', '''
# Fix from the digest

1. `fw evidence show <commit>` (add `--full` for failing tests and the log excerpt). The digest maps failing tests to requirement IDs.
2. Reproduce the first error locally; fix the cause, not the symptom. Quality gate failures name the condition (coverage on new code, new issues with file:line).
3. Findings routed to you (`cause: code-defect` or `test-gap`): fix, then resolve them with the evidence (`fw move <VER> resolved`).
4. Push; the watcher brings the next digest. If the same failure repeats with no new information, stop and say what is missing.
''', ['The build failed, fix it', 'Coverage on new code is below the floor', 'Fix the finding the verifier raised', 'What does this build digest mean?', 'The pipeline is red after my push'])

sk('dev-e2e-write-tests', 'Use in the e2e component: writes end-to-end tests that verify a requirement across slices on the running app, tagged with the criteria they cover.', '''
# Write end-to-end tests

1. `fw context <REQ> --for developer --slice e2e`.
2. One scenario per criterion that crosses components; tag it with the sub-IDs.
3. Stable selectors (roles, labels, test IDs), seeded data, no sleeps; screenshots on failure.
4. The e2e slice verifies the requirement end to end; its evidence feeds G4's smoke check.
''', ['Write the e2e test for the checkout requirement', 'Add an end-to-end test for the empty state', 'Cover this requirement across frontend and backend', 'Create a Playwright scenario for ERR1', 'Which criteria need e2e coverage?'])

sk('dev-incubate-prototype', 'Use when a graded prototype moves into a code repo: runs fw incubate on a generated branch, reviews the moved components and opens the pull request under the normal gates.', '''
# Incubate a prototype

1. The prototype passed Prototype ready and the architect confirmed the Conformance grades.
2. `fw incubate <PROTO> --repo <component> --dry-run` shows the plan; then without `--dry-run`.
3. On the branch: run the product's tests and lint; refactor what the grades say; screenshot baselines are under `tests/visual/baselines/<PROTO>/`.
4. Commit with the requirement IDs, push, open the pull request (`fw pr-summary`). Then freeze the prototype: `fw move <PROTO> frozen`; later revisions import from the product's component library.
''', ['Incubate PROTO-SHOP-2KDM into the frontend', 'Move the prototype components into the product', 'Create the incubation branch', 'What happens after incubation?', 'Bring the kept prototype parts into the code repo'])

sk('ver-verify-slice', 'Use when a requirement reaches Built: verifies it independently in a fresh context from spec, diff and evidence, records findings by cause or attests the verdict; never edits code or tests.', '''
# Verify a slice (fresh context)

You did not build it, and you change nothing: you judge.

1. `fw context <REQ> --for verifier`, `fw query trace <REQ> --json`, the diff of each slice, and the evidence (`fw evidence show <commit> --full`).
2. Check each criterion and error case against the code and the tests: does the test really assert the behaviour? Would it fail without the change?
3. Check G4 evidence: tests pass in CI per slice, quality gate and coverage, mutation report, smoke test on the running app.
4. Problems → findings with a cause: `fw propose new:finding --set severity=blocking|major|minor --set cause=spec-gap|design-conflict|code-defect|test-gap --link affects=<REQ>.<AC2> --section "Finding=..." --section "Evidence=..."`.
5. No blocking finding → `fw attest <REQ> verdict --role verifier --comment "<what you checked>"`, then the owner approves G4.
''', ['Verify REQ-SHOP-PN6T', 'Independently check the frontend slice', 'Is this requirement really done?', 'Review the evidence for G4', 'Give your verdict on the checkout requirement'])

sk('ver-review-pr', 'Use when reviewing a pull request: checks the change against the requirements it claims, the rules and the tests, and posts findings with file:line; LLM review adds findings but never opens a gate.', '''
# Review a pull request

1. `fw pr-summary --base <target branch>` lists the requirements and gate status for the change.
2. For each claimed criterion: is it implemented, tested and tagged? Anything outside the slice?
3. Rules and decisions: `fw query list --type rule`; security, error handling, performance at boundaries.
4. Findings with file:line and a cause; style nits only when a rule says so. Checks decide pass or fail; your review adds findings.
''', ['Review this pull request', 'Does the PR implement the requirements it claims?', 'Check the diff against our architecture rules', 'Review the backend change for REQ-SHOP-PN6T', 'What is missing in this PR?'])

sk('ver-check-mutation', 'Use when judging test strength on changed code: runs or reads a mutation report, records the score as evidence, and turns surviving mutants into test proposals.', '''
# Check mutation score

1. Run the stack's mutation tool on the changed files only (e.g. Stryker for JS/TS, PIT for Java, mutmut for Python), or read the CI report.
2. Record: `fw evidence add <REQ> --type mutation --result pass|fail --metric score=<percent> --slice <component>`.
3. `gates.mutationOnChanged` decides: `mode: report` warns, `mode: gate` blocks G4 below `breakBelow`.
4. For each surviving mutant that matters, propose a test (finding with `cause: test-gap`).
''', ['Run mutation testing on the changed code', 'How strong are the tests for this slice?', 'Record the mutation score', 'Which mutants survived and what tests are missing?', 'Is mutation testing a gate yet?'])

sk('ver-smoke-running-app', 'Use for G4 smoke evidence: starts or opens the running app, walks the requirement\'s happy flow and one error case, and records the result with screenshots.', '''
# Smoke test the running app

1. Start the app (or open the deployed preview) the way the repo documents it.
2. Walk HF1 and the most important ERR case; capture screenshots.
3. Record: `fw evidence add <REQ> --type e2e-smoke --result pass|fail --ref <screenshot or report path> --summary "<what was walked>"`.
A smoke test that cannot run (no environment) is a finding with `cause: environment`, not a pass.
''', ['Smoke test the cart page on the running app', 'Check the feature works end to end', 'Record smoke evidence for G4', 'Walk the happy path on the preview', 'The app does not start for the smoke test'])

sk('ux-build-prototype', 'Use when building or revising a prototype in the prototype workspace: uses the product\'s design system, tokens, components and rules, with relaxed coverage, and keeps the prototype node current.', '''
# Build a prototype

1. `fw context <PROTO> --for ux-prototyper`. Work in `prototypes/<PROTO-ID>/`.
2. Use the product's design system, tokens and component library; the same lint and architecture rules apply (coverage is relaxed).
3. Mock data comes from the shared API contract, not invented shapes.
4. Keep the node current: Screens, States (loading, empty, error), Interactions (skill `ux-declare-claims`).
5. `fw check prototype-ready <PROTO>`: the build must pass; accessibility, tokens and contract checks are advisory.
''', ['Build the cart page prototype', 'Revise the prototype after feedback', 'Start a prototype for the export dialog', 'Set up the prototype workspace', 'Make the prototype use our design tokens'])

sk('ux-declare-claims', 'Use when a prototype\'s behaviour must be declared: lists screens, states and interactions as claims CLM1..n that the requirements engineer extracts or rejects.', '''
# Declare claims

Each claim is one behaviour the prototype shows: `CLM1: On the cart page with no items, an empty state with a "Browse products" action is shown.` Cover every screen's states (loading, empty, error, success), validations and interactions. A helper can list routes and components so you only confirm. Write: `fw propose <PROTO> --section "Claims=CLM1: ...\\nCLM2: ..."`.
''', ['Declare the claims for PROTO-SHOP-2KDM', 'List what the prototype does as claims', 'Which screens have no claims yet?', 'Add claims for the error states', 'Prepare the prototype for requirement extraction'])

sk('ux-fix-rule-violations', 'Use when the prototype or UI breaks lint, design or architecture rules: fixes each violation for the designer and explains it in plain words.', '''
# Fix rule violations (for designers)

1. `fw design check <files>` and the repo's lint output.
2. Fix each violation; explain in one plain sentence what the rule protects (contrast for readability, tokens for consistency, import rules for maintainability).
3. Floor findings must be fixed; reflex findings need a fix or a stated reason (`fw-design-ok <rule>: <reason>`).
''', ['Fix the lint errors in the prototype', 'Why does the design check complain?', 'Clean up the rule violations for the designer', 'The prototype fails the build, fix it', 'Explain these violations simply'])
