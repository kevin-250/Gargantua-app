import { app } from 'electron';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { PastSession, PermissionMode } from '../../shared/model';
import { locate } from '../providers';
import { killTree } from './claude';
import { emitter, Rpc, spawnCli } from './rpc';
import type { AgentAdapter, AgentHandle, StartOpts } from './types';

// Codex runs as `codex app-server`: JSON-RPC over stdio, the protocol its VS Code extension uses.
// Docs: https://developers.openai.com/codex/app-server

let codexPath: string | undefined;

/** Gargantua's permission modes in Codex terms. Never "never ask + full access". */
const POLICY: Record<PermissionMode, { approvalPolicy: string; sandbox: string }> = {
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  acceptEdits: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  default: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  plan: { approvalPolicy: 'on-request', sandbox: 'read-only' },
};

/** onChild runs right after the spawn, so Stop can kill it even while the handshake is still going. */
async function connect(cwd: string, onChild?: (c: ChildProcessWithoutNullStreams) => void) {
  codexPath ??= await locate('codex'); // the session list can be opened before the agent ever started
  if (!codexPath) throw new Error('Codex is not installed.');
  const child = spawnCli(codexPath, ['app-server'], cwd);
  onChild?.(child);
  const rpc = new Rpc(child, false); // Codex leaves the "jsonrpc" field off the wire
  child.on('error', () => undefined);
  await rpc.request('initialize', { clientInfo: { name: 'gargantua', title: 'Gargantua', version: app.getVersion() }, capabilities: { experimentalApi: true } });
  rpc.notify('initialized', {});
  return { child, rpc };
}

type Item = { id: string; type: string; [k: string]: unknown };

/** A Codex item as a tool row named like Claude's tools, so the UI shows the same icons and titles. */
function toolOf(item: Item): { name: string; input: Record<string, unknown> } | null {
  switch (item.type) {
    case 'commandExecution':
      return { name: 'Bash', input: { command: item.command, cwd: item.cwd } };
    case 'fileChange': {
      const changes = (item.changes as { path: string }[] | undefined) ?? [];
      return { name: 'Edit', input: { file_path: changes[0]?.path, description: changes.length > 1 ? `${changes.length} files` : undefined } };
    }
    case 'mcpToolCall':
      return { name: `mcp__${item.server}__${item.tool}`, input: (item.arguments as Record<string, unknown>) ?? {} };
    case 'dynamicToolCall':
      return { name: String(item.tool), input: (item.arguments as Record<string, unknown>) ?? {} };
    case 'webSearch':
      return { name: 'WebSearch', input: { query: item.query } };
    case 'collabAgentToolCall':
      return { name: 'Agent', input: { description: item.prompt ?? item.tool } };
    default:
      return null;
  }
}

function resultOf(item: Item): { output: string; isError: boolean } {
  const failed = item.status === 'failed' || item.status === 'declined';
  if (item.type === 'commandExecution') return { output: String(item.aggregatedOutput ?? ''), isError: failed || (typeof item.exitCode === 'number' && item.exitCode !== 0) };
  if (item.type === 'fileChange') return { output: ((item.changes as { path: string; diff?: string }[]) ?? []).map((c) => `${c.path}\n${c.diff ?? ''}`).join('\n'), isError: failed };
  if (item.type === 'mcpToolCall') return { output: JSON.stringify(item.error ?? item.result ?? ''), isError: failed || !!item.error };
  return { output: String(item.status ?? ''), isError: failed };
}

