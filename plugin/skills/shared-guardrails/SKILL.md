---
name: shared-guardrails
description: "Use when a tool call or command was refused by policy, or someone asks what is allowed: explains the rule and its layer, and how an organisation adds or changes a guardrail."
license: MIT
---

# Guardrails

Everything is allowed out of the box except editing fw's internal files directly. Organisations and teams add constraints in layers:

`built-in < organisation (FW_ORG_POLICY or ~/.config/fw/policy.yaml) < parent hub (federation) < project (project/policy.yaml) < team (project/teams/<team>/policy.yaml) < local (project/policy.local.yaml, gitignored)`

A layer can lock keys with `enforce: [shell.deny, network.allow, overrides.allowed]`; later layers can then only tighten them (deny lists grow, allow lists shrink, booleans keep the stricter value).

```yaml
policy: 1
mode: guarded
enforce: [shell.deny, paths.deny, network.allow]
tools:   { deny: [], ask: [WebFetch] }
shell:   { deny: ["/rm\\s+-rf\\s+\\//", "git push --force*", "*--no-verify*"], ask: ["git push*", "npm publish*"] }
paths:   { deny: ["**/.env", "**/*.pem", "secrets/**"], ask: ["infra/prod/**"] }
network: { allow: ["github.com", "registry.npmjs.org", "*.example.internal"] }
mcp:     { deny: ["untrusted-server"] }
roles:
  developer: { write: ["src/**", "test/**", "docs/**"] }
  researcher: { tools: { deny: [Edit, Write] } }
memory:  { directEdits: lock, requireProposal: [researcher] }
approvals: { separationOfDuties: true, humansOnly: [approval, released] }
overrides: { allowed: true, requireEvidence: true, forbid: [security-scan], requireRole: [tech-lead] }
connectors: { allow: [jira, github], dryRunOnly: false }
models:  { allow: ["claude-*", "gpt-*"] }
preferences: { learning: observe, locked: [security], forbid: [] }
autonomy: { max: A2 }
data:    { redact: ["ACME-[0-9]{6}"] }
```
- `fw policy` explains the effective policy; `fw policy check --tool Bash --command "git push --force"` tests a call.
- Hooks enforce it before every tool call in each harness; the MCP server and CLI enforce memory, approval, override and connector rules.
- Presets to start from: `policies/open.yaml`, `guarded.yaml`, `strict.yaml`, `regulated.yaml` in the plugin.
