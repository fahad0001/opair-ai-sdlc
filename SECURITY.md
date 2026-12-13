# Security policy

## Reporting a vulnerability

Please do not open a public issue. Report privately through the repository's security advisory feature ("Report a vulnerability" on the Security tab), or to the maintainers' security contact listed there. Include what you found, how to reproduce it, and the version (`fw --version` or `framework.lock`).

We aim to acknowledge reports within five working days and to agree a disclosure date with you.

## Scope

In scope: the `fw` engine, hooks and git hooks, the dashboard, the MCP server, connectors and the generated harness files. Especially: ways to read tokens from `.env`, forge approvals or ledger records, bypass guardrails enforced by the engine, or make the dashboard reachable or actionable from outside the machine.

Out of scope: guardrails that depend on a harness running hooks when the harness or a person has turned hooks off (see the [security model](docs/security-model.md)), and vulnerabilities in the agents or harnesses themselves.

## Supported versions

Security fixes go into the latest minor release.
