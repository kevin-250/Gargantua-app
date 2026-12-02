import { toolEdits, type FileEdit } from './lib/diff.ts';
import type { AgentEvent, AgentStatus, Payloads } from '../shared/events';
import type { AgentRecord, ProjectRecord } from '../shared/model';

export type { Environment, GroupColor, PermissionMode, ViewMode } from '../shared/model';

export type ToolKind = 'read' | 'edit' | 'bash' | 'search' | 'other';

export type ChatItem =
  /** ts: when it was sent (ms); absent for old items without one. */
  | { id: string; kind: 'user' | 'assistant' | 'reasoning' | 'error'; text: string; ts?: number; queued?: boolean; images?: number }
  | {
      id: string;
      kind: 'tool';
      tool: ToolKind;
      title: string;
      input: Record<string, unknown>;
      output?: string;
      /** File changes of an edit tool, for DiffView. */
      edits?: FileEdit[];
      state: 'running' | 'done' | 'error';
    }
  /** toolName/input: AskUserQuestion and ExitPlanMode get their own cards. answers: what the user picked or typed. */
  | { id: string; kind: 'permission'; requestId: string; tool: ToolKind; toolName: string; input: Record<string, unknown>; title: string; detail: string; answer?: 'allow' | 'deny' | 'always'; answers?: Record<string, string> }
  /** The session handed work to a subagent (Claude's Agent tool). Its steps live in runs[id], not here. */
  | { id: string; kind: 'delegation'; agentType: string; description: string; state: Run['state'] };

/** One subagent run inside a session, exactly as Claude Code stores it (<session>/subagents/agent-*.jsonl). */
export type Run = { id: string; agentType: string; description: string; state: 'running' | 'done' | 'error' | 'stopped'; chat: ChatItem[] };

export type SetupState = { state: 'running' | 'done' | 'failed'; log: string[] };

/** Runtime state the renderer keeps per agent (never persisted; transcripts live in Claude's files). */
export type AgentRuntime = { status: AgentStatus; chat: ChatItem[]; setup?: SetupState; loaded?: boolean; runs?: Record<string, Run> };

export type Agent = AgentRecord & AgentRuntime;
export type Project = Omit<ProjectRecord, 'agents'> & { agents: Agent[] };

export const emptyRuntime = (): AgentRuntime => ({ status: 'stopped', chat: [] });

const TOOL_KIND: Record<string, ToolKind> = {
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'bash',
  PowerShell: 'bash',
  Grep: 'search',
  Glob: 'search',
  WebSearch: 'search',
  WebFetch: 'search',
};

const short = (v: unknown) => (typeof v === 'string' ? v.split(/[\\/]/).slice(-2).join('/') : '');

function toolTitle(name: string, input: Record<string, unknown>) {
  const arg = input.command ?? input.description ?? input.pattern ?? input.query ?? input.url;
  const file = short(input.file_path ?? input.notebook_path ?? input.path);
  return `${name}${file ? ` ${file}` : typeof arg === 'string' ? ` ${arg.slice(0, 80)}` : ''}`;
}

const SPAWN_TOOLS = new Set(['Agent', 'Task']);

/** Text still streaming in (message_delta), not yet a finished message. */
export const isLive = (c: ChatItem) => c.id.startsWith('live-');

