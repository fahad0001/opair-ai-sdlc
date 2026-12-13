# SDK examples

Each script runs one framework agent unattended through an agent SDK, with the hub's agents, skills, hooks, guardrails and memory. Install the SDK you use next to your hub or code repo; the framework itself depends on none of them. Background: [CLI, SDK and MCP](../../docs/sdk.md).

| Script | SDK | What it shows |
| --- | --- | --- |
| `engine.mjs` | none | the engine as a library: status, a context pack, a guardrail decision, the runtime switches |
| `claude-agent-sdk.mjs` | `@anthropic-ai/claude-agent-sdk` | a developer run; fw hooks as SDK callbacks, the Stop hook as the definition-of-done check |
| `copilot-sdk.mjs` | `@github/copilot-sdk` | a requirements-engineer run; fw agents as custom agents, skill folders, session hooks |
| `codex-sdk.mjs` | `@openai/codex-sdk` | an architect run; Codex reads the hub's files, the runner adds context and the stop check |
| `opencode-sdk.mjs` | `@opencode-ai/sdk` | a verifier run; the OpenCode server loads the fw plugin |
| `fleet.mjs` | any | architect, developer and verifier through different SDKs, each step gated by `fw check` |

```bash
node examples/sdk/engine.mjs examples/hub REQ-SHOP-XXXX      # an ID from examples/example-ids.json; work in a copy of the hub
npm install @anthropic-ai/claude-agent-sdk
node examples/sdk/claude-agent-sdk.mjs ../shop-frontend REQ-SHOP-XXXX
```

The same runs work from the command line without writing code: `fw run-agent developer <ID> --harness claude --sdk`. Leave out `--sdk` to use the CLI instead.
