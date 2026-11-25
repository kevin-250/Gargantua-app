import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { AgentEvent } from '../shared/events';
import type { PastSession, RoleFile } from '../shared/model';
import { agentFile, type AgentFileFields } from '../shared/agentFile.ts';

const projectsDir = () => path.join(os.homedir(), '.claude', 'projects');

/** Claude Code's folder name for a cwd: every non-alphanumeric char becomes "-" (C:\A\B → C--A-B). */
export const encodeCwd = (cwd: string) => path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');

function frontMatter(md: string) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  const get = (k: string) => m?.[1].match(new RegExp(`^${k}:\\s*(.*)$`, 'm'))?.[1].trim().replace(/^["']|["']$/g, '') ?? '';
  return { name: get('name'), description: get('description'), model: get('model') };
}

export async function readRoles(repo: string): Promise<RoleFile[]> {
  const dir = path.join(repo, '.claude', 'agents');
  const files = await fs.readdir(dir).catch(() => [] as string[]);
  const out: RoleFile[] = [];
  for (const f of files.filter((f) => f.endsWith('.md'))) {
    const fm = frontMatter(await fs.readFile(path.join(dir, f), 'utf8'));
    out.push({ slug: f.slice(0, -3), name: fm.name || f.slice(0, -3), description: fm.description, model: fm.model || undefined });
  }
  return out;
}

const agentPath = (home: string, slug: string) => path.join(home, '.claude', 'agents', `${slug}.md`);
const isExists = (e: unknown) => (e as NodeJS.ErrnoException).code === 'EEXIST';

/**
 * Writes .claude/agents/<slug>.md so the agent also works as `claude --agent <slug>`. Never overwrites:
 * with `tryOthers` it takes the first free slug (frontend, frontend-2, …), else gives up when the file exists.
 * Returns the slug written, or null.
 */
export async function createAgentFile(home: string, base: string, a: AgentFileFields, tryOthers: boolean): Promise<string | null> {
  await fs.mkdir(path.join(home, '.claude', 'agents'), { recursive: true });
  for (let n = 1; n <= (tryOthers ? 20 : 1); n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    try {
      await fs.writeFile(agentPath(home, slug), agentFile(slug, a), { flag: 'wx' });
      return slug;
    } catch (e) {
      if (!isExists(e)) throw e;
    }
  }
  return null;
}

/**
 * Rewrites a file Gargantua wrote, after the agent's name, role, model or tools changed in the app.
 * If the file no longer matches what Gargantua last wrote (edited by hand, or deleted), it is left alone
 * and 'released' is returned: from then on it is the user's file.
 */
export async function syncAgentFile(home: string, slug: string, before: AgentFileFields, after: AgentFileFields): Promise<'same' | 'written' | 'released'> {
  const next = agentFile(slug, after);
  const prev = agentFile(slug, before);
  if (next === prev) return 'same';
  const current = await fs.readFile(agentPath(home, slug), 'utf8').catch(() => null);
  if (current?.replace(/\r\n/g, '\n') !== prev) return 'released';
  await fs.writeFile(agentPath(home, slug), next);
  return 'written';
}

/** Reads the start of a session file: first user text, which agent it ran as (--agent), where it was started. */
async function sessionHead(file: string): Promise<{ title: string; agent?: string; entry?: string; permissionMode?: string }> {
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: 'utf8' }) });
  let title: string | undefined;
  let agent: string | undefined;
  let entry: string | undefined;
  let permissionMode: string | undefined;
  let n = 0;
  try {
    for await (const line of rl) {
      if (++n > 200 || (title && agent && entry && permissionMode)) break;
      try {
        const j = JSON.parse(line);
        agent ??= typeof j.agentSetting === 'string' ? j.agentSetting : undefined;
        entry ??= typeof j.entrypoint === 'string' ? j.entrypoint : undefined;
        permissionMode ??= typeof j.permissionMode === 'string' ? j.permissionMode : undefined;
        const c = j.type === 'user' && !j.isMeta ? j.message?.content : undefined;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((b: { type: string }) => b.type === 'text')?.text : undefined;
        if (!title && text && !text.startsWith('<')) title = text.slice(0, 80);
      } catch {
        /* skip bad line */
      }
    }
  } finally {
    rl.close();
  }
  return { title: title ?? 'Untitled session', agent, entry, permissionMode };
}

