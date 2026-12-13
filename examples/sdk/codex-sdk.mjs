// One unattended architect run through the OpenAI Codex SDK.
//
//   npm install @openai/codex-sdk
//   node examples/sdk/codex-sdk.mjs <hub> <ID>
//
// Codex reads AGENTS.md, .agents/skills, .codex/agents, .codex/hooks.json and the
// fw MCP server in .codex/config.toml (trusted projects). Without Codex hooks in
// the hub, the session context is added to the prompt.
import { Codex } from '@openai/codex-sdk';
import { openHub, runCodex } from '../../package/.framework/sdk/index.mjs';

const [cwd, id] = process.argv.slice(2);
console.log(await runCodex({ Codex }, openHub({ cwd, role: 'architect' }), { id }));
