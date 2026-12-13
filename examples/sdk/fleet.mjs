// A small pipeline across SDKs: the architect designs with one SDK, the
// developer builds with another, the verifier checks with a third. Each step is
// gated by the same fw checks, whichever SDK runs it.
//
//   node examples/sdk/fleet.mjs <hub> <ID> [architect-sdk] [developer-sdk] [verifier-sdk]
import { openHub, runAgent } from '../../package/.framework/sdk/index.mjs';

const [cwd, id, a = 'claude', d = 'codex', v = 'copilot'] = process.argv.slice(2);
for (const [role, sdk, gate] of [['architect', a, 'G2'], ['developer', d, 'G3'], ['verifier', v, 'G4']]) {
  const hub = openHub({ cwd, role });
  const r = await runAgent(hub, { sdk, id });
  const check = await hub.run(['check', gate, id]);
  console.log(role, sdk, r.isError ? `error: ${r.error}` : 'done', gate, check.passed ? 'passed' : 'not yet');
  if (!check.passed) break;
}
