# AI SDLC Framework v4 hub

This repository is the hub of a project: it holds the framework (managed, read-only), one unified memory and the prototypes. Code repos join through the project workspace and hold only `.fw/repo.json` and trace tags.

## Working rules for every agent

1. **Start with the pack:** `fw context <ID> --for <role>` (add `--slice <component>` in a code repo). It ends with the next step and the skill to use.
2. **Read through fw:** `fw show <ID>` (digest), `--section <name>`, `fw query trace <ID> --json`, `fw query impact <ID>`, `fw search "<words>"`. Never read `.fw-cache/` or `.env`.
3. **Write through fw:** `fw propose <ID|new:type> --set field=value --section "Name=text" --link rel=ID`. Your role may change only its own item types; `--review` files a proposal for a person.
4. **Gates decide:** `fw check <gate> <ID>` (G1 Specified, G2 Designed, G3 Built, G4 Verified, G5 Accepted, feature-ready, prototype-ready). Approvals and overrides are a person's decision.
5. **Done means proven:** tagged tests (`REQ-AREA-XXXX.AC2`), red then green, CI evidence for the pushed commit. The stop hook refuses "done" without it.
6. **Commits stay in their own repo:** memory changes in this hub, code changes in the code repo.
7. **Never edit** `memory/ledger/`, `.framework/`, `.githooks/`, `.fw-cache/`, managed agent, skill, prompt or hook files.
8. **Central spec repo** (`projects/<key>/` folders): work inside one project. Run `fw` in its folder, or add `--project <key>` (or set `FW_PROJECT=<key>`) at the repository root. Read other projects' items as `KEY:ID`.

## Roles

conductor · business-analyst · requirements-engineer · architect · developer · verifier · ux-prototyper, each with a `-strong` variant where it escalates, and helpers (log-reader, lint-fixer, test-tagger, tracker-writer, learning-extractor, researcher, design-critic).

## Where things are

- `project/fw.config.json` — settings; `project/policy.yaml` — guardrails (in a central spec repo, also `projects/<key>/project/`)
- `memory/spec/` — features, requirements, decisions, design, tests, prototypes, findings
- `memory/knowledge/` — context, rules, learnings, preferences
- `.framework/workflows/` — lifecycle, gates, routing; `fw way` shows the composed way of working
