# Contributing

Thank you for helping. This page explains how the repository is organised and what a good change looks like.

## Set up

```bash
git clone https://github.com/fahad0001/opair-ai-sdlc.git
cd opair-ai-sdlc
node --version          # 22.13 or later
npm test                # no dependencies to install
```

## Where things live

- `package/.framework/` is the engine and its data. `package/` is exactly what `fw install` copies into a hub.
- Skills live in `package/.github/skills/<name>/SKILL.md`; the generated ones come from `scripts/skills_*.py` through `scripts/gen_skills.py`, so change those sources and regenerate.
- Agent and prompt templates are in `package/.framework/templates/`; never edit the generated files in `package/.github/agents`, `package/.claude`, `package/.opencode`, `package/.codex` or `plugin/`.
- `docs/cli.md` and `docs/skills.md` are generated.

After a change, run:

```bash
npm run build     # regenerate harness files, plugin/ and marketplace manifests
npm run docs      # regenerate docs/cli.md and docs/skills.md
npm run check     # static checks and the privacy sweep
npm test
```

CI runs the same and fails when a generated file is stale.

## What a good change looks like

- **Deterministic first.** If something can be checked by code, put it in the engine, not in a prompt.
- **Same behaviour everywhere.** New logic goes behind `lib/api.mjs` or the command table, so the CLI, hooks, dashboard and MCP server share it.
- **No runtime dependencies.** Node built-ins only. Vendor small, permissively licensed code only with a good reason and its licence.
- **Tests with the change.** Store and concurrency changes in `tests/store.test.mjs`, lifecycle and engine behaviour in `tests/v4.test.mjs`, packaging, install and upgrade in `tests/package.test.mjs`, connectors against a fake `fetch` in `tests/connectors.test.mjs`.
- **Skills**: a description that starts with "Use when", five routing prompts in `tests/skill-routing/<skill>.yaml`, and only real `fw` commands and flags (the check fails on unknown ones).
- **Docs**: update the page in `docs/` that describes the behaviour you changed, and the CHANGELOG.
- **Honesty**: if something is not tested against a real system, say so in `docs/limitations.md`.

## Privacy

Never commit project or organisation specifics: names, hosts, keys, paths. `npm run check` sweeps for personal paths, private e-mail addresses, hosts and IPs. Put any extra terms you want swept in `.private-terms` (one per line; the file is gitignored) or in `FW_PRIVATE_TERMS`.

## Pull requests

One topic per pull request, a short description of the problem and the change, and the commands you ran. Maintainers review for correctness, tests, docs and the principles in [architecture](docs/architecture.md).

## Code of conduct

Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Releasing

Maintainers publish @opair/ai-sdlc from GitHub Actions with npm trusted publishing, so no npm token is stored anywhere.

1. Once per package: on npmjs.com, open the package's Settings, find Trusted Publisher, choose GitHub Actions and enter the repository owner, the repository name and the workflow filename `release.yml`. Allow `npm publish`. A new trusted publisher must publish once within two days or it expires.
2. Set `version` in `package.json`, add the release to `CHANGELOG.md`, and merge to `master` with CI green.
3. Tag the merge commit and push the tag: `git tag v<version>` and `git push origin v<version>`. The release workflow checks that the tag matches `package.json`, rebuilds, runs the checks and tests, and publishes with provenance.
