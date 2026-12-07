import { execFile, spawn } from 'node:child_process';
import { createSdkMcpServer, query, tool, type PermissionResult, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { AgentEvent, AgentEventType, ImageInput, Payloads } from '../../shared/events';
import { blockText } from '../claudeFiles';
import { parsePartialJson } from '../../shared/partialJson';
import { isWin, which } from '../platform';
import { taskkill } from '../processes';
import { locate } from '../providers';
import type { AgentAdapter, AgentHandle, StartOpts, TeamBridge } from './types';

const TEAM_TOOLS = ['mcp__team__list_agents', 'mcp__team__message_agent'];

function teamServer(team: TeamBridge) {
  const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
  return createSdkMcpServer({
    name: 'team',
    version: '1.0.0',
    tools: [
      tool('list_agents', 'List the agents in this workspace with their role, status, model and last reply.', {}, async () =>
        text(JSON.stringify(await team.list(), null, 2)),
      ),
      tool(
        'message_agent',
        'Send a task or question to one agent by name and wait for its reply. The agent works in its own copy of the repository.',
        { name: z.string().describe('Agent name from list_agents'), message: z.string().describe('What the agent should do') },
        async ({ name, message }) => text(await team.message(name, message)),
      ),
    ],
  });
}

const run = (file: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout: 20_000 }, (err, out) => (err ? reject(err) : resolve(out))),
  );

/** Edit tools whose input streams into a live diff, and how often (ms) it updates. */
const LIVE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write']);
const LIVE_TOOL_MS = 200;

/** Kills a process and all its children (tools the agent started). */
export const killTree = (pid: number) => (isWin ? run('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined) : taskkill(pid).then(() => undefined));

/** Push-based async iterable used as the SDK's streaming prompt input. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake?: () => void;
  private closed = false;
  push(text: string, images: ImageInput[] = []) {
    const content = images.length
      ? [...images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.data } })), ...(text ? [{ type: 'text' as const, text }] : [])]
      : text;
    this.items.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' } as SDKUserMessage);
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    while (!this.closed) {
      if (this.items.length) yield this.items.shift()!;
      else await new Promise<void>((r) => (this.wake = r));
    }
  }
}

let claudePath: string | undefined;

/**
 * The plan's 5-hour and weekly usage, asked of an idle Claude session (no message sent, no tokens; ~6 s).
 * Null when plan limits don't apply (API key, Bedrock…) or Claude isn't installed.
 */
export async function claudeLimits(): Promise<Payloads['limits'] | null> {
  return askIdle(async (q) => {
    // shortcut: experimental SDK API; if a release renames it this throws and the bar keeps its last values until the next turn.
    const r = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    const windows = [r.rate_limits?.five_hour, r.rate_limits?.seven_day].flatMap((w) =>
      w?.utilization == null ? [] : [{ used: Math.round(w.utilization), resetsAt: w.resets_at ? Date.parse(w.resets_at) : undefined }],
    );
    return windows.length ? { windows } : null;
  });
}

let models: Promise<{ value: string; displayName: string }[] | null> | undefined;
/** The models this account can use (Opus 5.5, Sonnet 5.5…), from Claude itself so new ones show up without a release. Asked once per run (~5 s). */
export function claudeModels() {
  return (models ??= askIdle((q) => q.supportedModels()).then(
    (m) => (m?.length ? m : ((models = undefined), null)),
    (e) => {
      models = undefined; // ask again next time
      throw e;
    },
  ));
}

/** Asks an idle Claude session one question (no message sent, no tokens). Null when Claude isn't installed. */
async function askIdle<T>(ask: (q: ReturnType<typeof query>) => Promise<T>, ms = 30_000): Promise<T | null> {
  if (!claudePath && !(await claudeAdapter.detect()).installed) return null;
  const abort = new AbortController();
  // A prompt stream that never sends anything: the session only answers the usage request.
  const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise((r) => abort.signal.addEventListener('abort', r));
  })();
  const q = query({
    prompt,
    options: {
      abortController: abort,
      pathToClaudeCodeExecutable: claudePath,
      settingSources: [],
      spawnClaudeCodeProcess: (o) => spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }),
    },
  });
  const timeout = setTimeout(() => abort.abort(), ms);
  try {
    return await ask(q);
  } finally {
    clearTimeout(timeout);
    abort.abort();
  }
}

