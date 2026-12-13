# Installing and upgrading

## Managed and owned files

| Managed (from the framework, pinned in `.framework/framework.lock`) | Owned (yours, never overwritten) |
| --- | --- |
| `.framework/` (engine, workflows, schemas, profiles, policies, mappings, templates, design, dashboard) | `project/` |
| `.githooks/` | `memory/` |
| `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.github/instructions/fw-*` | `prototypes/` |
| skills in the harness skill folders | `.env` |
| generated agents, prompts and hooks | your own skills and agents under other names |

`fw doctor` compares managed files with the hashes in the lock and lists edited or missing ones. The pre-commit hook refuses commits that edit managed files, unless `FW_ALLOW_MANAGED=1` is set for a deliberate local patch.

## Install

```bash
npx @opair/ai-sdlc init                                     # new hub: settings, then install
npx @opair/ai-sdlc install --harness copilot,claude         # managed files only
fw install --user-hooks                                     # also user-level Copilot hooks
```

From a clone of the repository, `node <clone>/package/.framework/fw.mjs` takes the place of `npx @opair/ai-sdlc`.

Install copies the managed files, copies skills to the smallest set of skill folders the harnesses need, generates agents, prompts and hooks from the templates and the hub's model tiers, applies overlays, writes the lock, adds `.gitignore` and `.gitattributes` entries, sets `core.hooksPath`, registers the memory merge driver and installs the launcher (`--launcher false` to skip it).

Inside a hub, `fw install` runs the hub's own engine and only **regenerates**: agents, prompts and hooks (after you change model tiers or harnesses), skill folders for newly added harnesses (removing folders no longer needed when unchanged), overlays and the lock.

## Upgrade

```bash
fw upgrade --from <path to the new release> --dry-run      # the plan
fw upgrade --from <path to the new release>                # do it, on a branch
```

1. The hub's engine hands over to the **new release's engine**, so the new templates generate the new files.
2. For every managed file it compares your copy (without overlay blocks) with the new release:
   - unchanged locally → **replace**;
   - edited locally and the release repository has the tag of your version (`v<version>`) → **merge** three ways (`git merge-file`: your edit, the old release, the new release);
   - edited and no tag to merge against → **conflict**: yours is kept and the new version is written beside it as `<file>.fw-new`;
   - files the new release dropped → **remove** (kept if edited);
   - generated files edited in place → regenerated, with your version saved as `<file>.fw-old` and a hint to move the change into an overlay.
3. It creates a branch `fw-upgrade-<version>` (in a git hub), applies the plan, runs migrations in `.framework/migrations/`, reinstalls (regenerating agents, prompts and hooks and reapplying overlays) and rewrites the lock.
4. A report is written to `.fw-cache/out/upgrade-<version>.md`; review it, run `fw doctor` and your tests, and merge the branch.

To make three-way merges possible, upgrade from a clone of the framework repository that has release tags (`v4.0.0`, `v4.0.1`, …): `git clone https://github.com/fahad0001/opair-ai-sdlc` and `fw upgrade --from opair-ai-sdlc`. An npm install works as a source too (`npm install -g @opair/ai-sdlc@latest`, then `fw upgrade --from "$(npm root -g)/@opair/ai-sdlc"`), but it has no tags, so locally edited managed files come back as `.fw-new` conflicts instead of merges.

## Overlays instead of edits

Put additions to managed Markdown files in `project/overlays/<same path>`; they are appended in a marked block on every install and upgrade and are part of the lock. See [agents and skills](agents-and-skills.md#customising-without-forking).

## Versions

The framework follows semantic versioning. A minor version adds features without changing the memory format; a major version may change the memory format or config schema and ships migrations. The memory format version is `schema` in the config and the lock; `fw doctor` reports a mismatch between the lock and the running engine.
