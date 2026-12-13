# Overlays (owned by the project)

Change what the framework ships without editing managed files, so upgrades stay clean.

- **Add to a managed Markdown file.** Put a file at the same path under `project/overlays/`, for example `project/overlays/.github/agents/developer.agent.md` or `project/overlays/AGENTS.md`. Its text is appended to that file in a marked block on every `fw install` and `fw upgrade`. Works for agents, skills, instructions, prompts and `AGENTS.md`.
- **Add routing rules.** `project/overlays/routing.yaml` with `rules:` in the format of `.framework/workflows/routing.yaml`; your rules are tried before the framework's.
- **Add your own skills or agents.** Put them in the harness folders under names that are not the framework's (the framework's skills start with `shared-`, `cond-`, `ba-`, `re-`, `arch-`, `dev-`, `ver-` or `ux-`). Files that are not in `.framework/framework.lock` are never touched by an upgrade.
- **Tighten gates or change types.** Write a profile in `project/profiles/<kind>/<name>.yaml` that `extends` a shipped one, and select it in `fw.config.json` → `way`.
- **Override a projection mapping.** `project/mappings/<target>/<name>.yaml` is merged field by field over the shipped mapping.

Run `fw install` (inside the hub) after changing an overlay to apply it now.
