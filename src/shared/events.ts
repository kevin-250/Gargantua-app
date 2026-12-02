export type AgentStatus = 'starting' | 'working' | 'waiting' | 'done' | 'error' | 'stopped';
export type ProviderId = 'claude' | 'codex' | 'gemini' | 'cursor' | 'opencode';

export type AgentEventType =
  | 'status'
  | 'message_delta'
  | 'message'
  | 'tool_call'
  | 'tool_result'
  | 'permission_request'
  | 'usage'
  | 'error'
  | 'ended'
  | 'setup'
  | 'limits';

export type AgentEvent = {
  agentId: string;
  seq: number;
  ts: number;
  type: AgentEventType;
  payload: unknown; // narrow with the Payloads map below
  /**
   * Set when the event comes from a subagent the session started (Claude's Agent tool):
   * the id of that Agent tool call. The UI shows these under that run, not in the main chat.
   */
  sub?: string;
};

/** Payload per event type. */
export type Payloads = {
  status: { status: AgentStatus; sessionId?: string };
  /** A chunk of text still being written; the full 'message' of that role replaces it. */
  message_delta: { id: string; role: 'assistant' | 'thinking'; text: string };
  /** queued: a user message sent while a turn runs; it starts when that turn ends. */
  message: { id: string; role: 'user' | 'assistant' | 'thinking'; text: string; queued?: boolean; images?: number };
  /** partial: the input as streamed so far (edit tools); a later tool_call with the same id replaces it. */
  tool_call: { id: string; name: string; input: Record<string, unknown>; partial?: boolean };
  /** task: how a background subagent (Agent with run_in_background) ended; its first tool_result is only "launched". */
  tool_result: { id: string; output: string; isError: boolean; task?: 'completed' | 'failed' | 'stopped' };
  permission_request: { requestId: string; toolName: string; input: Record<string, unknown> };
  usage: { tokens: number; costUsd: number; durationMs: number };
  error: { message: string };
  ended: Record<string, never>;
  setup: { state: 'running' | 'done' | 'failed'; line?: string };
  /** Plan usage windows, shortest first (Claude: 5 h, 7 days): % used and when it resets (ms). Account-wide, not per agent. */
  limits: { windows: { used: number; resetsAt?: number }[] };
};

/** A pasted image sent with a message: base64 data without the data: prefix. */
export type ImageInput = { mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string };

export const payload = <T extends AgentEventType>(e: AgentEvent, _t: T) => e.payload as Payloads[T];
