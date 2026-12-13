# v4 skills, part A: shared and conductor packs. Each: description, body, prompts, flags.
S = {}
def sk(name, desc, body, prompts, slash=False, refs=None):
    S[name] = dict(desc=desc, body=body.strip(), prompts=prompts, slash=slash, refs=refs or {})

sk('shared-use-memory', 'Use when you need facts from project memory: loads the context pack for an item and role, then expands only what the task needs (digest first, full text on request).', '''
# Read project memory

Memory is the hub's single source: requirements, decisions, design, tests, prototypes, knowledge, the ledger and evidence. Read it through `fw`, never by opening folders.

1. **Start with the pack.** `fw context <ID> --for <your role>` (add `--slice <component>` in a code repo). It ends with the next step and the skill to use: follow that pointer.
2. **Exact lookup first.** `fw show <ID>` gives the digest; `fw show <ID> --section "Error cases"` one section; `--full` only when you must quote it.
3. **Structured questions.** `fw query trace <ID> --json` (criteria → test cases → design → code → evidence), `fw query impact <ID>` (what a change touches), `fw query stale` (tests older than their requirement), `fw query list --type requirement --state designed`.
4. **Search when you lack an ID.** `fw search "<words>"` (exact ID, full text, vectors when on, fused). Add `--derived` for hints from wikis and comments; hints never decide anything.
5. **Cite IDs.** Every fact you use carries its ID (`REQ-AREA-XXXX.AC2`), so the next agent can expand it.

Never read `.fw-cache/`, `memory/ledger/` or `.env`. If the pack is missing something, ask for exactly that (`fw show`), not for the whole folder.
''', ['What does REQ-SHOP-PN6T say about error handling?', 'Find the requirement about empty states in the cart page', 'Which tests cover AC2 of the checkout requirement?', 'Give me the context for the requirement I am implementing', 'What would changing ADR-SHOP-4C1D affect?'])

sk('shared-propose-change', 'Use when memory must change (a field, a section, a link, a new item): writes a field-level patch with fw propose so fw renders the Markdown, checks your role scope and keeps concurrent edits safe.', '''
# Change memory with fw propose

You never edit memory files. You propose field-level patches; `fw` applies the change types your role may make, renders the Markdown, records the write in the ledger and merges concurrent edits.

```
fw propose new:requirement --title "..." --set feature=FEAT-X --set 'owner={"human":"<name>"}' --set priority=P1 \\
   --section "Statement=When ..., the system shall ..." --section "Acceptance criteria=AC1: Given ..., when ..., then ..." \\
   --link refines=FEAT-X
fw propose REQ-X --append "Error cases=ERR3: ..."          # add to a section
fw propose REQ-X --set 'designImpact={"required":false,"reason":"..."}'
fw propose TC-X --set automatedId=src/cart/CartSummary.spec.ts
fw propose REQ-X --expect-version 7 --section "..."         # refuse if someone changed it since you read v7
fw propose REQ-X --review --section "..."                   # outside your role: files a proposal for a person
```

- Read before you write: note the version from `fw show`. Without `--expect-version`, fw merges field by field and section by section; a real clash is refused, never silently overwritten.
- One change, one reason (`--reason "..."`). Keep sub-IDs stable: never renumber AC1..n; add AC4, retire with "AC2 (removed: ...)".
- Allowed types per role come from the policy (`fw policy explain`). A refusal names what you may change; use `--review` for anything else.
- State changes go through gates: `fw move <ID> <state>` or `fw propose <ID> --state <state>`.
''', ['Add an error case for API timeout to REQ-SHOP-PN6T', 'Create a new requirement under the checkout feature', 'Set the automated test id on TC-SHOP-9QW1', 'Record that this requirement has no design impact', 'Link this design element to AC2 of the requirement'])

sk('shared-onboard', 'Use when setting up the framework for a project or a new person: runs fw install and fw init, links the code repos, fills tokens, and checks everything with fw doctor.', '''
# Onboard a project or a person

**New project (once):**
1. Create or open the spec repo (the hub). From the framework repo: `node <framework>/package/.framework/fw.mjs install --target . --harness copilot` (add claude, opencode, codex as needed).
2. `fw init` asks once for the project key and name, document set, methodology, team shape, topology, code repos (component=folder), harnesses and the owner. It writes `project/fw.config.json`, the memory skeleton, the workspace file and `.env.example`.
3. In each code repo: `fw link <path to hub> --component <name> --test "<test command>"`.
4. Configure evidence sources, deliverables and connectors (skill `shared-connect-tool`), then `fw doctor` until every check is green.

**New person:** clone the hub and the code repos side by side, open `<key>.code-workspace`, copy `.env.example` to `.env` and fill your own tokens, run `fw doctor`.

Report what `fw doctor` still flags; never invent settings a person did not give (base URLs, project IDs, tokens).
''', ['Set up the framework in this spec repo', 'I just joined the project, get me ready', 'Link the backend repo to the hub', 'Why does fw doctor complain about tokens?', 'Initialise a hub for a new product'], slash=True)

