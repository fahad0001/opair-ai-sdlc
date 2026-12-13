// OpenCode SDK (@opencode-ai/sdk) adapter.
//
//   import { createOpencode } from '@opencode-ai/sdk';
//   import { openHub, runOpencode } from './.framework/sdk/index.mjs';
//   const r = await runOpencode({ createOpencode }, openHub({ cwd, role: 'developer' }), { id: 'REQ-AUTH-7Q2K' });
//   // or pass a client you made: runOpencode({}, hub, { client })
//
// The OpenCode server loads the hub's fw plugin (.opencode/plugins/fw.js), so
// tool guards, context and capture run in-process as in the editor. The plugin
// can only warn when a session goes idle, so runOpencode runs the
// definition-of-done check after each reply and sends the agent back when it
// refuses the stop. Start the server in the hub (or the linked code repo).
import { setEnv } from './hub.mjs';

export function opencodePromptBody(hub, { role = hub.role, text, model } = {}) {
  const rt = hub.config.runtime?.sdk?.opencode || {};
  const m = model || rt.model;
  const body = { parts: [{ type: 'text', text }] };
  if (role) body.agent = role;
  if (m) {
    const [providerID, ...rest] = String(m).split('/');
    body.model = { providerID, modelID: rest.join('/') };
  }
  return body;
}

const dataOf = (r) => (r && typeof r === 'object' && 'data' in r ? r.data : r);
const textOf = (r) => {
  const d = dataOf(r);
  return (d?.parts || []).filter((p) => p.type === 'text').map((p) => p.text || '').join('') || undefined;
};

export async function runOpencode(sdk, hub, { id, role = hub.role, prompt, client: given, serverOptions = {}, model } = {}) {
  hub.assertAllowed('sdk', 'opencode');
  const create = sdk.createOpencode || sdk.default?.createOpencode;
  if (!given && typeof create !== 'function') throw new TypeError('runOpencode needs the SDK module ({ createOpencode } from "@opencode-ai/sdk") or a client');
  const followUps = Number(hub.config.runtime?.followUps ?? 1);
  hub.begin({ id, role, harness: 'opencode' });
  const restore = setEnv({ FW_SESSION: hub.session, FW_HARNESS: 'opencode', FW_UNATTENDED: '1', FW_ROLE: role });
  const replies = [];
  let error;
  let server;
  let sessionId;
  try {
    let client = given;
    if (!client) {
      const started = await create(serverOptions);
      client = started.client;
      server = started.server;
    }
    const query = { directory: hub.cwd };
    const s = dataOf(await client.session.create({ body: { title: `fw ${role} ${id}` }, query }));
    sessionId = s?.id;
    const send = async (text) => replies.push(textOf(await client.session.prompt({ path: { id: sessionId }, body: opencodePromptBody(hub, { role, text, model }), query })));
    await send(prompt || hub.prompt(role, id, 'opencode'));
    for (let i = 0; i < followUps; i++) {
      const st = await hub.stopCheck({ role, attempt: i });
      if (!st.block) break;
      await send(st.reason);
    }
  } catch (e) {
    error = e;
  } finally {
    try {
      server?.close?.();
    } catch {
      /* best effort */
    }
    restore();
  }
  const out = { runtime: 'sdk', harness: 'opencode', role, id, result: replies.at(-1), sessionId: sessionId || hub.session, followUps: Math.max(0, replies.length - 1), isError: !!error, ...(error ? { error: String(error.message || error) } : {}) };
  hub.finish({ id, role, harness: 'opencode', isError: out.isError || undefined, followUps: out.followUps, sessionId: out.sessionId });
  return out;
}
