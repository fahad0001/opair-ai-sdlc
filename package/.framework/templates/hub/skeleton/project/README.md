# Project settings (owned by the project)

- `fw.config.json` — repos, components, people, model tiers, gates thresholds, evidence sources, deliverables, connectors, embeddings, autonomy, capabilities. No secrets.
- `policy.yaml` — the project's guardrail layer; `policy.local.yaml` is personal and gitignored.
- `overlays/` — text appended to managed agents, skills, instructions, prompts and AGENTS.md (same path under `overlays/`), and extra routing rules (`overlays/routing.yaml`).
- `mappings/<target>/<doc>.yaml` — per-field overrides of the default projection mappings.
- `profiles/<kind>/<name>.yaml` — your own document set, methodology, team or topology profile.
- `connectors/<name>.mjs` — your own connectors; `connectors/importers/<name>.mjs` your own importers.
- `teams/<team>/policy.yaml` — team guardrail layers (multi-team).
