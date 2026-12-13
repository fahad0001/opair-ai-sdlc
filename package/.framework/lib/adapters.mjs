// Harness adapters: translate each tool's hook input into a canonical event and
// the canonical result back into that tool's expected output.
//
//   fw hook <event> --harness <name> [--role <role>]   reads JSON on stdin, writes JSON on stdout
//
// v4 event names (the repository hook file): session-start, prompt, pre-tool,
// post-tool, pre-compact, subagent-start, subagent-stop, stop, session-end.
//
// Supported: claude (Claude Code), copilot (GitHub Copilot CLI and VS Code agent
// hooks), codex (OpenAI Codex), cursor, gemini (Gemini CLI). OpenCode loads the
// engine in-process (see adapters/opencode-plugin.mjs) and calls handleEvent.
import { handleEvent } from './hooks.mjs';
import { readStdin } from './util.mjs';

const V4_EVENTS = { 'session-start': ['session.start', 'sessionStart'], prompt: ['prompt.submit', 'userPromptTransformed'], 'pre-tool': ['tool.before', 'preToolUse'], 'post-tool': ['tool.after', 'postToolUse'], 'pre-compact': ['compact.before', 'preCompact'], 'subagent-start': ['subagent.start', 'subagentStart'], 'subagent-stop': ['subagent.stop', 'subagentStop'], stop: ['agent.stop', 'agentStop'], 'session-end': ['session.end', 'sessionEnd'] };
const CLAUDE_EVENTS = { SessionStart: 'session.start', UserPromptSubmit: 'prompt.submit', PreToolUse: 'tool.before', PostToolUse: 'tool.after', PreCompact: 'compact.before', SubagentStart: 'subagent.start', SubagentStop: 'subagent.stop', Stop: 'agent.stop', SessionEnd: 'session.end' };
const COPILOT_EVENTS = { sessionStart: 'session.start', userPromptSubmitted: 'prompt.submit', userPromptTransformed: 'prompt.submit', preToolUse: 'tool.before', postToolUse: 'tool.after', preCompact: 'compact.before', subagentStart: 'subagent.start', subagentStop: 'subagent.stop', agentStop: 'agent.stop', sessionEnd: 'session.end' };
const CURSOR_EVENTS = { sessionStart: 'session.start', beforeSubmitPrompt: 'prompt.submit', beforeShellExecution: 'tool.before', beforeMCPExecution: 'tool.before', beforeReadFile: 'tool.before', preToolUse: 'tool.before', afterFileEdit: 'tool.after', afterShellExecution: 'tool.after', afterMCPExecution: 'tool.after', postToolUse: 'tool.after', stop: 'agent.stop', subagentStop: 'subagent.stop', sessionEnd: 'session.end' };
const GEMINI_EVENTS = { SessionStart: 'session.start', BeforeAgent: 'prompt.submit', BeforeTool: 'tool.before', AfterTool: 'tool.after', PreCompress: 'compact.before', AfterAgent: 'agent.stop', SessionEnd: 'session.end' };

// Normalise a tool call from any harness into { name, kind, command, paths, url, server, input }.
export function normalizeTool(name = '', input = {}) {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      input = { raw: input };
    }
  }
  input = input || {};
  const n = String(name);
  const lower = n.toLowerCase();
  const pathKeys = ['file_path', 'filePath', 'path', 'filename', 'absolute_path', 'notebook_path', 'target_file', 'file'];
  const paths = [];
  for (const k of pathKeys) if (typeof input[k] === 'string') paths.push(input[k]);
  if (Array.isArray(input.paths)) paths.push(...input.paths.filter((x) => typeof x === 'string'));
  if (Array.isArray(input.edits)) for (const e of input.edits) if (e?.file_path || e?.path) paths.push(e.file_path || e.path);
  let command = input.command ?? input.cmd ?? input.script;
  if (Array.isArray(command)) command = command.join(' ');
  // apply_patch (Codex) and patch-style inputs carry paths in the patch text.
  const patch = typeof input.patch === 'string' ? input.patch : typeof input.input === 'string' && input.input.includes('*** ') ? input.input : typeof input.raw === 'string' && input.raw.includes('*** Begin Patch') ? input.raw : null;
  if (patch) for (const m of patch.matchAll(/\*\*\* (?:Add|Update|Delete) File: (.+)/g)) paths.push(m[1].trim());
  let kind = 'other';
  let server;
  const mcp = n.match(/^mcp__([^_]+(?:_[^_]+)*?)__/) || n.match(/^mcp_([a-z0-9-]+)_/i);
  if (mcp) {
    kind = 'mcp';
    server = mcp[1];
  } else if (/^(bash|shell|exec_command|local_shell|run_shell_command|run_terminal_cmd|terminal|powershell|execute|beforeshellexecution)$/i.test(n) || (command && !paths.length && /shell|bash|command|terminal|exec/i.test(n))) kind = 'shell';
  else if (/^(write|edit|multiedit|notebookedit|create|str_replace|str_replace_editor|apply_patch|write_file|replace|edit_file|search_replace|insert|patch|afterfileedit)$/i.test(n) || patch) kind = 'write';
  else if (/^(read|view|read_file|read_many_files|cat|open_file|beforereadfile)$/i.test(n)) kind = 'read';
  else if (/^(glob|grep|ls|list|search|search_file_content|codebase_search|file_search|find)$/i.test(n)) kind = 'search';
  else if (/^(webfetch|web_fetch|fetch|websearch|web_search|google_web_search)$/i.test(n)) kind = 'web';
  else if (/^(task|agent|subagent|delegate|runsubagent)$/i.test(n)) kind = 'agent';
  if (lower === 'str_replace_editor' && input.command === 'view') kind = 'read';
  const url = input.url || input.uri || (kind === 'web' && typeof input.prompt === 'string' ? input.prompt.match(/https?:\/\/\S+/)?.[0] : undefined);
  return { name: n, kind, command: kind === 'shell' ? command : undefined, paths: [...new Set(paths)], url, server, input };
}

