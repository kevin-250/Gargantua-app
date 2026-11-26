import { execFile } from 'node:child_process';
import path from 'node:path';
import type { AgentProcess } from '../shared/ipc';
import { isWin } from './platform.ts';

/** One process: a Win32_Process row (PowerShell query) on Windows, a `ps` line elsewhere. */
export type ProcRow = { pid: number; ppid: number; name: string; exe: string | null; cmd: string | null; created: number; mem: number };

// Names without ".exe", so one list serves Windows, macOS and Linux.
const TERMINALS = new Set([
  'cmd', 'powershell', 'pwsh', 'windowsterminal', 'conhost', 'openconsole', 'bash', 'sh',
  'zsh', 'fish', 'dash', 'tmux', 'screen', 'login', 'terminal', 'iterm2', 'gnome-terminal-server', 'konsole', 'alacritty', 'kitty', 'wezterm-gui', 'xterm', 'tilix',
]);
const bare = (name: string) => name.toLowerCase().replace(/\.exe$/, '');

/** Which coding-agent CLI a process is, or null. The Claude desktop app (WindowsApps / AnthropicClaude / Claude.app) is never one. */
export function agentKind(p: Pick<ProcRow, 'name' | 'exe' | 'cmd'>): AgentProcess['provider'] | null {
  const name = bare(p.name);
  const exe = (p.exe ?? '').toLowerCase();
  const cmd = (p.cmd ?? '').toLowerCase().replaceAll('\\', '/');
  if (name === 'claude') return /\\windowsapps\\|\\anthropicclaude\\|\.app\/contents\//.test(exe) || cmd.includes('--type=') ? null : 'claude';
  if (name === 'codex') return 'codex';
  if (name.startsWith('cursor-agent')) return 'cursor';
  if (name === 'opencode') return 'opencode';
  if (name === 'node') {
    if (cmd.includes('@anthropic-ai/claude-code')) return 'claude';
    if (cmd.includes('@openai/codex')) return 'codex';
    if (cmd.includes('@google/gemini-cli')) return 'gemini';
    if (cmd.includes('cursor-agent')) return 'cursor';
    if (cmd.includes('opencode-ai')) return 'opencode';
  }
  return null;
}

const LABEL = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor Agent', opencode: 'opencode' } as const;

/**
 * Process rows → agent rows. `own` maps PIDs of Gargantua's running agents to their agent id;
 * `self` is this Gargantua's main PID. Agents started by another agent are left out: stopping the parent stops them.
 */
export function classify(rows: ProcRow[], self: number, own: Map<number, string>): AgentProcess[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const out: AgentProcess[] = [];
  for (const r of rows) {
    const provider = agentKind(r);
    if (!provider) continue;
    const parent = byPid.get(r.ppid);
    if (parent && agentKind(parent)) continue;
    const agent = /--agent[ =]"?([^\s"]+)/.exec(r.cmd ?? '')?.[1];
    const pname = bare(parent?.name ?? '');
    const source: AgentProcess['source'] =
      own.has(r.pid) || r.ppid === self ? 'gargantua'
      // A reused PID can make a dead parent look alive: a parent must be older than its child.
      : !parent || parent.created > r.created ? 'orphan'
      : pname === 'claude' ? 'desktop'
      : TERMINALS.has(pname) ? 'terminal'
      : 'other';
    out.push({
      pid: r.pid,
      provider,
      name: agent ?? LABEL[provider],
      source,
      parentName: parent?.name,
      started: r.created,
      memory: r.mem,
      agentId: own.get(r.pid),
    });
  }
  return out.sort((a, b) => b.started - a.started);
}

const PS = (script: string) =>
  new Promise<string>((resolve, reject) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20_000, maxBuffer: 32 << 20 }, (err, out) =>
      err ? reject(err) : resolve(out),
    ),
  );

const QUERY = (filter = '') =>
  `Get-CimInstance Win32_Process ${filter} | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; ppid=$_.ParentProcessId; name=$_.Name; exe=$_.ExecutablePath; cmd=$_.CommandLine; created=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); mem=$_.WorkingSetSize } } | ConvertTo-Json -Compress`;

