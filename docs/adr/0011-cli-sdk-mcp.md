# ADR 0011: Editor, CLI, SDK and MCP are equal paths, all on by default

Status: accepted (4.0.0)

## Context

Teams run coding agents in editors, from agent CLIs in scripts and CI, and from agent SDKs in their own programs. Some organisations forbid one of these (no CLI on managed machines, no MCP servers); others need all of them. A framework that works fully in only one place pushes teams into workarounds that skip its guardrails.

## Decision

Every path gets the same agents, skills, hooks, gates and memory. `fw run-agent` drives the Claude Code, Copilot, Codex and OpenCode CLIs with flags from their published references; `fw run-agent --sdk` and the `sdk/` folder do the same through each vendor's SDK, wiring the canonical hooks in-process where the SDK has callbacks and running the definition-of-done check in the runner where it has no stop hook; `fw mcp` serves every command as an MCP tool and `fw install` registers it per tool. The framework depends on no SDK: adapters receive the module the user imports. All three are on by default. A project switches one off in `capabilities`; any policy layer forbids it in `runtime` (`cli`, `sdk`, `mcp`, `allow`, `deny`), and an organisation layer can enforce that.

## Consequences

Automation never bypasses the guardrails: a run through an SDK is refused by the same pre-tool hook and stopped by the same check as a person's editor session. CLIs and SDKs change faster than the framework, so command lines and options are configurable (`runtime.cli`, `runtime.commands`, adapter overrides). Adapters are tested against stand-ins for the documented interfaces, not live services.
