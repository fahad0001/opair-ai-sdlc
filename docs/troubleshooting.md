# FAQ and troubleshooting

Start with `fw doctor`: it checks Node, the index, the lock and managed files, the engine version, git hooks, connector settings and tokens, and lists invalid memory files.

## Setup

**`fw: command not found`.** Add `~/.fw/bin` to your PATH (on Windows, `%USERPROFILE%\.fw\bin` in your user PATH, then open a new terminal). Or run `node .framework/fw.mjs` inside the hub.

**`node:sqlite` warning or "JSON fallback" in doctor.** Use Node.js 22.13 or later. Everything works on the JSON index, just slower on large memories.

**The agents do not appear in VS Code.** Open the hub's `.code-workspace`, check that the workspace is trusted, and that `.github/agents/` exists (run `fw install --harness copilot` inside the hub).

**Hooks do nothing in VS Code.** Check that `chat.useHooks` is on (the generated workspace file sets it) and not disabled by organisation policy. If the agent edits files in a code repo folder and hooks do not fire, add user-level hooks with `fw install --user-hooks`.

## Memory

**`E_CONFLICT` on `fw propose`.** Someone changed the item since you read it. Read it again (`fw show <ID>`) and retry; changes to different fields or sections merge automatically.

**`E_DEADLOCK_AVOIDED`.** Another writer held a lock you needed; retry. It is rare and never leaves partial writes.

**`unknown link "…"`.** The relation is not defined in your document profile. Use one of the listed relations (for example `derives-from`, `verifies`, `satisfies`, `decided-by`), or add a relation in a project profile.

**A git merge stopped with "ID clash".** Two people created different items with the same random ID. fw kept yours and wrote the other under a new ID; `git add` both files, fix references that meant the other item, and commit. Set `"ids": { "length": 5 }` for very large projects.

**`fw audit` lists files.** Those contents were changed without a ledger record (a hand edit or a tool that bypassed fw). Review them; record intended changes through `fw propose`.

## Gates

**A check fails and I do not know why.** `fw check <gate> <ID>` prints each check with what is missing; `fw context <ID> --for <role>` ends with the next step and the skill for it.

**My approval is refused.** You need a role the gate asks for (`people` in the config), the owner gate needs the item's named owner, separation of duties stops authors approving their own items, and multi-team hubs need the owning team. `fw policy` shows the approval rules in force.

**The stop hook keeps the agent working.** It refuses to stop while a criterion has no tagged test or a pushed build is running; a second refusal in a row is let through and logged. Tag the test (`<ID>.AC1` in its name) or wait for the build (`fw evidence wait <commit>`).

## Evidence

**No digest after a push.** Check `fw evidence list` (is a watcher waiting?), `fw connector <name> check`, the per-repo keys in `.fw/repo.json`, and that the CI built that exact commit. `fw evidence pull --repo <component>` asks immediately.

**The digest names the wrong build.** fw matches on the commit; if the CI builds a merge commit instead of your pushed commit, configure it to build the pushed commit, or record the result with `fw evidence add`.

## Upgrades

**`.fw-new` files after an upgrade.** You had edited those managed files and the release repository had no tag to merge against. Compare and keep what you need, then delete the `.fw-new` file; next time keep edits in `project/overlays/`.

**`.fw-old` files after an upgrade.** You had edited generated agent or prompt files; they were regenerated and your version saved. Move the change into an overlay.
