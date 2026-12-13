// One unattended verifier run through the OpenCode SDK.
//
//   npm install @opencode-ai/sdk
//   cd <hub> && node <framework>/examples/sdk/opencode-sdk.mjs . <ID>
//
// The OpenCode server loads the hub's fw plugin (.opencode/plugins/fw.js), so the
// guards and capture run in-process; the runner adds the definition-of-done check.
import { createOpencode } from '@opencode-ai/sdk';
import { openHub, runOpencode } from '../../package/.framework/sdk/index.mjs';

const [cwd, id] = process.argv.slice(2);
console.log(await runOpencode({ createOpencode }, openHub({ cwd, role: 'verifier' }), { id }));