sk('shared-way-of-working', 'Use when choosing or changing how the team works: document set (IEEE by default, FRS/SRS/SDD/STS, ISO 29148, V-model, lean, or your own), methodology, team shape, topology, or a custom profile.', '''
# Define the way of working

The way of working is four profiles composed in `project/fw.config.json` → `way`:

| Kind | Built-in | Decides |
| --- | --- | --- |
| documents | ieee (default), frs-srs-sdd-sts, iso-29148, v-model, lean, canonical, or your own (`fw profile new documents <name> --from ieee`) | which documents are generated from the canonical model, and extra types |
| methodology | kanban, scrum, scrumban, xp, waterfall, shape-up | board columns, WIP, cadence, metrics, iteration items |
| team | solo, single-team, multi-team | roles, who approves which gate, separation of duties, ownership |
| topology | single-repo, hub-and-spokes, monorepo, multi-repo, federated | where memory and code live, trace globs, parent and child hubs |

Steps: `fw profiles <kind>` to list, `fw way` to see the composed result. To customise, add `project/profiles/<kind>/<name>.yaml` with `extends: <built-in>` and only what differs (`remove:` drops inherited types or gates). Gates may only be tightened by overlays. Run `fw doctor` afterwards; existing items keep their IDs.
''', ['We write FRS, SRS, SDD and STS documents, set that up', 'Switch the team from kanban to scrum', 'We are three teams sharing one product now', 'Add our own document type for safety analyses', 'Move from one repo to a spec repo with code repos'])

sk('shared-trace-impact', 'Use when asked what implements, tests or depends on an item, or what a change would touch: answers from the compiled graph (fw query trace / impact), never from guesses.', '''
# Trace and impact

- `fw trace --scan` refreshes code links from trace tags in every code repo and in commit messages.
- `fw query trace <ID> --json`: per criterion, the test cases, design elements and tagged tests; decisions, code locations, latest evidence, published state.
- `fw query impact <ID> --depth 3`: everything within three typed links, plus code files. Use it for change proposals and before reopening an accepted requirement.
- `fw query stale`: test cases older than the requirement they verify.
- Gaps are findings: a criterion with no test case blocks G2, one with no tagged test blocks G3.
Answer with IDs and file:line; say "no link found" rather than inferring one.
''', ['Which code implements REQ-SHOP-PN6T?', 'What breaks if we change the timeout decision?', 'Show the traceability for the checkout feature', 'Which tests went stale after the last requirement change?', 'Is every criterion of this requirement tested?'])

sk('shared-generate-deliverable', 'Use when someone needs a document generated from memory (SRS, SDD, STD, a PRD, or any deliverable of the document set): renders it with fw generate; never writes documents by hand.', '''
# Generate a deliverable

1. `fw way` lists the deliverables of the document set in use.
2. `fw generate <name> [--format md|html|json] [--out file]`; output defaults to `.fw-cache/out/`.
3. Baseline views: `fw baseline create <name>` first, then generate from it for "as of" documents.
Wrong content is fixed in memory (`fw propose`), then regenerated; never edit the output.
''', ['Generate the software requirements specification', 'Produce the test specification as HTML', 'I need the requirements specification document for review', 'Create the decision log', 'Export the design specification as of the last baseline'])

sk('shared-publish', 'Use only when a person asks to publish to an outside tool (document system or tracker): dry run, show the diff, publish as drafts after approval, then pull states back.', '''
# Publish projections (slash command only)

1. `fw publish <deliverable> --dry-run` shows the payloads and the diff against what was published (create, update, unchanged) and any item that fails its mapping.
2. A person reviews and approves. Agents never publish without that approval; the pre-tool hook asks.
3. `fw publish <deliverable> --apply` sends drafts with the person's own token from `.env`. The target's own workflow takes items from draft to approved; fw never moves a workflow state.
4. `fw pull <deliverable>` brings back remote IDs, review states and drift. Drift (someone edited a published field in the tool) opens a change proposal; it is neither overwritten nor silently accepted.
Mapping problems are fixed in `project/mappings/<target>/<doc>.yaml`, not in the payload.
''', ['/shared-publish polarion-requirements', 'Publish the stories for the checkout feature to the tracker', 'Push the test specification to the ALM as drafts', 'What would a publish change right now?', 'Pull back the review states from the document system'], slash=True)

sk('shared-override', 'Use only when a person decides to continue without a passing check: records the override with reason, risk, expiry, follow-up and the failing output.', '''
# Override a check (slash command only)

A person can continue without approval or a passing check, but never invisibly.

1. `fw check <gate> <ID>` and copy the failing check's output.
2. `fw override <ID> <gate> <check|*> --reason "<why it is acceptable>" --risk "<what could go wrong>" --expires 14d --follow-up "<item or task that removes the need>"`.
3. The override shows in the dashboard and the sign-off pack. When it expires the gate reopens; G5 refuses expired overrides.
Agents never override on their own, and unattended runs never override: they queue the decision (`fw queue`).
''', ['/shared-override REQ-SHOP-PN6T G3', 'We accept the coverage gap for this release, record it', 'Continue past G4 although mutation testing is not set up', 'Record that the build check is waived until Friday', 'How do I get past this gate without approval?'], slash=True)