export const claudeAdapter: AgentAdapter = {
  id: 'claude',
  label: 'Claude Code',
  models: ['default', 'opus', 'sonnet', 'haiku'],
  worktree: { native: false, verifiedHeadless: false, startArgs: (name) => ['--worktree', name] },

  async detect() {
    try {
      const where = await which('claude');
      // Windows: prefer claude.exe over shims. Elsewhere PATH may be bare (app opened from the Dock), so also try the usual folders.
      claudePath = isWin ? (where.find((p) => p.toLowerCase().endsWith('.exe')) ?? where[0]) : (where[0] ?? (await locate('claude')));
      if (!claudePath) return { installed: false };
      const version = (await run(claudePath, ['--version'])).trim().split(' ')[0];
      // Re-checked at runtime: only trust the flag if --help lists it.
      this.worktree.native = /--worktree/.test(await run(claudePath, ['--help']).catch(() => ''));
      return { installed: true, version, path: claudePath };
    } catch {
      return { installed: false };
    }
  },

  start(opts: StartOpts): AgentHandle {
    const listeners = new Set<(e: AgentEvent) => void>();
    let seq = 0;
    const emit = <T extends AgentEventType>(type: T, payload: Payloads[T], sub?: string) => {
      const e: AgentEvent = { agentId: opts.agentId, seq: ++seq, ts: Date.now(), type, payload, ...(sub ? { sub } : {}) };
      listeners.forEach((cb) => cb(e));
    };

    const inbox = new Inbox();
    const abort = new AbortController();
    const pending = new Map<string, { resolve: (r: PermissionResult) => void; toolName: string; input: Record<string, unknown>; suggestions?: unknown }>();
    let childPid: number | undefined;
    let stderrTail = '';
    let reqSeq = 0;

    const q = query({
      prompt: inbox,
      options: {
        cwd: opts.cwd,
        model: opts.model && opts.model !== 'default' ? opts.model : undefined,
        resume: opts.resumeId,
        abortController: abort,
        pathToClaudeCodeExecutable: claudePath,
        permissionMode: opts.permissionMode ?? 'auto', // Claude's own check; never bypass
        systemPrompt: { type: 'preset', preset: 'claude_code', append: opts.role || undefined },
        settingSources: ['user', 'project', 'local'],
        ...(opts.skills ? { skills: opts.skills } : {}),
        includePartialMessages: true, // stream text as it is written, not only when a block is done
        // Keep Claude's own error output so a crash says why, not just the exit code.
        stderr: (d: string) => (stderrTail = (stderrTail + d).slice(-2000)),
        // An agent imported from .claude/agents runs as that agent (its own prompt, tools and model).
        extraArgs: {
          ...(opts.worktreeName ? { worktree: opts.worktreeName } : {}),
          ...(opts.claudeAgent ? { agent: opts.claudeAgent } : {}),
        },
        ...(opts.team ? { mcpServers: { team: teamServer(opts.team) }, allowedTools: TEAM_TOOLS } : {}),
        // Spawn it ourselves so stop() can kill the whole process tree.
        spawnClaudeCodeProcess: (o) => {
          const env = opts.ponytail ? { ...o.env, PONYTAIL_DEFAULT_MODE: opts.ponytail } : o.env;
          const child = spawn(o.command, o.args, { cwd: o.cwd, env, signal: o.signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
          childPid = child.pid;
          return child;
        },
        canUseTool: (toolName, input, { suggestions }) =>
          new Promise<PermissionResult>((resolve) => {
            const requestId = `${opts.agentId}-perm-${++reqSeq}`;
            pending.set(requestId, { resolve, toolName, input, suggestions });
            emit('status', { status: 'waiting' });
            emit('permission_request', { requestId, toolName, input });
          }),
      },
    });

    const toolNames = new Map<string, string>();
    const liveMsg = new Map<string, string>(); // API message id being streamed, per session/subagent
    // Edit tools' input JSON as it streams, per content block, so the diff grows while Claude writes it.
    const liveTool = new Map<string, { id: string; name: string; json: string; sent: number }>();
    let interrupted = false;
    const handle = (m: SDKMessage) => {
      switch (m.type) {
        case 'stream_event': {
          const sub = m.parent_tool_use_id ?? undefined;
          const ev = m.event;
          if (ev.type === 'message_start') liveMsg.set(sub ?? '', ev.message.id);
          else if (ev.type === 'content_block_delta') {
            const id = `live-${liveMsg.get(sub ?? '')}-${ev.index}`;
            if (ev.delta.type === 'text_delta') emit('message_delta', { id, role: 'assistant', text: ev.delta.text }, sub);
            else if (ev.delta.type === 'thinking_delta') emit('message_delta', { id, role: 'thinking', text: ev.delta.thinking }, sub);
            else if (ev.delta.type === 'input_json_delta') {
              const t = liveTool.get(id);
              if (t) {
                t.json += ev.delta.partial_json;
                // A few updates a second is enough to watch; the full input follows with the assistant message.
                const input = Date.now() - t.sent > LIVE_TOOL_MS && parsePartialJson(t.json);
                if (input) (t.sent = Date.now()), emit('tool_call', { id: t.id, name: t.name, input, partial: true }, sub);
              }
            }
          } else if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use' && LIVE_TOOLS.has(ev.content_block.name)) {
            liveTool.set(`live-${liveMsg.get(sub ?? '')}-${ev.index}`, { id: ev.content_block.id, name: ev.content_block.name, json: '', sent: 0 });
          }
          break;
        }
        case 'system':
          // init arrives at the start of every turn, after send() set 'working': don't drop back to "Starting…".
          if (m.subtype === 'init') emit('status', { status: 'working', sessionId: m.session_id });
          // Claude retries failed API calls silently for minutes; say so once instead of a bare "Thinking…".
          else if (m.subtype === 'api_retry' && m.attempt === 1) {
            const why = m.error_status === 401 ? 'login expired, run `claude` in a terminal and sign in again' : m.error_status ? `HTTP ${m.error_status} (${m.error})` : 'no connection to api.anthropic.com';
            emit('error', { message: `Claude can't reach its API: ${why}. Retrying up to ${m.max_retries} times…` });
          }
          // A background subagent finished (or was stopped): close its run, like the terminal's task list.
          else if (m.subtype === 'task_notification' && m.tool_use_id)
            emit('tool_result', { id: m.tool_use_id, output: m.summary, isError: m.status !== 'completed', task: m.status });
          break;
        case 'assistant': {
          // Messages from a subagent carry the id of the Agent call that started it.
          const sub = m.parent_tool_use_id ?? undefined;
          for (const b of m.message.content) {
            if (b.type === 'text' && b.text.trim()) emit('message', { id: `${m.uuid}-${b.text.length}`, role: 'assistant', text: b.text }, sub);
            else if (b.type === 'thinking' && b.thinking) emit('message', { id: `${m.uuid}-think`, role: 'thinking', text: b.thinking }, sub);
            else if (b.type === 'tool_use') {
              toolNames.set(b.id, b.name);
              emit('tool_call', { id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }, sub);
            }
          }
          break;
        }
        case 'user': {
          const sub = m.parent_tool_use_id ?? undefined;
          const c = m.message.content;
          if (typeof c === 'string' && sub) emit('message', { id: `${m.uuid ?? Date.now()}-u`, role: 'user', text: c }, sub);
          if (Array.isArray(c))
            for (const b of c) {
              if (b.type === 'tool_result')
                emit('tool_result', { id: b.tool_use_id, output: blockText(b.content).slice(0, 8000), isError: !!b.is_error }, sub);
              else if (b.type === 'text' && sub && b.text.trim()) emit('message', { id: `${m.uuid ?? Date.now()}-u`, role: 'user', text: b.text }, sub);
            }
          break;
        }
        case 'rate_limit_event': {
          // The CLI sends both plan windows in unifiedWindows (not in the SDK's types yet); utilization is 0–1, resetsAt in seconds.
          const w = (m.rate_limit_info as { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> }).unifiedWindows;
          const windows = [w?.five_hour, w?.seven_day].flatMap((x) => (x?.utilization == null ? [] : [{ used: Math.round(x.utilization * 100), resetsAt: x.resetsAt && x.resetsAt * 1000 }]));
          if (windows.length) emit('limits', { windows });
          break;
        }
        case 'result': {
          const u = m.usage;
          // Cache reads are the same conversation re-read on every step of a turn; counting them made a few turns look like millions.
          const tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
          emit('usage', { tokens, costUsd: m.total_cost_usd ?? 0, durationMs: m.duration_ms ?? 0 });
          // Claude reports problems like usage limits as an error result with readable text: show that text.
          // A turn the user stopped ends as an error result: that is not a failure to show.
          const failed = (m.subtype !== 'success' || m.is_error) && !interrupted;
          interrupted = false;
          if (failed) emit('error', { message: (m.subtype === 'success' && m.result) || `Turn ended: ${m.subtype}` });
          emit('status', { status: failed ? 'error' : 'done', sessionId: m.session_id });
          break;
        }
      }
    };

    void (async () => {
      try {
        for await (const m of q) handle(m);
      } catch (e) {
        if (!abort.signal.aborted) {
          const why = stderrTail.trim().split(/\r?\n/).slice(-3).join(' ');
          emit('error', { message: `${e instanceof Error ? e.message : String(e)}${why ? `: ${why}` : ''}` });
          emit('status', { status: 'error' });
        }
      } finally {
        emit('ended', {});
      }
    })();

    return {
      send(text, images) {
        // The user's message is shown by the manager (before start); here only the status.
        interrupted = false;
        emit('status', { status: 'working' });
        inbox.push(text, images);
      },
      respondPermission(requestId, allow, always, answers) {
        const p = pending.get(requestId);
        if (!p) return;
        pending.delete(requestId);
        // AskUserQuestion reads the user's choices from updatedInput.answers (question text → answer).
        p.resolve(
          allow
            ? { behavior: 'allow', updatedInput: answers ? { ...p.input, answers } : p.input, ...(always && p.suggestions ? { updatedPermissions: p.suggestions as never } : {}) }
            : { behavior: 'deny', message: p.toolName === 'AskUserQuestion' ? 'The user skipped these questions.' : p.toolName === 'ExitPlanMode' ? 'The user wants to keep planning; do not start yet.' : 'The user denied this action.' },
        );
        emit('status', { status: 'working' });
      },
      async setPermissionMode(mode) {
        await q.setPermissionMode(mode as never);
      },
      async setModel(model) {
        await q.setModel(model === 'default' ? undefined : model);
      },
      async interrupt() {
        interrupted = true;
        pending.forEach((p) => p.resolve({ behavior: 'deny', message: 'Stopped by the user.', interrupt: true }));
        pending.clear();
        await q.interrupt().catch(() => undefined);
        emit('status', { status: 'done' });
      },
      async stop() {
        pending.forEach((p) => p.resolve({ behavior: 'deny', message: 'Agent stopped.' }));
        pending.clear();
        inbox.close();
        abort.abort();
        if (childPid) await killTree(childPid);
        emit('status', { status: 'stopped' });
      },
      pid: () => childPid,
      onEvent(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
  },
};
