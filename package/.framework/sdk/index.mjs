// AI SDLC Framework SDK: the engine as a library, and adapters that run the
// framework's agents through agent SDKs with the same skills, hooks, guardrails
// and memory as the editor and the agent CLIs.
//
//   openHub({ cwd, role })               the engine: run any fw command, hooks, agents, skills
//   runClaudeAgent / claudeAgentOptions  @anthropic-ai/claude-agent-sdk
//   runCopilot / copilotSessionConfig    @github/copilot-sdk
//   runCodex / codexThreadOptions        @openai/codex-sdk
//   runOpencode / opencodePromptBody     @opencode-ai/sdk
//   runAgent(hub, { sdk, module, id })   any of the four by name
//
// The framework depends on none of them: pass the module you import, or let
// loadSdk() find the package installed next to your hub or code repo.
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { FwError } from '../lib/util.mjs';
import { SDK_PACKAGES } from '../lib/runtime.mjs';
import { runClaudeAgent } from './claude-agent-sdk.mjs';
import { runCopilot } from './copilot-sdk.mjs';
import { runCodex } from './codex-sdk.mjs';
import { runOpencode } from './opencode-sdk.mjs';

export { Hub, openHub, setEnv } from './hub.mjs';
export { claudeAgentOptions, claudeHookCallbacks, runClaudeAgent } from './claude-agent-sdk.mjs';
export { copilotSessionConfig, copilotHooks, runCopilot } from './copilot-sdk.mjs';
export { codexThreadOptions, runCodex } from './codex-sdk.mjs';
export { opencodePromptBody, runOpencode } from './opencode-sdk.mjs';
export { unattendedPrompt, runtimeDecision, SDK_PACKAGES } from '../lib/runtime.mjs';

const RUNNERS = { claude: runClaudeAgent, copilot: runCopilot, codex: runCodex, opencode: runOpencode };

// Imports an agent SDK package installed for `from` (a hub or code repo folder),
// then for this framework copy, then globally (NODE_PATH).
export async function loadSdk(name, from = process.cwd()) {
  const pkg = SDK_PACKAGES[name] || name;
  for (const base of [from, process.cwd()]) {
    try {
      const file = createRequire(path.join(path.resolve(base), 'noop.js')).resolve(pkg);
      return await import(pathToFileURL(file).href);
    } catch {
      /* try the next place */
    }
  }
  try {
    return await import(pkg);
  } catch {
    throw new FwError('E_INPUT', `the ${name} SDK is not installed: npm install ${pkg} (in the hub, the code repo or globally)`);
  }
}

export async function runAgent(hub, { sdk, module, ...opts } = {}) {
  const run = RUNNERS[sdk];
  if (!run) throw new FwError('E_INPUT', `unknown agent SDK "${sdk}" (${Object.keys(RUNNERS).join(', ')})`);
  return run(module || (await loadSdk(sdk, hub.cwd)), hub, opts);
}
