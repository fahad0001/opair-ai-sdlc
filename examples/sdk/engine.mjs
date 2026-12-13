// The engine as a library, with no agent SDK at all: read status and a context
// pack, ask the guardrails about a tool call, and file a proposal.
//
//   node examples/sdk/engine.mjs <hub-folder> <ID>
import { openHub } from '../../package/.framework/sdk/index.mjs';

const [cwd = process.cwd(), id] = process.argv.slice(2);
const hub = openHub({ cwd, role: 'developer' });

console.log(await hub.run(['status']));
if (id) console.log((await hub.context(id)).text);

// The same check every editor hook runs before a tool call.
const verdict = await hub.hook({ event: 'tool.before', tool: { name: 'Edit', input: { file_path: 'memory/ledger/x.jsonl' } } });
console.log('edit the ledger directly?', verdict.decision, verdict.reason || '');

// Is each way of running agents allowed here (capabilities and policy)?
for (const kind of ['cli', 'sdk', 'mcp']) console.log(kind, hub.allowed(kind, 'claude'));