/**
 * Claude Code sessions for a folder, newest first — the same ones `claude --resume` sees.
 * With `agent`, only sessions started as `claude --agent <agent>` (from the terminal or from Gargantua).
 */
export async function pastSessions(repo: string, limit = 15, agent?: string): Promise<PastSession[]> {
  const dir = path.join(projectsDir(), encodeCwd(repo));
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.jsonl'));
  const stats = await Promise.all(names.map(async (n) => ({ n, mtime: (await fs.stat(path.join(dir, n))).mtimeMs })));
  stats.sort((a, b) => b.mtime - a.mtime);
  const out: PastSession[] = [];
  for (const { n, mtime } of stats) {
    if (out.length >= limit) break;
    const head = await sessionHead(path.join(dir, n));
    if (agent !== undefined && head.agent !== agent) continue;
    out.push({ id: n.slice(0, -6), mtime, title: head.title, agent: head.agent, entry: head.entry, permissionMode: head.permissionMode });
  }
  return out;
}

async function findSessionFile(sessionId: string): Promise<string | null> {
  if (!/^[\w-]+$/.test(sessionId)) return null;
  const dirs = await fs.readdir(projectsDir()).catch(() => [] as string[]);
  for (const d of dirs) {
    const f = path.join(projectsDir(), d, `${sessionId}.jsonl`);
    if (await fs.stat(f).then(() => true, () => false)) return f;
  }
  return null;
}

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean };

export const blockText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: Block) => (b.type === 'text' ? b.text : '')).join('') : '';

/**
 * Rebuilds display events from Claude's own files (read-only; nothing is copied): the session itself, then each
 * subagent run in <session>/subagents/agent-*.jsonl, tagged with the Agent call that started it (from its .meta.json).
 */
export async function transcriptEvents(agentId: string, sessionId: string): Promise<AgentEvent[]> {
  const file = await findSessionFile(sessionId);
  if (!file) return [];
  const out: AgentEvent[] = [];
  let seq = 0;
  await readTranscript(file, (type, payload, ts) => out.push({ agentId, seq: -(++seq), ts, type, payload }));
  const subDir = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
  for (const meta of (await fs.readdir(subDir).catch(() => [] as string[])).filter((f) => f.endsWith('.meta.json'))) {
    try {
      const m = JSON.parse(await fs.readFile(path.join(subDir, meta), 'utf8')) as { toolUseId?: string; requestShape?: string };
      const run = path.join(subDir, meta.replace(/.meta.json$/, '.jsonl'));
      if (!m.toolUseId) continue;
      await readTranscript(run, (type, payload, ts) => out.push({ agentId, seq: -(++seq), ts, type, payload, sub: m.toolUseId }), true);
      // A background run with no finish record whose file went quiet was cut off (its session ended): show it stopped.
      // shortcut: 10 quiet minutes = stopped; a live run that thinks longer than that looks stopped until it writes again.
      const closed = out.some((e) => e.type === 'tool_result' && !e.sub && (e.payload as { id?: string; task?: string }).id === m.toolUseId && (e.payload as { task?: string }).task);
      const quietMs = Date.now() - (await fs.stat(run).then((s) => s.mtimeMs, () => 0));
      if (m.requestShape === 'background' && !closed && quietMs > 10 * 60_000)
        out.push({ agentId, seq: -(++seq), ts: 0, type: 'tool_result', payload: { id: m.toolUseId, output: 'No finish record; its session ended.', isError: true, task: 'stopped' } });
    } catch {
      /* unreadable run: skip */
    }
  }
  return out;
}