export function parseInput(harness, eventArg, raw) {
  let j = {};
  try {
    j = raw ? JSON.parse(raw) : {};
  } catch {
    j = {};
  }
  const base = { harness, cwd: j.cwd || j.workspace_roots?.[0] || process.cwd(), raw: j };
  if (harness === 'claude' || (harness === 'copilot' && j.hook_event_name) || harness === 'codex') {
    const ev = CLAUDE_EVENTS[j.hook_event_name || eventArg] || eventArg;
    return { ...base, event: ev, sessionId: j.session_id ? `${harness}-${j.session_id}` : undefined, tool: j.tool_name ? normalizeTool(j.tool_name, j.tool_input) : undefined, prompt: j.prompt, stopHookActive: !!j.stop_hook_active, role: j.agent_type || j.subagent_type || process.env.FW_ROLE, source: j.source, reason: j.reason };
  }
  if (harness === 'copilot') {
    const name = eventArg || j.event || j.hookEventName;
    const ev = COPILOT_EVENTS[name] || name;
    const sid = j.sessionId || j.session_id || process.env.COPILOT_SESSION_ID || `ppid${process.ppid}`;
    return { ...base, event: ev, copilotEvent: name, sessionId: `copilot-${sid}`, tool: j.toolName ? normalizeTool(j.toolName, j.toolArgs) : undefined, prompt: j.prompt || j.transformedPrompt || j.initialPrompt, transformedPrompt: j.transformedPrompt, stopHookActive: !!(j.stop_hook_active || j.stopHookActive), role: process.env.FW_ROLE, source: j.source };
  }
  if (harness === 'cursor') {
    const name = j.hook_event_name || eventArg;
    const ev = CURSOR_EVENTS[name] || name;
    let tool;
    if (name === 'beforeShellExecution' || name === 'afterShellExecution') tool = normalizeTool('shell', { command: j.command });
    else if (name === 'beforeReadFile') tool = normalizeTool('read', { file_path: j.file_path });
    else if (name === 'afterFileEdit') tool = normalizeTool('write', { file_path: j.file_path });
    else if (name === 'beforeMCPExecution' || name === 'afterMCPExecution') tool = { ...normalizeTool(`mcp__${j.server || j.url || 'unknown'}__${j.tool_name}`, j.tool_input), server: j.server || j.url };
    else if (j.tool_name) tool = normalizeTool(j.tool_name, j.tool_input);
    return { ...base, event: ev, cursorEvent: name, sessionId: j.conversation_id ? `cursor-${j.conversation_id}` : undefined, tool, prompt: j.prompt, stopHookActive: (j.loop_count || 0) > 0, loopCount: j.loop_count || 0, role: process.env.FW_ROLE };
  }
  if (harness === 'gemini') {
    const name = j.hook_event_name || eventArg;
    const ev = GEMINI_EVENTS[name] || name;
    return { ...base, event: ev, geminiEvent: name, sessionId: j.session_id ? `gemini-${j.session_id}` : undefined, tool: j.tool_name ? normalizeTool(j.tool_name, j.tool_input) : undefined, prompt: j.prompt || j.llm_request?.messages?.at?.(-1)?.content, stopHookActive: !!j.stop_hook_active, role: process.env.FW_ROLE, source: j.source };
  }
  return { ...base, event: eventArg, tool: j.tool ? normalizeTool(j.tool.name, j.tool.input) : undefined, prompt: j.prompt, sessionId: j.session_id };
}

