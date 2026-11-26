import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { PermissionMode } from '../../shared/model';
import { locate } from '../providers';
import { killTree } from './claude';
import { emitter, Rpc, spawnCli } from './rpc';
import type { AgentAdapter, AgentHandle, StartOpts } from './types';

// Gemini CLI runs in ACP mode (Agent Client Protocol, JSON-RPC over stdio), the mode Zed and JetBrains use.
// Docs: https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/acp-mode.md, https://agentclientprotocol.com

let geminiPath: string | undefined;
let acpFlag = '--experimental-acp'; // older versions; newer ones call it --acp

/** Gargantua's permission modes as Gemini approval modes. Never yolo. */
const MODE: Record<PermissionMode, string> = { auto: 'autoEdit', acceptEdits: 'autoEdit', default: 'default', plan: 'plan' };

/** ACP tool kinds as Claude's tool names, so the UI shows the same icons. */
const KIND: Record<string, string> = { read: 'Read', edit: 'Edit', delete: 'Edit', move: 'Edit', execute: 'Bash', search: 'Grep', fetch: 'WebFetch' };

type ToolCall = { toolCallId: string; title?: string; kind?: string; status?: string; rawInput?: Record<string, unknown>; locations?: { path: string }[]; content?: unknown[] };

const toolOf = (t: ToolCall) => ({
  name: KIND[t.kind ?? ''] ?? t.title ?? 'Tool',
  input: { ...(t.rawInput ?? {}), file_path: t.rawInput?.file_path ?? t.locations?.[0]?.path, description: t.title },
});

const contentText = (content: unknown[] | undefined) =>
  (content ?? [])
    .map((c) => {
      const x = c as { type: string; content?: { text?: string }; path?: string; newText?: string };
      return x.type === 'content' ? (x.content?.text ?? '') : x.type === 'diff' ? `${x.path}\n${x.newText ?? ''}` : '';
    })
    .join('\n');

