# Limitations and status

What 4.0.0 does not do yet, and what has not been tested. Contributions are welcome for any of these.

## Tested and not tested

**Covered by the test suite** (`npm test`, Node 22): memory store, transactions, locks and merges; the git merge driver including ID clashes; the G1 to G5 walk with approvals, attestations, overrides and evidence; the graph index and hybrid search; consolidation; context packs and routing; hooks for Copilot and Claude formats; install for Copilot, Claude Code, OpenCode, Codex and combinations; the repository layouts (single repo, monorepo, spec repo with code repos, central spec repo with several projects, parent and child hubs); init with outside tools; doctor; upgrade with three-way merges, overlays and regeneration; the dashboard API, live events and export; the MCP server, its registration per tool and its switches; agent CLI command lines and a run through a stand-in CLI; the SDK adapters against stand-ins that implement each SDK's documented interface; the `cli`/`sdk`/`mcp` switches in config and policy, including enforced organisation layers; the worked example hub; skill and agent consistency.

**Tested only against mocked responses**: the Bamboo, SonarQube, Bitbucket Server, Jenkins, GitHub, GitLab, Azure DevOps, Jira and Polarion connectors (`tests/connectors.test.mjs`). Request shapes follow the vendors' published REST APIs, but versions and server configurations differ; check each with `fw connector <name> check` and a real push or a dry-run publish before relying on it.

**Not tested here**:

- the harnesses themselves running the generated files end to end (the files follow each harness's documented format; harness behaviour changes between versions);
- the Cursor and Gemini CLI hook files (experimental);
- the OpenCode plugin inside a running OpenCode;
- runs with the real agent CLIs and SDKs, which need accounts and tokens (the command lines and options follow the published references; see [CLI, SDK and MCP](sdk.md#limits));
- render checks with a real browser (they need Playwright or Puppeteer installed);
- Windows desktop notifications and the Windows launcher in a real terminal (the code paths exist);
- Node versions before 22.13 (the JSON index fallback is tested with `FW_INDEX=json`, not on old Node).

## Known gaps

- **Polarion**: work items are created in the project, but filing them into a specific space and document (module) is not implemented.
- **Monorepo evidence**: evidence per slice needs a CI plan, job, pipeline or quality project per component; path-filtered results from a single pipeline are not supported.
- **WIP limits** are reported, not enforced (by design).
- **Contract scope** is advisory during runs (briefs, review packs, stall detection); only protected files and leased areas are enforced on writes.
- **`hubCi` and `centralGraph`** capability switches are reserved and read by nothing yet.
- **Copilot hooks across a multi-root workspace**: whether VS Code loads the hub's repository hooks while an agent edits a file in another workspace folder is not documented; `fw install --user-hooks` covers it.
- **Event triggers** (an outside item changed, a pull request opened, a schedule) are described in the autonomy workflow, but there is no runner; the conductor surfaces them at session start.
- **Central spec repo**: an agent started at the repository root works on the root until a project is named (folder, `--project`, `FW_PROJECT`) or inferred from the files it touches; hooks of harnesses started inside a project folder look for `.framework/` in that folder, so start the agent at the root (the workspace files do).
- **Model names** in the default tiers for Copilot are examples of current model display names; check them against your Copilot plan and change `models.tiers`.
