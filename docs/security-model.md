# Security model

This page says what the framework protects, how, and where its protection ends. Report vulnerabilities as described in [SECURITY.md](../SECURITY.md).

## What is protected

| Asset | Protection |
| --- | --- |
| **Tokens** | Stored only in the hub's `.env` (gitignored). Agents may not read `.env` (`paths.readDeny`), and commands that would print environment variables or `.env` are refused (`shell.deny`). The prompt hook redacts token-shaped strings before the model sees them; the ledger, receipts and tool records are redacted too; `data.blockSecretsInMemory` (guarded preset and above) refuses memory content that looks like a secret; the pre-commit hook refuses staged files with token-shaped strings. Connector code reads tokens only through `ctx.secret()` and never logs them. |
| **The record** | The ledger, baselines, cache and managed framework files are read-only to agents (`paths.readonly`). Every memory write records the hash of what was written, and `fw audit` lists content without a matching record. |
| **Human decisions** | Owner approvals can only come from the named human owner; agents can approve only in their own agent seats where a gate asks for them, and `approvals.humansOnly` removes even that. The pre-tool hook asks a person before an agent runs `fw approve`, `fw override`, `fw publish --apply`, `fw kill` or `fw upgrade`. Unattended runs can never approve, override or publish. |
| **Acceptance material** | During an autonomous run, the builder cannot edit the contract's protected files (acceptance tests, verifier); receipts hash them, and receipts are signed with a machine-local key. |
| **Outside systems** | Publishing is a dry run unless `--apply` is given; items are created as drafts; fw never moves a workflow state; policy can forbid writes or force dry runs per connector. Evidence connectors only read and should use read-only tokens. |
| **The dashboard** | Binds to localhost; actions need a session token; policy can disable actions or remote binding. |

## Trust boundaries and limits

- **Hooks are guidance with teeth, not a sandbox.** They run inside the agent harness, which a person or an organisation setting can disable (for example `chat.useHooks` in VS Code), and they see only the tool calls the harness reports. That is why every important rule is enforced again by the engine (on every `fw` command) and by the git hooks. Run agents in a sandbox or container when you need isolation from the machine.
- **An agent's shell is the person's shell.** Commands an agent runs in a terminal carry the person's identity unless the harness sets `FW_ACTOR_KIND=agent` (hooks register agent sessions, and generated agent hooks pass the role). The safeguard for decisions is the pre-tool hook's confirmation step for approvals, overrides and publishing; where hooks are off, rely on `approvals.humansOnly`, separation of duties, and review of the ledger, which records the harness and session of every event.
- **Policy is evaluated on the machine.** A person who controls the machine can change local layers; organisations should deliver the organisation layer through managed configuration and lock keys with `enforce`.
- **Receipts prove what ran on one machine.** The signing key is local (`~/.config/fw/receipt.key`), so a receipt shows that the verify commands passed there; CI evidence is what proves it independently.
- **Git is the integrity layer for history.** fw records hashes and events, but anyone with write access to the repository can rewrite files and history; use protected branches, signed commits and reviews as your organisation requires.
- **The ledger records machine host names** (`actor.host`) and harness names to help audits. If that is sensitive for you, keep hubs in private repositories.
- **Embeddings** are off by default. When turned on with an HTTP provider, item text is sent to that endpoint; choose one your organisation allows.
- **Connectors** send data only to the servers you configure, with your tokens. Dry runs and previews make no network calls.

## Supply chain

The engine has no runtime dependencies beyond Node.js; the YAML parser and Cytoscape.js (dashboard) are vendored with their licences. Optional tools (Playwright or Puppeteer for render checks, mutation tools, embedding providers) are yours to install and are never fetched by fw.
