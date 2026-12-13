// One unattended developer run through the Claude Agent SDK.
//
//   npm install @anthropic-ai/claude-agent-sdk
//   node examples/sdk/claude-agent-sdk.mjs <hub-or-code-repo> <ID>
//
// The run gets the developer agent's instructions, the hub's skills, the fw
// hooks (guardrails, context, capture, the definition-of-done check at Stop),
// the fw MCP server, and a session the ledger records.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { openHub, runClaudeAgent } from '../../package/.framework/sdk/index.mjs';

const [cwd, id] = process.argv.slice(2);
const hub = openHub({ cwd, role: 'developer' });
const result = await runClaudeAgent({ query }, hub, {
  id,
  onMessage: (m) => m.type === 'assistant' && process.stdout.write('.'),
});
console.log('\n', result);
