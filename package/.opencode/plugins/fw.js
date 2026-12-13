// fw plugin for OpenCode. Installed by `fw install --harness opencode` as
// .opencode/plugins/fw.js. Runs the same v4 hooks in-process: load, capture and
// guard before and after each tool, session start and end, and the
// definition-of-done check when the session goes idle.
const RAW = '../../.framework/lib';
const ENGINE_DIR = /^[A-Za-z]:[\\/]/.test(RAW) ? new URL(`file:///${RAW.replace(/\\/g, '/')}/`) : new URL(`${RAW}/`, import.meta.url);
let mod;
let adapters;
const load = async () => (mod ||= await import(new URL('hooks.mjs', ENGINE_DIR).href));
const norm = async () => (adapters ||= await import(new URL('adapters.mjs', ENGINE_DIR).href));


export const FwPlugin = async ({ directory }) => {
  const sessions = new Map();
  const argsByCall = new Map(); // OpenCode passes tool args to the before hook; remember them for after
  const ev = async (event, extra = {}) => {
    const { handleEvent } = await load();
    return handleEvent({ harness: 'opencode', cwd: directory, event, ...extra });
  };
  return {
    'tool.execute.before': async (input, output) => {
      const { normalizeTool } = await norm();
      if (input.callID) argsByCall.set(input.callID, output.args || {});
      const t = normalizeTool(input.tool, output.args || {});
      const r = await ev('tool.before', { sessionId: `opencode-${input.sessionID}`, tool: t });
      if (r.decision === 'deny' || r.decision === 'ask') throw new Error(r.reason || 'Blocked by fw policy');
    },
    'tool.execute.after': async (input, output) => {
      const { normalizeTool } = await norm();
      const args = input.args || argsByCall.get(input.callID) || output?.metadata?.args || {};
      argsByCall.delete(input.callID);
      const t = normalizeTool(input.tool, args);
      const r = await ev('tool.after', { sessionId: `opencode-${input.sessionID}`, tool: t });
      if (r.context && output && typeof output.output === 'string') output.output += `\n\n${r.context}`;
    },
    event: async ({ event }) => {
      const sid = event?.properties?.sessionID || event?.properties?.info?.id;
      if (event.type === 'session.created' && sid && !sessions.has(sid)) {
        sessions.set(sid, true);
        await ev('session.start', { sessionId: `opencode-${sid}` });
      }
      if (event.type === 'session.idle' && sid) {
        const r = await ev('agent.stop', { sessionId: `opencode-${sid}` });
        if (r.block) console.warn(`[fw] ${r.blockReason}`);
      }
      if (event.type === 'session.deleted' && sid) await ev('session.end', { sessionId: `opencode-${sid}` });
    },
  };
};

export default FwPlugin;