/** Folds one agent event into the runtime state. Pure, so it is easy to test and replay. */
export function applyEvent(rt: AgentRuntime, e: AgentEvent): AgentRuntime {
  // Events from a subagent go into its run, not the main chat.
  if (e.sub) {
    const run = rt.runs?.[e.sub] ?? { id: e.sub, agentType: 'subagent', description: '', state: 'running' as const, chat: [] };
    const next = applyChat(run.chat, e);
    return next === run.chat ? rt : { ...rt, runs: { ...rt.runs, [e.sub]: { ...run, chat: next } } };
  }
  if (e.type === 'tool_call' && SPAWN_TOOLS.has((e.payload as Payloads['tool_call']).name)) {
    const p = e.payload as Payloads['tool_call'];
    if (rt.chat.some((c) => c.id === p.id)) return rt;
    const agentType = String(p.input.subagent_type ?? 'general-purpose');
    const description = String(p.input.description ?? '');
    const run = rt.runs?.[p.id];
    return {
      ...rt,
      chat: [...rt.chat, { id: p.id, kind: 'delegation', agentType, description, state: 'running' }],
      runs: { ...rt.runs, [p.id]: { id: p.id, agentType, description, state: 'running', chat: run?.chat ?? [] } },
    };
  }
  if (e.type === 'tool_result' && rt.runs?.[(e.payload as Payloads['tool_result']).id]) {
    const p = e.payload as Payloads['tool_result'];
    // A background launch returns at once ("Async agent launched…"); the run ends with its task notification.
    if (!p.task && /^Async agent launched/.test(p.output)) return rt;
    const state = p.task === 'stopped' ? 'stopped' : p.isError ? 'error' : 'done';
    return {
      ...rt,
      chat: rt.chat.map((c) => (c.kind === 'delegation' && c.id === p.id ? { ...c, state } : c)),
      runs: { ...rt.runs, [p.id]: { ...rt.runs[p.id], state } },
    };
  }
  switch (e.type) {
    case 'ended': {
      // The process is gone, so are its background subagents.
      // A process that exits without a result must not leave "Thinking…" up forever.
      // Not 'starting': on restart the old process's 'ended' can arrive after the new one began.
      if (rt.status === 'working' || rt.status === 'waiting') rt = { ...rt, status: 'stopped', chat: rt.chat.filter((c) => !isLive(c)) };
      const live = Object.values(rt.runs ?? {}).filter((r) => r.state === 'running');
      if (!live.length) return rt;
      const ids = new Set(live.map((r) => r.id));
      return {
        ...rt,
        chat: rt.chat.map((c) => (c.kind === 'delegation' && ids.has(c.id) ? { ...c, state: 'stopped' } : c)),
        runs: { ...rt.runs, ...Object.fromEntries(live.map((r) => [r.id, { ...r, state: 'stopped' as const }])) },
      };
    }
    case 'status': {
      const status = (e.payload as Payloads['status']).status;
      // A turn that ended mid-stream leaves no half-written text behind.
      const over = status === 'done' || status === 'error' || status === 'stopped';
      if (over) return { ...rt, status, chat: rt.chat.filter((c) => !isLive(c)) };
      // The next turn has started: queued messages are being worked on now.
      if (status === 'working' && rt.chat.some((c) => 'queued' in c && c.queued))
        return { ...rt, status, chat: rt.chat.map((c) => ('queued' in c && c.queued ? { ...c, queued: false } : c)) };
      return { ...rt, status };
    }
    case 'message_delta': {
      const p = e.payload as Payloads['message_delta'];
      const kind = p.role === 'thinking' ? 'reasoning' : 'assistant';
      if (!rt.chat.some((c) => c.id === p.id)) return { ...rt, chat: [...rt.chat, { id: p.id, kind, text: p.text }] };
      return { ...rt, chat: rt.chat.map((c) => (c.id === p.id && 'text' in c ? { ...c, text: c.text + p.text } : c)) };
    }
    case 'message': {
      const p = e.payload as Payloads['message'];
      if (rt.chat.some((c) => c.id === p.id)) return rt;
      const kind = p.role === 'thinking' ? 'reasoning' : p.role;
      // The finished block replaces its streamed copy.
      return { ...rt, chat: [...rt.chat.filter((c) => !(isLive(c) && c.kind === kind)), { id: p.id, kind, text: p.text, ...(e.ts ? { ts: e.ts } : {}), ...(p.queued ? { queued: true } : {}), ...(p.images ? { images: p.images } : {}) }] };
    }
    case 'tool_call': {
      const p = e.payload as Payloads['tool_call'];
      const known = rt.chat.find((c) => c.id === p.id);
      // A running tool's input may arrive in pieces (live edits): the newer input replaces the older.
      if (known)
        return known.kind === 'tool' && known.state === 'running'
          ? { ...rt, chat: rt.chat.map((c) => (c === known ? { ...known, title: toolTitle(p.name, p.input), input: p.input, edits: toolEdits(p.name, p.input) } : c)) }
          : rt;
      const item: ChatItem = {
        id: p.id,
        kind: 'tool',
        tool: TOOL_KIND[p.name] ?? 'other',
        title: toolTitle(p.name, p.input),
        input: p.input,
        edits: toolEdits(p.name, p.input),
        state: 'running',
      };
      return { ...rt, chat: [...rt.chat, item] };
    }
    case 'tool_result': {
      const p = e.payload as Payloads['tool_result'];
      return {
        ...rt,
        chat: rt.chat.map((c) => (c.kind === 'tool' && c.id === p.id ? { ...c, output: p.output, state: p.isError ? 'error' : 'done' } : c)),
      };
    }
    case 'permission_request': {
      const p = e.payload as Payloads['permission_request'];
      const detail = String(p.input.command ?? p.input.file_path ?? p.input.url ?? p.input.pattern ?? JSON.stringify(p.input).slice(0, 200));
      const item: ChatItem = { id: p.requestId, kind: 'permission', requestId: p.requestId, tool: TOOL_KIND[p.toolName] ?? 'other', toolName: p.toolName, input: p.input, title: `Allow ${p.toolName}?`, detail };
      return { ...rt, status: 'waiting', chat: [...rt.chat, item] };
    }
    case 'error':
      return { ...rt, chat: [...rt.chat, { id: `err-${e.ts}-${rt.chat.length}`, kind: 'error', text: (e.payload as Payloads['error']).message, ...(e.ts ? { ts: e.ts } : {}) }] };
    case 'setup': {
      const p = e.payload as Payloads['setup'];
      const log = p.state === 'running' && rt.setup?.state !== 'running' ? [] : (rt.setup?.log ?? []);
      return { ...rt, setup: { state: p.state, log: p.line ? [...log, p.line].slice(-400) : log }, status: p.state === 'failed' ? 'error' : rt.status };
    }
    default:
      return rt;
  }
}

/** The chat part of applyEvent, used for subagent runs (they have no status or setup of their own). */
function applyChat(chat: ChatItem[], e: AgentEvent): ChatItem[] {
  if (e.type !== 'message' && e.type !== 'message_delta' && e.type !== 'tool_call' && e.type !== 'tool_result' && e.type !== 'error') return chat;
  return applyEvent({ status: 'working', chat }, { ...e, sub: undefined }).chat;
}

/** Workspaces without an avatar get the first one no other workspace uses (none once all `count` are taken). */
export function withAvatars<P extends { avatar?: number }>(ps: P[], count: number): P[] {
  const used = new Set(ps.map((p) => p.avatar));
  return ps.map((p) => {
    if (p.avatar !== undefined) return p;
    const n = Array.from({ length: count }, (_, i) => i).find((i) => !used.has(i));
    if (n === undefined) return p;
    used.add(n);
    return { ...p, avatar: n };
  });
}
