import type { AgentEvent, ImageInput, ProviderId } from '../../shared/events';
import type { PastSession, PermissionMode } from '../../shared/model';

/** What a supervisor can do with the other agents of its workspace. */
export type TeamBridge = {
  list(): Promise<{ name: string; role: string; status: string; model: string; lastReply?: string }[]>;
  /** Sends a message to one agent and resolves with its reply when its turn ends. */
  message(name: string, text: string): Promise<string>;
};

export type StartOpts = {
  agentId: string;
  cwd: string;
  role?: string;
  model?: string;
  resumeId?: string;
  permissionMode?: PermissionMode;
  /** Native provider worktree name (only when the adapter's worktree.native && verifiedHeadless). */
  worktreeName?: string;
  /** Name of a .claude/agents/<name>.md definition to run as (passed as --agent). */
  claudeAgent?: string;
  /** Only these skills; undefined = all. */
  skills?: string[];
  /** Sets PONYTAIL_DEFAULT_MODE for the session (the plugin reads it at start). */
  ponytail?: string;
  /** Present only for the supervisor. */
  team?: TeamBridge;
};

export interface AgentHandle {
  /** images: Claude only; other providers get the text. */
  send(text: string, images?: ImageInput[]): void;
  respondPermission(requestId: string, allow: boolean, always?: boolean, answers?: Record<string, string>): void;
  /** Stops the current turn (like Esc in the terminal); the session stays open. */
  interrupt(): Promise<void>;
  /** Changes the permission mode of the running session (Claude only). */
  setPermissionMode?(mode: PermissionMode): Promise<void>;
  /** Switches the running session's model (Claude only); others pick it up on the next start. */
  setModel?(model: string): Promise<void>;
  stop(): Promise<void>;
  /** PID of the CLI process, once spawned. */
  pid(): number | undefined;
  onEvent(cb: (e: AgentEvent) => void): () => void;
}

export interface AgentAdapter {
  id: ProviderId;
  label: string;
  models: string[];
  detect(): Promise<{ installed: boolean; version?: string; path?: string }>;
  worktree: {
    native: boolean;
    verifiedHeadless: boolean;
    startArgs(name: string): string[];
  };
  start(opts: StartOpts): AgentHandle;
  /** Past sessions in a folder, newest first. Without it the agent's sessions come from Claude's files. */
  sessions?(cwd: string, limit: number): Promise<PastSession[]>;
}
