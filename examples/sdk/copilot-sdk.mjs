// One unattended requirements-engineer run through the GitHub Copilot SDK.
//
//   npm install @github/copilot-sdk        (signed in to Copilot CLI, or GH_TOKEN set)
//   node examples/sdk/copilot-sdk.mjs <hub> <ID>
//
// The session gets the fw agents as custom agents (the role pre-selected), the
// hub's skill folders, the fw hooks and MCP server. After each reply the
// definition-of-done check runs and, when it refuses, the agent is sent back.
import * as copilot from '@github/copilot-sdk';
import { openHub, runCopilot } from '../../package/.framework/sdk/index.mjs';

const [cwd, id] = process.argv.slice(2);
console.log(await runCopilot(copilot, openHub({ cwd, role: 'requirements-engineer' }), { id }));