sk('shared-consolidate', 'Use only when merging several memories into one hub (other repos, older framework versions, another project): import, find the base, match, three-way merge, reviewed report, apply.', '''
# Consolidate memories (slash command only)

1. Import each source into staging: `fw consolidate import <folder> --as A --importer canonical|frontmatter|csv [--map map.yaml] [--repo <git repo>]`. Custom importers: `project/connectors/importers/<name>.mjs`.
2. No shared commit between two copies? `fw consolidate find-base --source <copy> --repo <original repo> --path <memory folder>` finds the commit the copy came from (confidence shown).
3. `fw consolidate match A B`: pairs by document IDs and tracker keys, then original IDs, then title and criteria similarity; low confidence goes to review.
4. `fw consolidate merge A B --base BASE`: one-sided changes are taken; both-sided are conflicts; one requirement held by two components becomes one requirement with both slices.
5. `fw consolidate report` → resolve each conflict with the owner (`fw consolidate resolve "<key>" --take a|b|base`); resolutions are kept, so re-runs stay resolved.
6. Re-run until cut-over, then `fw consolidate apply --yes` (writes items and `memory/aliases.csv`).
Every run is a dry run until apply.
''', ['/shared-consolidate', 'Merge the backend team memory into this hub', 'Import the old requirement documents from the docs folder', 'Find which commit this copied memory came from', 'Show the conflicts of the last consolidation run'], slash=True)

sk('shared-work-across-repos', 'Use when work spans the hub and code repos: where to commit what, how code repos link to the hub, and how trace tags connect code to requirements.', '''
# Work across repos

- **Hub and spokes.** Memory lives only in the hub; code repos hold `.fw/repo.json` and trace tags. Open the project workspace so the hub's agents, skills and hooks apply everywhere.
- **Commits stay in their own repo.** Code changes are committed in the code repo, memory changes in the hub. Never commit memory into a code repo or code into the hub.
- **Trace tags.** Tag tests and code with sub-IDs (`REQ-AREA-XXXX.AC2`) in test names or comments, and commit messages with the requirement ID; `fw trace --scan` finds them. A code repo commit never writes into the hub.
- **One requirement, several slices.** A slice per code repo; Built and Verified need every slice's evidence.
- **Monorepo:** components are paths (`components.<name>.paths`). **Parent and child hubs:** the parent reads children for cross-project trace; IDs show a node key.
''', ['Where do I commit this change, hub or frontend repo?', 'Link this new code repo to the project', 'How do tests in the backend repo connect to requirements?', 'This requirement needs work in two repos, how do slices work?', 'We have a central spec repo for several projects'])

sk('shared-run-retro', 'Use when running the retro job or turning a recurring failure into a lesson: fw retro counts gate failures, findings by cause, loops and overrides, and proposes learning cards for a person to curate.', '''
# Run the retro

1. `fw retro [--since <date>]` writes `.fw-cache/out/retro-<date>.md` and creates candidate learning cards (`LRN-`) for recurring failures.
2. With the `learning-extractor` helper, sharpen each candidate: what happened, why (could not see, act or detect; spec unclear; test wrong), and the remedy that makes it the last time (a rule, gate check, test, hook, skill, preference or doc).
3. A person moves useful cards to active and applies the remedy. Framework-scoped lessons (`scope: framework`) go upstream: `fw upstream` bundles them for the framework maintainers.
''', ['Run the retro for the last sprint', 'Why do we keep failing G3?', 'Turn this repeated mistake into a lesson', 'Bundle our framework lessons for the maintainers', 'Which checks failed most often this month?'])

sk('cond-route-next', 'Use when deciding who acts next on a requirement, feature or prototype: reads state, gate results and findings, and routes failures back by cause.', '''
# Route the next step (conductor)

You do not author spec, design or code. You read and route.

1. `fw status <ID> --json` (state, next gates and their blocking checks) and `fw context <ID> --for conductor` (next step).
2. Route by state: draft → requirements-engineer; specified → architect; designed → developer (one per slice); built → verifier (fresh context); verified → the owner for acceptance after `fw signoff`.
3. Route findings by cause: spec-gap → requirements-engineer, design-conflict → architect, code-defect or test-gap → developer, environment → a person.
4. After two failures of the same gate, recommend the strong variant of the role; after a third, put it in front of a person (`fw queue`).
5. Write the assignment as one line: role, item, slice, what done means, the skill to use.
''', ['Who should work on REQ-SHOP-PN6T next?', 'The verifier found a spec gap, where does it go?', 'Plan the next steps for the checkout feature', 'This gate failed twice, what now?', 'What is waiting for whom across the project?'])