// ps columns: pid, parent pid, resident memory (KiB), start time (5 words with LC_ALL=C), then the full command line.
const PS_COLS = 'pid=,ppid=,rss=,lstart=,args=';
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/;

/** `ps -o pid=,ppid=,rss=,lstart=,args=` output (macOS and Linux) → rows. */
export function parsePs(out: string): ProcRow[] {
  return out.split('\n').flatMap((line) => {
    const m = PS_LINE.exec(line);
    if (!m) return [];
    const cmd = m[5].trim();
    // argv[0]. ps joins arguments with spaces, so an absolute path ("…/Application Support/Claude/…/claude") runs until the
    // first argument that starts with "-" or "/"; a bare name ends at the first space.
    // shortcut: a path with spaces followed by a plain-word argument is still cut wrong; read /proc/<pid>/exe (Linux) or
    // proc_pidpath (macOS) if that ever matters (agent CLIs, node and shells are fine).
    const argv0 = cmd.startsWith('/') ? /^(.+?)(?= -| \/|$)/.exec(cmd)![1] : cmd.split(' ')[0];
    return [{ pid: +m[1], ppid: +m[2], name: path.posix.basename(argv0).replace(/^-/, ''), exe: argv0.startsWith('/') ? argv0 : null, cmd, created: Date.parse(m[4]) || 0, mem: +m[3] * 1024 }];
  });
}

const PS_UNIX = (pid?: number) =>
  new Promise<string>((resolve, reject) =>
    execFile('ps', pid ? ['-o', PS_COLS, '-p', String(pid)] : ['-A', '-o', PS_COLS], { env: { ...process.env, LC_ALL: 'C' }, timeout: 20_000, maxBuffer: 32 << 20 }, (err, out) =>
      // ps -p exits 1 when the process is gone: that is an empty list, not an error.
      err && !(pid && (err as { code?: number }).code === 1) ? reject(err) : resolve(out),
    ),
  );

/** Every process on the PC, or just `pid` (read-only, ~1–2 s on Windows). */
export async function listProcesses(pid?: number): Promise<ProcRow[]> {
  if (!isWin) return parsePs(await PS_UNIX(pid));
  const out = (await PS(QUERY(pid ? `-Filter "ProcessId=${pid}"` : ''))).trim();
  if (!out) return [];
  const v = JSON.parse(out) as ProcRow | ProcRow[];
  return Array.isArray(v) ? v : [v];
}

type KillResult = { ok: true } | { ok: false; reason: 'admin' | 'error'; message: string };

/** Ends a process and everything it started; "admin" when the OS refuses (elevated, or another user's). */
export const taskkill = (pid: number): Promise<KillResult> =>
  isWin
    ? new Promise((resolve) =>
        execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, timeout: 20_000 }, (err, _out, stderr) =>
          resolve(!err ? { ok: true } : /access is denied|acc[eè]s refus/i.test(stderr) ? { ok: false, reason: 'admin', message: stderr.trim() } : { ok: false, reason: 'error', message: (stderr || err.message).trim() }),
        ),
      )
    : killTreeUnix(pid);

/** Unix has no taskkill /T: find the descendants from one ps listing, then SIGKILL the parent first so it cannot start more. */
async function killTreeUnix(pid: number): Promise<KillResult> {
  const rows = await listProcesses().catch(() => [] as ProcRow[]);
  const tree = [pid];
  for (let i = 0; i < tree.length; i++) for (const r of rows) if (r.ppid === tree[i] && !tree.includes(r.pid)) tree.push(r.pid);
  for (const p of tree) {
    try {
      process.kill(p, 'SIGKILL');
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') continue; // already gone
      const message = (e as Error).message;
      return code === 'EPERM' ? { ok: false, reason: 'admin', message } : { ok: false, reason: 'error', message };
    }
  }
  return { ok: true };
}
