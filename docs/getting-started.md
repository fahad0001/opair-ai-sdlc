# Getting started

This walk takes a new project from an empty spec repo to its first accepted requirement. Every command here is real; the [example hub](../examples/README.md) is the result of running the same steps with a script.

## 1. Prerequisites

- Node.js 22.13 or later. fw uses Node's built-in SQLite for the index; on older Node it warns and uses a JSON index instead.
- git.
- At least one coding agent: GitHub Copilot in VS Code (agent mode) or the Copilot CLI, Claude Code, OpenCode or Codex.
- The framework: `npx @opair/ai-sdlc` runs it without installing; `npm install -g @opair/ai-sdlc` gives you the `ai-sdlc` and `fw` commands; a clone of [fahad0001/opair-ai-sdlc](https://github.com/fahad0001/opair-ai-sdlc) works too (`node <clone>/package/.framework/fw.mjs`). The agent-side files also come as a plugin, see [harnesses](harnesses.md#plugin-and-marketplaces).

## 2. Create the hub

Pick or create the repository that will hold the project's specifications: this is the hub.

```bash
mkdir shop-specs && cd shop-specs && git init
npx @opair/ai-sdlc init --harness copilot,claude
```

Other places work the same way: run `init` in the code repository itself for a single repo or a monorepo (`--topology single-repo` or `monorepo`), or create a central spec repo for several projects with `--topology central` and add each project with `fw project new <KEY>` ([topologies](ways-of-working.md#topologies-where-the-framework-lives)).

The wizard asks once for:

| Question | Example | Stored in |
| --- | --- | --- |
| Project key and name | `SHOP`, `Shop` | `project/fw.config.json` → `project` |
| Document set, methodology, team, topology | `ieee`, `scrum`, `single-team`, `hub-and-spokes` | `way` |
| Code repos | `frontend=../shop-frontend,backend=../shop-backend` | `repos` |
| Harnesses | `copilot,claude` | `harnesses` |
| Owner | `alice` | `people` |
| Outside tools to connect, then each one's address and key (CI, quality gate, git host, tracker, ALM, wiki) | `bamboo,sonarqube,jira` then `https://ci.example.com` … | `connectors`, `evidence.sources`, `deliverables` |
| Your personal tokens | | `.env` (gitignored) |

Pass `--yes` with flags to answer without questions: `--key`, `--name`, `--documents`, `--methodology`, `--team`, `--topology`, `--repos`, `--harness`, `--owner`, `--tools`, and per-tool settings such as `--jira-base-url` and `--jira-project-key`. Choosing a tracker or ALM tool also adds a ready deliverable (Jira stories per slice, GitHub or GitLab issues, Azure DevOps user stories, Polarion work items for features, requirements, design and tests), and CI and quality tools become evidence sources. The wizard then installs the managed files (unless they are already there) and writes:

- `project/fw.config.json`, `project/policy.yaml` (open by default, with commented examples), `project/policy.local.yaml` is yours to create and is gitignored;
- the `memory/` and `prototypes/` skeletons with a README in each folder;
- `.env.example` naming the tokens your connectors need;
- `shop.code-workspace` with the hub and every code repo;
- `.gitignore` and `.gitattributes` entries (the cache, `.env`, the memory merge driver, union merge for the ledger);
- git hooks (`core.hooksPath = .githooks`) and the memory merge driver;
- the `fw` launcher in `~/.fw/bin`. Add that folder to your PATH.

Check the result:

```bash
fw doctor
```

## 3. Link the code repos

In each code repo:

```bash
cd ../shop-frontend
fw link ../shop-specs --component frontend --test "npm test"
```

This writes `.fw/repo.json` (project, component, path to the hub, the commands for tests, lint and type checks, and per-repo evidence settings such as a CI plan or a quality project key) and installs the same git hooks, which find the hub through the link file. Commit `.fw/repo.json`; nothing else from the framework goes into a code repo.

## 4. Open the workspace

Open `shop.code-workspace` in VS Code (or start your agent in the hub folder for Claude Code, OpenCode or Codex). The agents appear in the agent picker (Copilot) or as subagents and slash commands (Claude Code, OpenCode, Codex). Start with the conductor:

> Run fw status and tell me what to work on next.

## 5. The first feature

Ask the business analyst agent, or do it yourself:

```bash
fw propose new:feature --title "Cart page" --set owner=alice \
  --section "Objective=Shoppers see and change their cart before checkout" \
  --section "Scope=In scope: list, change quantity, remove, empty state. Out of scope: saved carts."
fw check feature-ready FEAT-SHOP-XXXX
fw approve FEAT-SHOP-XXXX feature-ready       # as the owner
fw move FEAT-SHOP-XXXX ready
```

`fw propose` writes the Markdown for you, checks your role's write scope and records the change in the ledger. Agents use exactly the same commands.

## 6. A requirement through the gates

```bash
fw propose new:requirement --title "Empty cart state" --set feature=FEAT-SHOP-XXXX \
  --set 'owner={"human":"alice"}' --set slices=[frontend] --link refines=FEAT-SHOP-XXXX \
  --section "Statement=When the cart has no items, the cart page shall show an empty state." \
  --section "Acceptance criteria=AC1: Given an empty cart, when the page opens, then an empty state with a Browse products action is shown."
```

| Step | Who | What happens |
| --- | --- | --- |
| G1 specified | requirements engineer, owner | `fw check G1 <ID>` checks the statement, criteria in Given/When/Then, error and edge cases, links. The owner runs `fw approve <ID> G1`, then `fw move <ID> specified`. |
| G2 designed | architect | Record design impact (`--set designImpact=...`), link decisions and design elements, and a test case per criterion (`fw propose new:test --link verifies=<ID>.AC1`). The architect approves G2. |
| G3 built | developer | Code and tests tagged with `<ID>.AC1`; a push makes the watcher collect the build of that commit; red-green evidence shows the new tests failed before the change. |
| G4 verified | verifier | Every criterion has a passing tagged test; quality gate, mutation score and smoke evidence; the verifier agent's verdict (`fw attest <ID> verdict --role verifier`); the owner approves G4. |
| G5 accepted | owner | `fw signoff <ID>` writes the sign-off pack to `memory/baselines/signoff/`; the owner approves G5; `fw move <ID> accepted`. |

At every step `fw context <ID> --for <role>` tells the agent what is missing and which skill to use next, and the stop hook refuses to end a turn while a criterion the agent touched is untested.

## 7. Connect CI and the quality gate

Add the connectors you use to `project/fw.config.json` and list them as evidence sources:

```json
"connectors": {
  "bamboo":    { "baseUrl": "https://ci.example.com", "tokenEnv": "BAMBOO_TOKEN" },
  "sonarqube": { "baseUrl": "https://sonar.example.com", "tokenEnv": "SONAR_TOKEN" }
},
"evidence": { "sources": [ { "connector": "bamboo" }, { "connector": "sonarqube" } ] }
```

Put the per-repo keys in each code repo's `.fw/repo.json` (`"evidence": { "bambooPlan": "SHOP-FE", "sonarProject": "shop-frontend" }`) and each person's tokens in the hub's `.env`. After the next push, `fw evidence show` prints the digest. See [evidence and connectors](evidence-and-connectors.md).

## 8. Watch it

```bash
fw dashboard        # http://127.0.0.1:4870, updates live
```

## Next

- Choose your [ways of working](ways-of-working.md): another document set, methodology, team shape or topology.
- Add [guardrails](guardrails.md) your organisation needs.
- Set up [publishing](publishing.md) to your tracker or ALM tool.
- Try [autonomous runs](autonomy.md) once the gates feel right.
- Run an agent without the editor: `fw run-agent developer <ID> --harness claude` (add `--sdk` for the agent SDK), or drive the framework from your own program ([CLI, SDK and MCP](sdk.md)).