export const codexAdapter: AgentAdapter = {
  id: 'codex',
  label: 'Codex',
  models: ['default', 'gpt-5-codex', 'gpt-5'],
  worktree: { native: false, verifiedHeadless: false, startArgs: () => [] },

  async detect() {
    codexPath = await locate('codex');
    return { installed: !!codexPath, path: codexPath };
  },

  async sessions(cwd, limit) {
    const { child, rpc } = await connect(cwd);
    try {
      const r = await rpc.request<{ data: { id: string; name?: string; preview?: string; updatedAt?: number; createdAt?: number }[] }>('thread/list', {
        cwd,
        limit,
        sortKey: 'updated_at',
        sourceKinds: ['cli', 'vscode', 'exec', 'appServer'],
      });
      return r.data.map((t): PastSession => ({ id: t.id, title: t.name || t.preview || 'Untitled', mtime: (t.updatedAt ?? t.createdAt ?? 0) * 1000, entry: 'Codex' }));
    } finally {
      if (child.pid) await killTree(child.pid);
    }
  },

  start(opts: StartOpts): AgentHandle {
    const { emit, onEvent } = emitter(opts.agentId);
    let child: ChildProcessWithoutNullStreams | undefined;
    let rpc: Rpc | undefined;
    let threadId: string | undefined;
    let turnId: string | undefined;
    let turnStart = 0;
    let turnTokens = 0;
    let stopped = false;
    let interrupted = false;
    const queue: string[] = [];
    const pending = new Map<string, (allow: boolean, always?: boolean, answers?: Record<string, string>) => void>();
    const items = new Map<string, Item>();
    let reqSeq = 0;

    const ask = (toolName: string, input: Record<string, unknown>, reply: (allow: boolean, always?: boolean, answers?: Record<string, string>) => unknown) =>
      new Promise((resolve) => {
        const requestId = `${opts.agentId}-perm-${++reqSeq}`;
        pending.set(requestId, (a, al, an) => resolve(reply(a, al, an)));
        emit('status', { status: 'waiting' });
        emit('permission_request', { requestId, toolName, input });
      });

    const startTurn = (text: string) => {
      turnStart = Date.now();
      turnTokens = 0;
      emit('status', { status: 'working', sessionId: threadId });
      rpc!.request('turn/start', { threadId, input: [{ type: 'text', text }] }).catch((e) => {
        emit('error', { message: e.message });
        emit('status', { status: 'error' });
      });
    };

    const ready = (async () => {
      ({ rpc } = await connect(opts.cwd, (c) => {
        child = c;
        c.on('exit', () => {
          if (!stopped && turnId) {
            emit('error', { message: rpc?.stderrTail.trim().split(/\r?\n/).slice(-3).join(' ') || 'Codex exited.' });
            emit('status', { status: 'error' });
          }
          emit('ended', {});
        });
      }));

      rpc.on('turn/started', (p) => (turnId = p.turn.id));
      rpc.on('item/agentMessage/delta', (p) => emit('message_delta', { id: `live-${p.itemId}`, role: 'assistant', text: p.delta }));
      rpc.on('item/reasoning/summaryTextDelta', (p) => emit('message_delta', { id: `live-${p.itemId}-r`, role: 'thinking', text: p.delta }));
      rpc.on('item/started', (p) => {
        const item = p.item as Item;
        items.set(item.id, item);
        const t = toolOf(item);
        if (t) emit('tool_call', { id: item.id, ...t });
      });
      rpc.on('item/completed', (p) => {
        const item = p.item as Item;
        items.delete(item.id);
        if (item.type === 'agentMessage' && String(item.text ?? '').trim()) emit('message', { id: item.id, role: 'assistant', text: String(item.text) });
        else if (item.type === 'reasoning') {
          const text = [...((item.summary as string[]) ?? [])].join('\n\n').trim();
          if (text) emit('message', { id: `${item.id}-r`, role: 'thinking', text });
        } else if (item.type === 'plan' && String(item.text ?? '').trim()) emit('message', { id: item.id, role: 'assistant', text: String(item.text) });
        else if (toolOf(item)) emit('tool_result', { id: item.id, ...resultOf(item), output: resultOf(item).output.slice(0, 8000) });
      });
      rpc.on('thread/tokenUsage/updated', (p) => {
        // `last` is one model call; cached input is the same conversation re-read, not counted (as for Claude).
        const l = p.tokenUsage?.last;
        if (l) turnTokens += (l.inputTokens ?? 0) - (l.cachedInputTokens ?? 0) + (l.outputTokens ?? 0);
      });
      // Plan usage: primary is the short window, secondary the weekly one; usedPercent 0–100, resetsAt in seconds.
      rpc.on('account/rateLimits/updated', (p) => {
        const r = p.rateLimits ?? {};
        const windows = [r.primary, r.secondary].flatMap((x) => (x?.usedPercent == null ? [] : [{ used: Math.round(x.usedPercent), resetsAt: x.resetsAt && x.resetsAt * 1000 }]));
        if (windows.length) emit('limits', { windows });
      });
      rpc.on('error', (p) => {
        if (p.willRetry) return;
        emit('error', { message: p.error?.message ?? 'Codex reported an error.' });
      });
      rpc.on('turn/completed', (p) => {
        turnId = undefined;
        pending.clear();
        emit('usage', { tokens: turnTokens, costUsd: 0, durationMs: Date.now() - turnStart });
        const status = p.turn?.status;
        const failed = status === 'failed' && !interrupted;
        interrupted = false;
        if (failed) emit('error', { message: p.turn.error?.message ?? 'Turn failed.' });
        emit('status', { status: failed ? 'error' : 'done', sessionId: threadId });
        const next = queue.shift();
        if (next) startTurn(next);
      });

      rpc.handle('item/commandExecution/requestApproval', (p) =>
        ask('Bash', { command: p.command ?? (items.get(p.itemId)?.command as string), cwd: p.cwd, description: p.reason ?? undefined }, (allow, always) => ({
          decision: allow ? (always ? 'acceptForSession' : 'accept') : 'decline',
        })),
      );
      rpc.handle('item/fileChange/requestApproval', (p) => {
        const changes = (items.get(p.itemId)?.changes as { path: string }[] | undefined) ?? [];
        return ask('Edit', { file_path: changes[0]?.path ?? p.grantRoot, description: p.reason ?? undefined }, (allow, always) => ({
          decision: allow ? (always ? 'acceptForSession' : 'accept') : 'decline',
        }));
      });
      rpc.handle('item/permissions/requestApproval', (p) =>
        ask('Permissions', { description: p.reason ?? 'Codex asks for more sandbox access', ...p.permissions }, (allow, always) => ({
          permissions: allow ? p.permissions : {},
          scope: always ? 'session' : 'turn',
        })),
      );
      // Codex's questions, shown with the same card as Claude's AskUserQuestion (answers come back keyed by question text).
      rpc.handle('item/tool/requestUserInput', (p) => {
        const qs = (p.questions ?? []) as { id: string; header: string; question: string; options: { label: string; description: string }[] | null }[];
        return ask(
          'AskUserQuestion',
          { questions: qs.map((q) => ({ question: q.question, header: q.header, options: q.options ?? [], multiSelect: false })) },
          (allow, _always, answers) => ({
            answers: allow ? Object.fromEntries(qs.map((q) => [q.id, { answers: answers?.[q.question] ? [answers[q.question]] : [] }])) : {},
          }),
        );
      });

      const common = {
        model: opts.model && opts.model !== 'default' ? opts.model : null,
        cwd: opts.cwd,
        ...POLICY[opts.permissionMode ?? 'auto'],
        developerInstructions: opts.role || null,
        serviceName: 'gargantua',
      };
      let r: { thread: { id: string } } | undefined;
      if (opts.resumeId)
        r = await rpc.request('thread/resume', { threadId: opts.resumeId, ...common, excludeTurns: true }).catch((e) => {
          emit('error', { message: `Could not resume the Codex session (${e.message}); starting a new one.` });
          return undefined;
        });
      r ??= await rpc.request('thread/start', common);
      threadId = r!.thread.id;
    })();

    ready.catch((e) => {
      if (stopped) return;
      emit('error', { message: e instanceof Error ? e.message : String(e) });
      emit('status', { status: 'error' });
    });

    return {
      send(text) {
        interrupted = false;
        emit('status', { status: 'working' });
        void ready.then(() => (turnId ? queue.push(text) : startTurn(text)), () => undefined);
      },
      respondPermission(requestId, allow, always, answers) {
        const reply = pending.get(requestId);
        if (!reply) return;
        pending.delete(requestId);
        reply(allow, always, answers);
        emit('status', { status: 'working' });
      },
      async interrupt() {
        interrupted = true;
        queue.length = 0;
        pending.forEach((reply) => reply(false));
        pending.clear();
        if (rpc && threadId && turnId) await rpc.request('turn/interrupt', { threadId, turnId }).catch(() => undefined);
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