export const geminiAdapter: AgentAdapter = {
  id: 'gemini',
  label: 'Gemini CLI',
  models: ['default', 'gemini-2.5-pro', 'gemini-2.5-flash'],
  worktree: { native: false, verifiedHeadless: false, startArgs: () => [] },

  async detect() {
    geminiPath = await locate('gemini');
    if (!geminiPath) return { installed: false };
    const help = await new Promise<string>((resolve) => {
      const c = spawnCli(geminiPath!, ['--help'], process.cwd());
      let out = '';
      c.stdout.on('data', (d: Buffer) => (out += d));
      c.on('error', () => resolve(''));
      c.on('close', () => resolve(out));
      setTimeout(() => (c.pid ? void killTree(c.pid) : undefined), 20_000).unref();
    });
    if (/--acp\b/.test(help)) acpFlag = '--acp';
    return { installed: true, path: geminiPath };
  },

  start(opts: StartOpts): AgentHandle {
    const { emit, onEvent } = emitter(opts.agentId);
    let child: ChildProcessWithoutNullStreams | undefined;
    let rpc: Rpc | undefined;
    let sessionId: string | undefined;
    let busy = false;
    let stopped = false;
    let loading = false; // session/load replays the history as updates: not new chat
    let fresh = !opts.resumeId;
    const queue: string[] = [];
    const pending = new Map<string, (allow: boolean, always?: boolean) => void>();
    const shown = new Set<string>();
    let reqSeq = 0;

    // Streamed text, split into one message per stretch between tool calls.
    let seg = 0;
    const buf = { assistant: '', thinking: '' };
    const flush = () => {
      for (const role of ['thinking', 'assistant'] as const)
        if (buf[role].trim()) emit('message', { id: `g-${Date.now()}-${seg}-${role}`, role, text: buf[role] });
      buf.assistant = buf.thinking = '';
      seg++;
    };

    const prompt = async (text: string) => {
      busy = true;
      const started = Date.now();
      emit('status', { status: 'working', sessionId });
      // ACP has no system prompt: the role goes in front of the first message of a new session.
      const body = fresh && opts.role ? `${opts.role}\n\n---\n\n${text}` : text;
      fresh = false;
      try {
        const r = await rpc!.request<{ stopReason: string; usage?: { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number } }>('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: body }],
        });
        flush();
        const u = r.usage ?? {};
        emit('usage', { tokens: (u.inputTokens ?? 0) - (u.cachedReadTokens ?? 0) + (u.outputTokens ?? 0), costUsd: 0, durationMs: Date.now() - started });
        const failed = r.stopReason === 'refusal' || r.stopReason === 'max_tokens' || r.stopReason === 'max_turn_requests';
        if (failed) emit('error', { message: `Turn ended: ${r.stopReason}` });
        emit('status', { status: failed ? 'error' : 'done', sessionId });
      } catch (e) {
        flush();
        if (!stopped) {
          emit('error', { message: e instanceof Error ? e.message : String(e) });
          emit('status', { status: 'error' });
        }
      }
      busy = false;
      const next = queue.shift();
      if (next) void prompt(next);
    };

    const ready = (async () => {
      if (!geminiPath) throw new Error('Gemini CLI is not installed.');
      const args = [acpFlag, ...(opts.model && opts.model !== 'default' ? ['-m', opts.model] : [])];
      child = spawnCli(geminiPath, args, opts.cwd);
      child.on('error', () => undefined);
      child.on('exit', () => {
        if (!stopped && busy) emit('status', { status: 'error' });
        emit('ended', {});
      });
      rpc = new Rpc(child);

      rpc.on('session/update', (p) => {
        if (loading) return;
        const u = p.update;
        switch (u.sessionUpdate) {
          case 'agent_message_chunk':
          case 'agent_thought_chunk': {
            const role = u.sessionUpdate === 'agent_message_chunk' ? 'assistant' : 'thinking';
            const text = u.content?.type === 'text' ? String(u.content.text ?? '') : '';
            if (u._meta?.reset) buf[role] = ''; // Gemini restarted the reply after a retry
            buf[role] += text;
            emit('message_delta', { id: `live-g${seg}-${role}`, role, text });
            break;
          }
          case 'tool_call':
            flush();
            if (!shown.has(u.toolCallId)) {
              shown.add(u.toolCallId);
              emit('tool_call', { id: u.toolCallId, ...toolOf(u) });
            }
            if (u.status === 'completed' || u.status === 'failed') emit('tool_result', { id: u.toolCallId, output: contentText(u.content).slice(0, 8000), isError: u.status === 'failed' });
            break;
          case 'tool_call_update':
            if (u.status === 'completed' || u.status === 'failed') emit('tool_result', { id: u.toolCallId, output: contentText(u.content).slice(0, 8000), isError: u.status === 'failed' });
            break;
        }
      });

      rpc.handle('session/request_permission', (p) =>
        new Promise((resolve) => {
          const options = (p.options ?? []) as { optionId: string; kind: string }[];
          const pick = (kind: string) => options.find((o) => o.kind === kind)?.optionId;
          const requestId = `${opts.agentId}-perm-${++reqSeq}`;
          pending.set(requestId, (allow, always) => {
            const optionId = allow ? ((always && pick('allow_always')) || pick('allow_once')) : pick('reject_once');
            resolve({ outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
          });
          emit('status', { status: 'waiting' });
          emit('permission_request', { requestId, ...((t) => ({ toolName: t.name, input: t.input }))(toolOf(p.toolCall)) });
        }),
      );

      await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
      if (opts.resumeId) {
        loading = true;
        await rpc
          .request('session/load', { sessionId: opts.resumeId, cwd: opts.cwd, mcpServers: [] })
          .then(() => (sessionId = opts.resumeId))
          .catch((e) => emit('error', { message: `Could not resume the Gemini session (${e.message}); starting a new one.` }));
        loading = false;
      }
      if (!sessionId) {
        sessionId = (await rpc.request<{ sessionId: string }>('session/new', { cwd: opts.cwd, mcpServers: [] })).sessionId;
        fresh = true;
      }
      await rpc.request('session/set_mode', { sessionId, modeId: MODE[opts.permissionMode ?? 'auto'] }).catch(() => undefined);
    })();

    ready.catch((e) => {
      if (stopped) return;
      const msg = e instanceof Error ? e.message : String(e);
      emit('error', { message: /auth/i.test(msg) ? `${msg}. Run \`gemini\` in a terminal once to sign in.` : msg });
      emit('status', { status: 'error' });
    });

    return {
      send(text) {
        emit('status', { status: 'working' });
        void ready.then(() => void (busy ? queue.push(text) : prompt(text)), () => undefined);
      },
      respondPermission(requestId, allow, always) {
        const reply = pending.get(requestId);
        if (!reply) return;
        pending.delete(requestId);
        reply(allow, always);
        emit('status', { status: 'working' });
      },
      async interrupt() {
        queue.length = 0;
        pending.forEach((reply) => reply(false));
        pending.clear();
        if (rpc && sessionId) rpc.notify('session/cancel', { sessionId });
        emit('status', { status: 'done' });
      },
      async stop() {
        stopped = true;
        pending.forEach((reply) => reply(false));
        pending.clear();
        if (child?.pid) await killTree(child.pid);
        emit('status', { status: 'stopped' });
      },
      pid: () => child?.pid,
      onEvent,
    };
  },
};
