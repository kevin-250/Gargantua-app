import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import type { AgentEvent, AgentEventType, Payloads } from '../../shared/events';

/** Starts a CLI; npm's .cmd shims on Windows only run through cmd.exe. */
export function spawnCli(exe: string, args: string[], cwd: string): ChildProcessWithoutNullStreams {
  const opts = { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'] };
  if (/\.(cmd|bat)$/i.test(exe))
    return spawn('cmd.exe', ['/d', '/s', '/c', `"${[`"${exe}"`, ...args.map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a))].join(' ')}"`], { ...opts, windowsVerbatimArguments: true });
  return spawn(exe, args, opts);
}

type Handler = (params: any) => unknown | Promise<unknown>;

/** JSON-RPC 2.0 over newline-delimited JSON on a child's stdio (Codex app-server, Gemini ACP). */
export class Rpc {
  private next = 1;
  private waiting = new Map<number | string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private onNote = new Map<string, Handler>();
  private onReq = new Map<string, Handler>();
  stderrTail = '';
  private child: ChildProcessWithoutNullStreams;
  private jsonrpc: boolean;

  constructor(child: ChildProcessWithoutNullStreams, jsonrpc = true) {
    this.child = child;
    this.jsonrpc = jsonrpc;
    readline.createInterface({ input: child.stdout }).on('line', (line) => this.receive(line));
    child.stderr.on('data', (d: Buffer) => (this.stderrTail = (this.stderrTail + d.toString()).slice(-2000)));
    child.on('exit', () => {
      const why = new Error(this.stderrTail.trim().split(/\r?\n/).slice(-3).join(' ') || 'The CLI exited.');
      this.waiting.forEach((w) => w.reject(why));
      this.waiting.clear();
    });
  }

  private write(msg: Record<string, unknown>) {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(this.jsonrpc ? { jsonrpc: '2.0', ...msg } : msg)}\n`);
  }

  private receive(line: string) {
    let m: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message?: string; code?: number } };
    try {
      m = JSON.parse(line);
    } catch {
      return; // not protocol output (a stray log line)
    }
    if (m.method && m.id !== undefined) {
      const h = this.onReq.get(m.method);
      if (!h) return this.write({ id: m.id, error: { code: -32601, message: `Gargantua does not handle ${m.method}` } });
      Promise.resolve()
        .then(() => h(m.params))
        .then(
          (result) => this.write({ id: m.id, result: result ?? {} }),
          (e) => this.write({ id: m.id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } }),
        );
    } else if (m.method) this.onNote.get(m.method)?.(m.params);
    else if (m.id !== undefined) {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.reject(Object.assign(new Error(m.error.message ?? 'Request failed'), { code: m.error.code }));
      else w?.resolve(m.result);
    }
  }

  request<T = any>(method: string, params: unknown): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }
  notify(method: string, params: unknown) {
    this.write({ method, params });
  }
  on(method: string, h: Handler) {
    this.onNote.set(method, h);
  }
  handle(method: string, h: Handler) {
    this.onReq.set(method, h);
  }
}

/** The event emitter every adapter needs. */
export function emitter(agentId: string) {
  const listeners = new Set<(e: AgentEvent) => void>();
  let seq = 0;
  return {
    emit<T extends AgentEventType>(type: T, payload: Payloads[T], sub?: string) {
      const e: AgentEvent = { agentId, seq: ++seq, ts: Date.now(), type, payload, ...(sub ? { sub } : {}) };
      listeners.forEach((cb) => cb(e));
    },
    onEvent(cb: (e: AgentEvent) => void) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