/** "<task-notification>…" user message: how a background task ended. Agents may name only their agent id (task-id). */
export function taskNotification(text: string, agentToTool: Map<string, string>) {
  if (!text.startsWith('<task-notification>')) return null;
  const tag = (t: string) => new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(text)?.[1].trim();
  const id = tag('tool-use-id') ?? agentToTool.get(tag('task-id') ?? '');
  const status = tag('status');
  if (!id || (status !== 'completed' && status !== 'failed' && status !== 'stopped')) return null;
  return { id, output: tag('summary') ?? '', isError: status !== 'completed', task: status } as const;
}

async function readTranscript(file: string, push: (type: AgentEvent['type'], payload: unknown, ts: number) => void, isRun = false) {
  let seq = 0;
  const agentToTool = new Map<string, string>(); // background agent id → the Agent call that launched it
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: 'utf8' }) });
  for await (const line of rl) {
    let j: { type?: string; isMeta?: boolean; uuid?: string; timestamp?: string; message?: { content?: unknown } };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if ((j.type !== 'user' && j.type !== 'assistant') || j.isMeta) continue;
    const c = j.message?.content;
    const ts = Date.parse(j.timestamp ?? '') || 0;
    if (typeof c === 'string') {
      const done = taskNotification(c, agentToTool);
      if (done) push('tool_result', done, ts);
      else if (!c.startsWith('<')) push('message', { id: j.uuid ?? String(++seq), role: j.type, text: c }, ts);
      continue;
    }
    for (const b of (Array.isArray(c) ? c : []) as Block[]) {
      if (b.type === 'text' && b.text && !b.text.startsWith('<')) push('message', { id: `${j.uuid}-${++seq}`, role: j.type, text: b.text }, ts);
      else if (b.type === 'thinking' && b.thinking) push('message', { id: `${j.uuid}-${++seq}`, role: 'thinking', text: b.thinking }, ts);
      else if (b.type === 'tool_use') push('tool_call', { id: b.id, name: b.name, input: b.input ?? {} }, ts);
      else if (b.type === 'tool_result') {
        const out = blockText(b.content);
        const agentId = /agentId: (\w+)/.exec(out)?.[1];
        if (agentId && b.tool_use_id) agentToTool.set(agentId, b.tool_use_id);
        push('tool_result', { id: b.tool_use_id, output: out.slice(0, 4000), isError: !!b.is_error }, ts);
      }
    }
  }
  void isRun;
}

const NOISE = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'venv', '.venv', '.git', '.next', '.vite', 'coverage']);
const hasAgents = async (dir: string) =>
  (await fs.readdir(path.join(dir, '.claude', 'agents')).catch(() => [] as string[])).some((f) => f.endsWith('.md'));

/**
 * Folders that hold agents (.claude/agents/*.md): the chosen folder itself and its subfolders (breadth-first,
 * a few levels, skipping dependency and build folders) — e.g. Genesis/ → Genesis/my-app. The root having agents
 * of its own (e.g. one made in Gargantua) must not hide the ones in its subfolders.
 */
export async function findAgentHomes(root: string) {
  const subs = await findDirs(root, (d) => (d === root ? Promise.resolve(false) : hasAgents(d)));
  return (await hasAgents(root)) ? [root, ...subs] : subs;
}
export const isRepoDir = (dir: string) => fs.stat(path.join(dir, '.git')).then(() => true, () => false);

/** Folders that pass `test`: the root itself, else its subfolders breadth-first (not inside a match). */
export async function findDirs(root: string, test: (dir: string) => Promise<boolean>, maxDepth = 4, maxDirs = 3000): Promise<string[]> {
  if (await test(root)) return [root];
  const found: string[] = [];
  const queue: [string, number][] = [[root, 0]];
  let seen = 0;
  while (queue.length && seen++ < maxDirs) {
    const [dir, depth] = queue.shift()!;
    if (dir !== root && (await test(dir))) {
      found.push(dir);
      continue; // a project's own subfolders belong to it
    }
    if (depth >= maxDepth) continue;
    const kids = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const k of kids) if (k.isDirectory() && !k.name.startsWith('.') && !NOISE.has(k.name.toLowerCase())) queue.push([path.join(dir, k.name), depth + 1]);
  }
  return found;
}