// Returns { stdout, stderr, exitCode }.
export function formatOutput(harness, ev, res) {
  const out = (obj) => ({ stdout: obj ? JSON.stringify(obj) : '', stderr: '', exitCode: 0 });
  const deny = res.decision === 'deny';
  const ask = res.decision === 'ask';
  if (harness === 'claude' || (harness === 'copilot' && ev.raw?.hook_event_name)) {
    const name = ev.raw?.hook_event_name;
    if (ev.event === 'tool.before') {
      if (deny || ask) return out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: res.decision, permissionDecisionReason: res.reason } });
      return out(res.context ? { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: res.context } } : null);
    }
    if (ev.event === 'agent.stop' || ev.event === 'subagent.stop') {
      if (res.block) return out({ decision: 'block', reason: res.blockReason });
      return out(res.systemMessage ? { systemMessage: res.systemMessage } : null);
    }
    if (ev.event === 'tool.after') {
      if (res.block) return out({ decision: 'block', reason: res.blockReason, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: res.context } });
      return out(res.context ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: res.context } } : null);
    }
    if (['session.start', 'prompt.submit', 'subagent.start'].includes(ev.event) && res.context) return out({ hookSpecificOutput: { hookEventName: name || { 'session.start': 'SessionStart', 'prompt.submit': 'UserPromptSubmit', 'subagent.start': 'SubagentStart' }[ev.event], additionalContext: res.context }, ...(res.systemMessage ? { systemMessage: res.systemMessage } : {}) });
    return out(res.systemMessage ? { systemMessage: res.systemMessage } : null);
  }
  if (harness === 'codex') {
    if (ev.event === 'tool.before' && (deny || ask)) return { stdout: '', stderr: res.reason || 'blocked by fw policy', exitCode: 2 };
    if (ev.event === 'agent.stop' && res.block) return out({ decision: 'block', reason: res.blockReason });
    if (ev.event === 'tool.after' && res.block) return out({ decision: 'block', reason: res.blockReason });
    if (res.context) return out({ hookSpecificOutput: { hookEventName: ev.raw?.hook_event_name, additionalContext: res.context } });
    return out(res.systemMessage ? { systemMessage: res.systemMessage } : null);
  }
  if (harness === 'copilot') {
    const name = ev.copilotEvent;
    if (name === 'preToolUse') return out(deny || ask ? { permissionDecision: res.decision, permissionDecisionReason: res.reason } : null);
    if (name === 'postToolUse') return out(res.context ? { additionalContext: res.context } : null);
    if (name === 'agentStop' || name === 'subagentStop') return out(res.block ? { decision: 'block', reason: res.blockReason } : null);
    if (name === 'userPromptTransformed' && (res.context || res.prompt)) return out({ modifiedTransformedPrompt: `${res.prompt ?? ev.transformedPrompt ?? ev.prompt ?? ''}${res.context ? `\n\n<fw-context>\n${res.context}\n</fw-context>` : ''}` });
    if (name === 'sessionStart' && res.context) return out({ additionalContext: res.context });
    return out(null);
  }
  if (harness === 'cursor') {
    const name = ev.cursorEvent;
    if (name?.startsWith('before') && name !== 'beforeSubmitPrompt') return out({ permission: res.decision === 'deny' ? 'deny' : res.decision === 'ask' ? 'ask' : 'allow', user_message: res.reason, agent_message: res.reason });
    if (name === 'preToolUse') return out({ permission: res.decision, user_message: res.reason, agent_message: res.reason });
    if (name === 'beforeSubmitPrompt') return out({ continue: true });
    if (name === 'stop' || name === 'subagentStop') return out(res.block ? { followup_message: res.blockReason } : {});
    if (name === 'sessionStart') return out(res.context ? { additional_context: res.context } : {});
    if (name?.startsWith('after') || name === 'postToolUse') return out(res.context ? { additional_context: res.context, agent_message: res.context } : {});
    return out({});
  }
  if (harness === 'gemini') {
    if (ev.event === 'tool.before' && (deny || ask)) return out({ decision: 'deny', reason: res.reason });
    if (ev.event === 'agent.stop' && res.block) return out({ decision: 'deny', reason: res.blockReason });
    if (ev.event === 'tool.after' && res.block) return out({ decision: 'block', reason: res.blockReason, hookSpecificOutput: { additionalContext: res.context } });
    if (res.context) return out({ hookSpecificOutput: { hookEventName: ev.geminiEvent, additionalContext: res.context }, ...(res.systemMessage ? { systemMessage: res.systemMessage } : {}) });
    return out(res.systemMessage ? { systemMessage: res.systemMessage } : {});
  }
  return out(res);
}

export async function runHook(harness, eventArg, { role } = {}) {
  const raw = await readStdin(3000);
  const v4 = V4_EVENTS[eventArg];
  const ev = parseInput(harness, v4 && harness === 'copilot' ? v4[1] : eventArg, raw);
  if (v4 && (!ev.event || ev.event === eventArg)) ev.event = v4[0];
  if (role) ev.role = role;
  if (!ev.event) return { stdout: '', stderr: '', exitCode: 0 };
  const res = await handleEvent(ev);
  return formatOutput(harness, ev, res);
}
