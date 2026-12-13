// Types for the AI SDLC Framework SDK (sdk/index.mjs). The agent SDK modules
// are typed loosely on purpose: the framework does not depend on them.

export type Runtime = 'cli' | 'sdk' | 'mcp';
export type AgentSdkName = 'claude' | 'copilot' | 'codex' | 'opencode';
export type CanonicalEvent = 'session.start' | 'prompt.submit' | 'tool.before' | 'tool.after' | 'compact.before' | 'subagent.start' | 'subagent.stop' | 'agent.stop' | 'session.end';

export interface HookResult {
  decision?: 'allow' | 'deny' | 'ask';
  reason?: string;
  context?: string;
  systemMessage?: string;
  block?: boolean;
  blockReason?: string;
}

export interface AgentInfo {
  name: string;
  description: string;
  prompt: string;
  tier: 'light' | 'standard' | 'strong' | string;
  model: string | null;
  readOnly: boolean;
  helper: boolean;
  helpers: string[];
  skills: string[];
}

export interface RunResult {
  runtime: 'cli' | 'sdk';
  harness: AgentSdkName | string;
  role: string;
  id: string;
  result?: string;
  sessionId?: string;
  isError: boolean;
  followUps?: number;
  error?: string;
  [key: string]: unknown;
}

export interface OpenHubOptions {
  /** The hub, a folder inside it, or a code repo linked with `fw link`. Default: process.cwd(). */
  cwd?: string;
  /** The agent role the hub acts as (developer, architect, ...). */
  role?: string;
  /** Session id shared by hooks, the ledger and the fw commands the agent runs. */
  session?: string;
  /** Recorded in the ledger. Default 'sdk'. */
  harness?: string;
}

export declare class Hub {
  constructor(options?: OpenHubOptions);
  readonly cwd: string;
  readonly root: string;
  readonly spoke: { path: string; component?: string; name: string } | null;
  role?: string;
  harness: string;
  session: string;
  readonly config: Record<string, any>;
  project(options?: { role?: string; harness?: string; session?: string }): any;
  /** Any fw command in-process; returns what `fw <command> --json` prints. */
  run(argv: string | string[], options?: { role?: string; harness?: string; session?: string }): Promise<any>;
  context(id: string, role?: string, extra?: string[]): Promise<any>;
  hook(event: { event: CanonicalEvent; tool?: { name: string; input?: unknown }; prompt?: string; role?: string; sessionId?: string; [key: string]: unknown }): Promise<HookResult>;
  allowed(kind: Runtime, name?: string): { ok: boolean; reason?: string };
  assertAllowed(kind: Runtime, name?: string): void;
  agents(harness?: AgentSdkName | string): AgentInfo[];
  agent(role?: string, harness?: AgentSdkName | string): AgentInfo;
  skillDirectories(): string[];
  installedHarnesses(): string[];
  mcpServer(): { command: string; args: string[]; cwd: string };
  prompt(role: string | undefined, id: string, harness?: string): string;
  env(extra?: Record<string, string>): Record<string, string | undefined>;
  begin(run: { id: string; role?: string; runtime?: string; harness?: string }): void;
  finish(run: { id: string; role?: string; runtime?: string; harness?: string; [key: string]: unknown }): void;
  stopCheck(options?: { role?: string; attempt?: number }): Promise<{ block: boolean; reason: string | null; message: string | null }>;
  startContext(options?: { role?: string }): Promise<string>;
}

export declare function openHub(options?: OpenHubOptions): Hub;
export declare function setEnv(vars: Record<string, string | undefined | null>): () => void;

interface RunOptions {
  id: string;
  role?: string;
  /** Replaces the unattended prompt. */
  prompt?: string;
}

// Claude Agent SDK
export declare function claudeHookCallbacks(hub: Hub, options?: { role?: string }): Record<string, Array<{ matcher?: string; hooks: Array<(input: any) => Promise<any>> }>>;
export declare function claudeAgentOptions(hub: Hub, options?: { role?: string; hooks?: 'auto' | boolean; agents?: 'auto' | boolean; mcp?: 'auto' | boolean; systemPrompt?: 'auto' | false; options?: Record<string, any> }): Record<string, any>;
export declare function runClaudeAgent(sdk: { query: (args: { prompt: string; options: any }) => AsyncIterable<any> }, hub: Hub, options: RunOptions & { onMessage?: (message: any) => unknown; hooks?: 'auto' | boolean; agents?: 'auto' | boolean; mcp?: 'auto' | boolean; options?: Record<string, any> }): Promise<RunResult>;

// GitHub Copilot SDK
export declare function copilotHooks(hub: Hub, options?: { role?: string }): Record<string, (input: any, invocation?: any) => Promise<any>>;
export declare function copilotSessionConfig(hub: Hub, options?: { role?: string; agents?: boolean; mcp?: 'auto' | boolean; skills?: boolean; onPermissionRequest?: (...args: any[]) => any; config?: Record<string, any> }): Record<string, any>;
export declare function runCopilot(sdk: { CopilotClient?: new (options?: any) => any; approveAll?: (...args: any[]) => any }, hub: Hub, options: RunOptions & { timeoutMs?: number; client?: any; clientOptions?: Record<string, any>; onPermissionRequest?: (...args: any[]) => any; config?: Record<string, any> }): Promise<RunResult>;

// OpenAI Codex SDK
export declare function codexThreadOptions(hub: Hub, options?: { options?: Record<string, any> }): Record<string, any>;
export declare function runCodex(sdk: { Codex?: new (options?: any) => any }, hub: Hub, options: RunOptions & { codexOptions?: Record<string, any>; options?: Record<string, any>; codex?: any }): Promise<RunResult>;

// OpenCode SDK
export declare function opencodePromptBody(hub: Hub, options: { role?: string; text: string; model?: string }): Record<string, any>;
export declare function runOpencode(sdk: { createOpencode?: (options?: any) => Promise<{ client: any; server?: any }> }, hub: Hub, options: RunOptions & { client?: any; serverOptions?: Record<string, any>; model?: string }): Promise<RunResult>;

// Any of the four by name; the module is loaded with loadSdk() when not given.
export declare function loadSdk(name: AgentSdkName | string, from?: string): Promise<any>;
export declare function runAgent(hub: Hub, options: RunOptions & { sdk: AgentSdkName; module?: any; [key: string]: unknown }): Promise<RunResult>;

export declare function unattendedPrompt(role: string, id: string, options?: { harness?: string }): string;
export declare function runtimeDecision(context: { cfg: any; policy: any }, kind: Runtime, name?: string): { ok: boolean; reason?: string };
export declare const SDK_PACKAGES: Record<AgentSdkName, string>;
