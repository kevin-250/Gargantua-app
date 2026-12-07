import { app, BrowserWindow, Notification } from 'electron';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, AgentEventType, ImageInput, Payloads, ProviderId } from '../../shared/events';
import { IPC, type DeleteResult, type MergeResult } from '../../shared/ipc';
import type { AgentRecord, PermissionMode, ProjectRecord, ProviderStatus, StoreData } from '../../shared/model';
import { createAgentFile, pastSessions, transcriptEvents } from '../claudeFiles';
import { agentBody } from '../../shared/agentFile';
import { NEW_SESSION_WORK, workPatch } from '../../shared/workTime';
import { ATTENTION_DEDUPE_MS, BELL_CAP, attentionOf, type AttentionKind, type BellEntry } from '../../shared/attention';
import * as g from '../git';
import { runSetup, runTeardown, type SetupEnv } from '../setup';
import { addUsage, saveStore, store } from '../store';
import { openTerminal } from '../platform';
import { claudeAdapter, claudeLimits, claudeModels, killTree } from './claude';
import { codexAdapter } from './codex';
import { geminiAdapter } from './gemini';
import { errText, log } from '../log';

/** Agent events in the log: types, statuses, tool names and errors, never message or file contents. */
function logEvent(name: string, e: AgentEvent) {
  const p = e.payload as Record<string, unknown>;
  if (e.type === 'status') log('info', 'agent', `status ${String(p.status)}`, { agent: name, session: p.sessionId });
  else if (e.type === 'error') log('error', 'agent', 'error', { agent: name, error: p.message });
  else if (e.type === 'permission_request') log('info', 'agent', 'permission asked', { agent: name, tool: p.toolName });
  else if (e.type === 'tool_call' && !p.partial) log('info', 'agent', 'tool', { agent: name, tool: p.name });
  else if (e.type === 'tool_result' && p.isError) log('warn', 'agent', 'tool failed', { agent: name, output: p.output });
  else if (e.type === 'usage') log('info', 'agent', 'turn done', { agent: name, tokens: p.tokens, costUsd: p.costUsd, ms: p.durationMs });
  else if (e.type === 'ended') log('info', 'agent', 'process ended', { agent: name });
}
import { rescanSoon } from '../indexer';
import { listSkills, RECOMMENDED } from '../skills';
import { detect as detectProvider, PROVIDERS } from '../providers';
import type { AgentAdapter, AgentHandle, TeamBridge } from './types';

const ICON = path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '../..'), 'assets', 'icon.png');

const ADAPTERS: Record<string, AgentAdapter> = { claude: claudeAdapter, codex: codexAdapter, gemini: geminiAdapter };

/** warm: started hidden while the user types; invisible to the UI until its first message. */
type Running = { handle: AgentHandle; ready: Promise<void>; projectId: string; warm?: boolean };
const running = new Map<string, Running>();
let win: () => BrowserWindow | undefined = () => undefined;
let activeAgentInUi: string | null = null;

export const setWindowGetter = (fn: () => BrowserWindow | undefined) => (win = fn);
export const setActiveAgent = (id: string | null) => (activeAgentInUi = id);

const send = (channel: string, arg: unknown) => win()?.webContents.send(channel, arg);
const pushEvent = <T extends AgentEventType>(agentId: string, type: T, payload: Payloads[T]) =>
  send(IPC.event, { agentId, seq: 0, ts: Date.now(), type, payload } satisfies AgentEvent);

export function findAgent(projectId: string, agentId: string) {
  const project = store().projects.find((p) => p.id === projectId);
  const agent = project?.agents.find((a) => a.id === agentId);
  if (!project || !agent) throw new Error('Agent not found');
  return { project, agent };
}

export function findAgentAnywhere(agentId: string) {
  for (const project of store().projects) {
    const agent = project.agents.find((a) => a.id === agentId);
    if (agent) return { project, agent };
  }
  throw new Error('Agent not found');
}

/** Writes to the current stored record (renderer saves replace the objects), and mirrors onto the caller's copy. */
async function patchAgent(agent: AgentRecord, patch: Partial<AgentRecord>) {
  Object.assign(agent, patch);
  const live = store().projects.flatMap((p) => p.agents).find((x) => x.id === agent.id);
  if (live && live !== agent) Object.assign(live, patch);
  await saveStore();
  send(IPC.agentPatch, { agentId: agent.id, patch });
}

// ---------- providers ----------

function setLimits(provider: ProviderId, l: Payloads['limits']) {
  store().limits[provider] = l;
  send(IPC.limits, store().limits);
  void saveStore();
}

/** Asks Claude for the plan usage now (app start, refresh button); agents' turns keep it current after that. */
let limitsInFlight: Promise<StoreData['limits']> | undefined;
export function refreshLimits() {
  // One read at a time: the 30 s timer and the ↻ button share a read that is still running (each takes ~6 s).
  return (limitsInFlight ??= (async () => {
    const l = await claudeLimits().catch((e) => (log('warn', 'agent', 'usage limits failed', { error: errText(e) }), null));
    if (l) setLimits('claude', l);
    return store().limits;
  })().finally(() => (limitsInFlight = undefined)));
}

export async function detectProviders(): Promise<ProviderStatus[]> {
  await claudeAdapter.detect(); // also remembers claude.exe's path for the SDK
  const [list, models] = await Promise.all([
    Promise.all(PROVIDERS.map(async (info) => ({ ...(await detectProvider(info)), supported: !!ADAPTERS[info.id], installCommand: info.installCommand, repo: info.repo }))),
    claudeModels().catch((e) => (log('warn', 'provider', 'claude models failed', { error: errText(e) }), null)),
  ]);
  return list.map((p) =>
    p.id === 'claude' && models ? { ...p, models: models.map((m) => m.value), modelNames: Object.fromEntries(models.map((m) => [m.value, m.displayName])) } : p,
  );
}

// ---------- native worktree probe ----------

/** One-time smoke test: does `--worktree` work headless through the SDK on this machine? Cached per CLI version. */
let probing: Promise<boolean> | undefined;
const nativeWorktreeVerified = () => (probing ??= probeNative().finally(() => (probing = undefined)));

async function probeNative(): Promise<boolean> {
  const det = await claudeAdapter.detect();
  if (!det.installed || !claudeAdapter.worktree.native) return false;
  const key = `claude@${det.version}`;
  const cached = store().worktreeProbe[key];
  if (cached) return (claudeAdapter.worktree.verifiedHeadless = cached.verifiedHeadless);

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gargantua-probe-'));
  let verified = false;
  try {
    await g.git(tmp, ['init']);
    await g.git(tmp, ['-c', 'user.name=Gargantua', '-c', 'user.email=probe@gargantua.local', 'commit', '--allow-empty', '-m', 'probe']);
    const before = (await g.listWorktrees(tmp)).length;
    const h = claudeAdapter.start({ agentId: 'probe', cwd: tmp, worktreeName: 'gargantua-probe', model: 'haiku' });
    const done = new Promise<void>((resolve) => {
      h.onEvent((e) => (e.type === 'status' && (e.payload as Payloads['status']).sessionId) || e.type === 'ended' ? resolve() : undefined);
      setTimeout(resolve, 60_000);
    });
    h.send('Reply with the single word OK.');
    await done;
    verified = (await g.listWorktrees(tmp)).length > before;
    await h.stop();
  } catch {
    verified = false;
  } finally {
    for (const w of (await g.listWorktrees(tmp).catch(() => [])).slice(1)) await g.removeWorktree(tmp, w.path, true).catch(() => undefined);
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
  log('info', 'worktree', 'native --worktree smoke test', { cli: key, verified });
  store().worktreeProbe[key] = { native: true, verifiedHeadless: verified };
  await saveStore();
  return (claudeAdapter.worktree.verifiedHeadless = verified);
}

// ---------- lifecycle ----------

const nextSlot = (project: ProjectRecord) => {
  const used = new Set(project.agents.map((a) => a.slot).filter((s) => s !== undefined));
  let s = 0;
  while (used.has(s)) s++;
  return s;
};

type Where = { home: string; repo: string; sub: string };

/**
 * Where an agent lives. Its home is the folder with its .claude/agents (a subfolder when a parent folder
 * was imported); git steps use the repository that contains that home.
 */
export async function agentRepo(project: ProjectRecord, agent: AgentRecord): Promise<Where> {
  const home = agent.home ?? project.path;
  const top = await g.git(home, ['rev-parse', '--show-toplevel']).then((s) => path.normalize(s.trim()), () => home);
  return { home, repo: top, sub: path.relative(top, home) };
}
/** The agent's folder inside its copy (same subfolder as in the main checkout). */
const inCopy = (wtPath: string, sub: string) => (sub ? path.join(wtPath, sub) : wtPath);

const setupEnv = (agent: AgentRecord, w: Where): SetupEnv => ({
  root: w.home,
  workspace: agent.worktree ? inCopy(agent.worktree.path, w.sub) : w.home,
  agentName: agent.name,
  slot: agent.slot ?? 0,
});

async function setup(project: ProjectRecord, agent: AgentRecord) {
  pushEvent(agent.id, 'setup', { state: 'running', line: 'Setting up…' });
  log('info', 'setup', 'start', { agent: agent.name, worktree: agent.worktree?.path });
  try {
    await runSetup(setupEnv(agent, await agentRepo(project, agent)), (line) => pushEvent(agent.id, 'setup', { state: 'running', line }));
    pushEvent(agent.id, 'setup', { state: 'done' });
    log('info', 'setup', 'done', { agent: agent.name });
  } catch (e) {
    log('error', 'setup', 'failed', { agent: agent.name, error: errText(e) });
    pushEvent(agent.id, 'setup', { state: 'failed', line: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

const starting = new Map<string, Promise<void>>();

/**
 * Starts an agent once. Creating an agent and sending its first message both start it; without this the two
 * raced past the `running` check (set only after the copy is made) and launched two Claude processes.
 */
export function startAgent(projectId: string, agentId: string, warm = false): Promise<void> {
  // A real start (create, restart, send) takes over a hidden warm one and makes it visible.
  const reveal = () => {
    const r = running.get(agentId);
    if (!warm && r?.warm) (r.warm = false), pushEvent(agentId, 'status', { status: 'starting' });
  };
  if (running.has(agentId)) return Promise.resolve(reveal());
  let p = starting.get(agentId);
  if (!p) {
    p = startAgentNow(projectId, agentId, warm).finally(() => starting.delete(agentId));
    starting.set(agentId, p);
  }
  return p.then(reveal);
}

/**
 * Starts Claude hidden while the user types, so the first message skips its startup (~10–30 s: plugins, hooks, MCP).
 * No tokens: Claude makes no API call before a message.
 */
export function warmAgent(agentId: string) {
  const { project, agent } = findAgentAnywhere(agentId);
  if (running.has(agentId) || starting.has(agentId) || agent.provider !== 'claude') return;
  // Starting these would create a copy or write an agent file into the repo: leave that to the real start.
  if ((agent.wantsWorktree && !agent.worktree) || agent.worktree?.missing) return;
  if (agent.kind !== 'supervisor' && !agent.claudeAgent && !agent.managedFile) return;
  startAgent(project.id, agentId, true).catch((e) => log('warn', 'agent', 'warm start failed', { agent: agent.name, error: errText(e) }));
}

/** Ends a hidden warm agent without a trace in the UI. False when the agent isn't warm. */
export async function discardWarm(agentId: string) {
  const r = running.get(agentId);
  if (!r?.warm) return false;
  running.delete(agentId);
  await r.handle.stop();
  log('info', 'agent', 'warm agent discarded', { id: agentId });
  return true;
}

const detected = new Set<string>();

async function startAgentNow(projectId: string, agentId: string, warm: boolean) {
  if (running.has(agentId)) return;
  const { project, agent } = findAgent(projectId, agentId);
  const adapter = ADAPTERS[agent.provider];
  if (!adapter) throw new Error(`${agent.provider} is not supported yet`);
  // A turn the app quit in the middle of has no end time: drop it rather than count the downtime.
  if (agent.turnStartedAt) await patchAgent(agent, { turnStartedAt: undefined });
  // Detect once per run: it launches the CLI up to 3 times, seconds on every agent start.
  if (!detected.has(agent.provider) && (await adapter.detect()).installed) detected.add(agent.provider);
  if (!warm) pushEvent(agentId, 'status', { status: 'starting' });

  if (agent.worktree?.missing) throw new Error('This agent’s copy (worktree) is missing. Delete the agent or import the copy again.');
  const { home, repo, sub } = await agentRepo(project, agent);
  log('info', 'agent', 'start', { agent: agent.name, id: agentId, kind: agent.kind, provider: agent.provider, model: agent.model, claudeAgent: agent.claudeAgent, home, repo, sub, worktree: agent.worktree?.path, wantsWorktree: agent.wantsWorktree, resume: !!agent.claudeSessionId, warm });

  // Agents made in the app get an agent file so they also work as `claude --agent <slug>` (not the supervisor, not imported ones).
  // Agents that already ran (made before managed files) only get one if the plain slug is free, so no duplicate appears.
  if (agent.provider === 'claude' && agent.kind !== 'supervisor' && !agent.claudeAgent && !agent.managedFile) {
    const slug = await createAgentFile(home, g.slugify(agent.name), agent, !agent.claudeSessionId).catch((e) => {
      log('warn', 'agent', 'agent file not written', { agent: agent.name, error: errText(e) });
      return null;
    });
    if (slug) await patchAgent(agent, { managedFile: slug });
    log('info', 'agent', 'agent file', { agent: agent.name, file: slug ? `.claude/agents/${slug}.md` : 'none (name taken by an existing file)' });
  }

  let nativeName: string | undefined;
  let needsSetup = false;
  if (agent.wantsWorktree && !agent.worktree) {
    const state = await g.repoState(home);
    if (!state.isRepo || !state.hasCommits) throw new Error(`${home} needs a git repository with at least one commit before agents can get their own copy.`);
    await g.ensureLongPaths(repo);
    await g.excludeLocally(repo, ['.claude/worktrees/', '.gemini/worktrees/']);
    if (agent.slot === undefined) await patchAgent(agent, { slot: nextSlot(project) });
    // The provider's own --worktree only when the agent lives at the repository root.
    if (!sub && agent.provider === 'claude' && (await nativeWorktreeVerified())) {
      nativeName = `${g.slugify(agent.name)}-${agent.id.slice(-4)}`;
    } else {
      const wt = await g.addAppWorktree(repo, agent.name);
      await patchAgent(agent, { worktree: { ...wt, createdBy: 'app' }, cwd: inCopy(wt.path, sub) });
    }
    needsSetup = true;
  }

  if (agent.worktree?.createdBy === 'app') await g.lockWorktree(repo, agent.worktree.path);
  if (needsSetup && !nativeName) await setup(project, agent);

  const before = nativeName ? await g.listWorktrees(repo) : [];
  const handle = adapter.start({
    agentId,
    cwd: agent.worktree ? inCopy(agent.worktree.path, sub) : home,
    // An imported agent brings its own prompt from its .md file; only the supervisor gets team instructions added.
    // Agents from the user's own .md files run exactly as `claude --agent <name>`: nothing added.
    // Only a supervisor made in Gargantua (no .md of its own) gets team instructions and tools.
    role: agent.claudeAgent ? undefined : agent.kind === 'supervisor' ? supervisorPrompt(project, agent) : agent.managedFile ? agentBody(agent) : agent.role,
    model: agent.model,
    resumeId: agent.claudeSessionId,
    permissionMode: agent.permissionMode,
    worktreeName: nativeName,
    team: agent.provider === 'claude' && agent.kind === 'supervisor' && !agent.claudeAgent ? teamBridge(project.id, agentId) : undefined,
    claudeAgent: agent.claudeAgent,
    skills: agent.skills,
    ponytail: agent.ponytail ?? project.ponytail,
  });

  let markReady!: () => void;
  let failReady!: (e: unknown) => void;
  const ready = new Promise<void>((res, rej) => ((markReady = res), (failReady = rej)));
  ready.catch(() => undefined);
  if (!nativeName) markReady();
  const entry: Running = { handle, ready, projectId, warm };
  running.set(agentId, entry);

  if (nativeName) {
    // The provider makes the copy when it starts: read its real path and branch from git, never guess.
    void (async () => {
      for (let i = 0; i < 60 && running.has(agentId); i++) {
        // Match this agent's own copy by the name we passed; several agents may start at once.
        const added = (await g.listWorktrees(repo).catch(() => [])).find(
          (w) => !before.some((b) => g.samePath(b.path, w.path)) && (path.basename(w.path) === nativeName || w.branch === `worktree-${nativeName}`),
        );
        if (added?.branch) {
          const base = (await g.git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
          const baseCommit = (await g.git(repo, ['rev-parse', base])).trim();
          await patchAgent(agent, { worktree: { path: added.path, branch: added.branch, base, baseCommit, createdBy: 'provider' }, cwd: added.path });
          return setup(project, agent).then(markReady, failReady);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      failReady(new Error('The provider did not create a worktree.'));
    })();
  }

  handle.onEvent(async (e) => {
    // A warm agent is invisible (even a startup error waits for the real start); only its exit is handled.
    if (entry.warm) {
      if (e.type !== 'ended') return;
      if (running.get(agentId) === entry) running.delete(agentId);
      const wt = findAgentAnywhere(agentId).agent.worktree;
      if (wt?.createdBy === 'app') await g.unlockWorktree(repo, wt.path);
      return;
    }
    send(IPC.event, e);
    track(e);
    logEvent(agent.name, e);
    if (e.type === 'status') {
      const p = e.payload as Payloads['status'];
      // A first session id (was undefined) is the same session the timer already started on.
      if (p.sessionId && p.sessionId !== agent.claudeSessionId)
        await patchAgent(agent, agent.claudeSessionId ? { claudeSessionId: p.sessionId, ...NEW_SESSION_WORK } : { claudeSessionId: p.sessionId });
    }
    const work = workPatch(findAgentAnywhere(agentId).agent, e, Date.now());
    if (work) await patchAgent(findAgentAnywhere(agentId).agent, work);
    if (!e.sub) {
      const att = attentionOf(e, lastReply.get(agentId));
      if (att) raiseAttention(findAgentAnywhere(agentId).agent, att.kind, att.text);
    }
    if (e.type === 'usage') {
      const u = e.payload as Payloads['usage'];
      const live = findAgentAnywhere(agentId).agent;
      await patchAgent(live, { tokens: (live.tokens ?? 0) + u.tokens, costUsd: (live.costUsd ?? 0) + u.costUsd });
      send(IPC.usage, addUsage({ ts: Date.now(), projectId: project.id, agentId, agentName: live.name, model: live.model, ...u }));
      rescanSoon(); // agents may have created, moved or deleted files
    } else if (e.type === 'limits') {
      setLimits(findAgentAnywhere(agentId).agent.provider, e.payload as Payloads['limits']);
    } else if (e.type === 'ended') {
      running.delete(agentId);
      const wt = findAgentAnywhere(agentId).agent.worktree;
      if (wt?.createdBy === 'app') await g.unlockWorktree(repo, wt.path);
    }
  });
}

// ---------- supervisor ----------

function supervisorPrompt(project: ProjectRecord, sup: AgentRecord) {
  const team = project.agents.filter((a) => a.id !== sup.id && a.kind !== 'supervisor');
  return [
    `You are the supervisor of a team of coding agents working on ${project.name}.`,
    team.length
      ? `Your team: ${team.map((a) => `${a.name}${a.role ? ` (${a.role})` : ''}`).join('; ')}.`
      : 'There are no other agents yet; do the work yourself or suggest creating agents.',
    "Break the user's request into clear tasks, delegate each with the message_agent tool, check the replies, and report back briefly.",
    'Use list_agents to see who is free. Do not edit files yourself unless the user asks you to.',
    sup.role,
  ]
    .filter(Boolean)
    .join('\n');
}

const lastStatus = new Map<string, string>();
const lastReply = new Map<string, string>();
const turnWaiters = new Map<string, ((status: string) => void)[]>();

function track(e: AgentEvent) {
  if (e.type === 'message') {
    const p = e.payload as Payloads['message'];
    if (p.role === 'assistant') lastReply.set(e.agentId, p.text);
  } else if (e.type === 'status') {
    const st = (e.payload as Payloads['status']).status;
    lastStatus.set(e.agentId, st);
    if (st === 'done' || st === 'error' || st === 'stopped') {
      turnWaiters.get(e.agentId)?.splice(0).forEach((w) => w(st));
    }
  }
}

/** Lets a supervisor list and message the workers of its own workspace. */
function teamBridge(projectId: string, supervisorId: string): TeamBridge {
  const workers = () => (store().projects.find((p) => p.id === projectId)?.agents ?? []).filter((a) => a.id !== supervisorId && a.kind !== 'supervisor');
  return {
    async list() {
      return workers().map((a) => ({ name: a.name, role: a.role, model: a.model, status: lastStatus.get(a.id) ?? 'stopped', lastReply: lastReply.get(a.id)?.slice(0, 500) }));
    },
    async message(name, text) {
      const a = workers().find((w) => w.name.toLowerCase() === name.trim().toLowerCase());
      if (!a) return `No agent named "${name}". Call list_agents to see the names.`;
      const before = lastReply.get(a.id);
      const done = new Promise<string>((resolve) => {
        turnWaiters.set(a.id, [...(turnWaiters.get(a.id) ?? []), resolve]);
        setTimeout(() => resolve('timeout'), 20 * 60_000);
      });
      await sendToAgent(a.id, text);
      const st = await done;
      const reply = lastReply.get(a.id);
      if (st === 'timeout') return `${a.name} has not finished after 20 minutes. Check on it later with list_agents.`;
      return `${a.name} (${st}): ${reply && reply !== before ? reply : '(no text reply)'}`;
    },
  };
}

const lastAttention = new Map<string, number>();
const TITLE: Record<AttentionKind, string> = { 'needs-input': 'needs you', error: 'hit an error', finished: 'finished' };

/** Glow, toast and bell entry (renderer), plus an OS notification when the window isn't focused. Skipped while the user is looking at that agent. */
function raiseAttention(agent: AgentRecord, kind: AttentionKind, text: string) {
  const w = win();
  if (w?.isFocused() && activeAgentInUi === agent.id) return;
  const now = Date.now();
  if (now - (lastAttention.get(agent.id + kind) ?? 0) < ATTENTION_DEDUPE_MS) return;
  lastAttention.set(agent.id + kind, now);
  const entry: BellEntry = { id: `b-${now}-${agent.id}`, agentId: agent.id, agentName: agent.name, kind, text, ts: now };
  store().bell = [entry, ...(store().bell ?? [])].slice(0, BELL_CAP);
  void saveStore();
  send(IPC.attention, entry);
  if (!w?.isFocused()) notifyOS(agent, kind, text);
}

export function setBell(entries: BellEntry[]) {
  store().bell = entries.slice(0, BELL_CAP);
  return saveStore();
}

function notifyOS(agent: AgentRecord, kind: AttentionKind, text: string) {
  if (!store().settings.notifications || !Notification.isSupported()) return;
  const n = new Notification({ title: `${agent.name} ${TITLE[kind]}`, body: text, icon: ICON });
  n.on('click', () => {
    const bw = win();
    if (bw) {
      if (bw.isMinimized()) bw.restore();
      bw.focus();
    }
    send(IPC.focusAgent, agent.id);
  });
  n.show();
}

export async function sendToAgent(agentId: string, text: string, images: ImageInput[] = []) {
  const { project } = findAgentAnywhere(agentId);
  // Show the message right away, not after the agent has finished starting.
  const busy = running.has(agentId) && ['working', 'waiting'].includes(lastStatus.get(agentId) ?? '');
  pushEvent(agentId, 'message', { id: `u-${Date.now()}`, role: 'user', text, ...(busy ? { queued: true } : {}), ...(images.length ? { images: images.length } : {}) });
  await startAgent(project.id, agentId); // also reveals a warm agent
  const r = running.get(agentId)!;
  await r.ready;
  r.handle.send(text, images);
}

/** Files of the agent's folder for @ mentions (git-tracked and untracked, not ignored); [] outside a repo. */
export async function listFiles(agentId: string) {
  const { project, agent } = findAgentAnywhere(agentId);
  const out = await g.git(agent.cwd ?? agent.home ?? project.path, ['ls-files', '--cached', '--others', '--exclude-standard']).catch(() => '');
  return out.split(/\r?\n/).filter(Boolean).slice(0, 20_000);
}

/** Stop the current turn without ending the session. */
export async function interruptAgent(agentId: string) {
  log('info', 'agent', 'interrupt', { id: agentId });
  await running.get(agentId)?.handle.interrupt();
}

export function respondPermission(agentId: string, requestId: string, allow: boolean, always?: boolean, answers?: Record<string, string>) {
  running.get(agentId)?.handle.respondPermission(requestId, allow, always, answers);
}

export async function stopAgent(agentId: string, autoClean = true) {
  if (await discardWarm(agentId)) return;
  log('info', 'agent', 'stop', { id: agentId, autoClean });
  const r = running.get(agentId);
  if (r) {
    await r.handle.stop();
    running.delete(agentId);
  }
  const { project, agent } = findAgentAnywhere(agentId);
  const { home, repo } = await agentRepo(project, agent);
  if (agent.worktree?.createdBy === 'app') await g.unlockWorktree(repo, agent.worktree.path);
  // Auto-clean: a copy with no changes and no new commits is removed (Claude Code does the same).
  if (autoClean && agent.worktree && !agent.worktree.missing && !(await g.hasWork(agent.worktree.path, agent.worktree.baseCommit).catch(() => true))) {
    await g.removeWorktree(repo, agent.worktree.path, false).catch(() => undefined);
    await g.git(repo, ['branch', '-d', agent.worktree.branch]).catch(() => undefined); // -d refuses unmerged work
    await patchAgent(agent, { worktree: undefined, cwd: home, claudeSessionId: undefined });
  }
  pushEvent(agentId, 'status', { status: 'stopped' });
}

/** PID → agent id of Gargantua's running agents. */
export const agentPids = () =>
  new Map([...running].flatMap(([id, r]) => (r.handle.pid() ? [[r.handle.pid()!, id] as [number, string]] : [])));

/** Stops every running agent (and the subagents running inside them). Returns how many were running. */
export async function stopAll() {
  const ids = [...running.keys()];
  const visible = ids.filter((id) => !running.get(id)?.warm).length; // warm ones were never shown as running
  await Promise.all(ids.map((id) => stopAgent(id, false).catch(() => undefined)));
  return visible;
}

export async function retrySetup(projectId: string, agentId: string) {
  const { project, agent } = findAgent(projectId, agentId);
  await setup(project, agent);
}

/** Sessions this agent ran: same folder and same --agent, from the terminal or from Gargantua. */
export async function agentSessions(agentId: string) {
  const { project, agent } = findAgentAnywhere(agentId);
  const sessions = ADAPTERS[agent.provider]?.sessions;
  // Claude files sessions under the folder it runs in: for an agent with its own copy, that is the copy, not home.
  if (sessions) return sessions(agent.cwd ?? agent.home ?? project.path, 20);
  if (agent.provider !== 'claude') return [];
  return pastSessions(agent.cwd ?? agent.home ?? project.path, 20, agent.claudeAgent);
}

export async function agentSkills(agentId: string) {
  const { project, agent } = findAgentAnywhere(agentId);
  return listSkills(agent.cwd ?? agent.home ?? project.path);
}

/** Continue an existing Claude session (e.g. the one from the terminal), or start fresh with null. */
export async function useSession(agentId: string, sessionId: string | null) {
  const { agent } = findAgentAnywhere(agentId);
  if (running.has(agentId)) await stopAgent(agentId, false);
  log('info', 'agent', 'use session', { agent: agent.name, session: sessionId ?? 'new' });
  await patchAgent(agent, { claudeSessionId: sessionId ?? undefined, ...NEW_SESSION_WORK });
}

export async function transcript(agentId: string) {
  const { agent } = findAgentAnywhere(agentId);
  return agent.claudeSessionId && agent.provider === 'claude' ? transcriptEvents(agentId, agent.claudeSessionId) : [];
}

export async function agentChanges(agentId: string) {
  const { agent } = findAgentAnywhere(agentId);
  if (!agent.worktree) throw new Error('This agent works in the main folder, not a separate copy.');
  return g.changes(agent.worktree.path, agent.worktree.baseCommit);
}

export async function mergeAgent(projectId: string, agentId: string): Promise<MergeResult> {
  const { project, agent } = findAgent(projectId, agentId);
  if (!agent.worktree) return { ok: false, reason: 'error', message: 'No separate copy to merge.' };
  if (await g.isDirty(agent.worktree.path))
    return { ok: false, reason: 'dirty', message: `${agent.name} has uncommitted changes. Ask it to commit first.` };
  const r = await g.mergeBranch((await agentRepo(project, agent)).repo, agent.worktree.branch);
  log(r === 'ok' ? 'info' : 'warn', 'git', 'merge agent branch', { agent: agent.name, branch: agent.worktree.branch, result: r });
  if (r === 'ok') return { ok: true };
  if (r === 'dirty') return { ok: false, reason: 'dirty', message: 'The main folder has uncommitted changes. Commit or stash them first.' };
  return { ok: false, reason: 'conflict', message: `Merging ${agent.worktree.branch} into ${agent.worktree.base} has conflicts. Nothing was changed.` };
}

export async function deleteCopy(projectId: string, agentId: string, opts: { force?: boolean; deleteBranch?: boolean }): Promise<DeleteResult> {
  const { project, agent } = findAgent(projectId, agentId);
  const wt = agent.worktree;
  if (!wt) return { ok: true };
  const where = await agentRepo(project, agent);
  const { home, repo } = where;
  const r = running.get(agentId);
  if (r) {
    await r.handle.stop();
    running.delete(agentId);
  }
  if (!wt.missing) {
    if (!opts.force && (await g.isDirty(wt.path).catch(() => false)))
      return { ok: false, reason: 'uncommitted', message: `${agent.name}'s copy has uncommitted changes that will be lost.` };
    await runTeardown(setupEnv(agent, where), () => undefined);
    await g.unlockWorktree(repo, wt.path);
    try {
      await g.removeWorktree(repo, wt.path, !!opts.force);
    } catch (e) {
      return { ok: false, reason: (e as { busy?: boolean }).busy ? 'busy' : 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }
  await g.git(repo, ['worktree', 'prune']).catch(() => undefined);
  if (opts.deleteBranch) {
    if (!(await g.isMerged(repo, wt.branch)) && !opts.force)
      return { ok: false, reason: 'unmerged', message: `Branch ${wt.branch} is not merged. Delete it anyway?` };
    await g.git(repo, ['branch', opts.force ? '-D' : '-d', wt.branch]).catch(() => undefined);
  }
  await patchAgent(agent, { worktree: undefined, wantsWorktree: false, cwd: home });
  return { ok: true };
}

/** On app start: mark agents whose copy disappeared. */
export async function reconcileWorktrees() {
  for (const project of store().projects) {
    const withWt = project.agents.filter((a) => a.worktree);
    if (!withWt.length) continue;
    for (const a of withWt) {
      const list = await g.listWorktrees((await agentRepo(project, a)).repo).catch(() => null);
      if (!list) continue;
      const missing = !list.some((w) => g.samePath(w.path, a.worktree!.path));
      if (missing !== !!a.worktree!.missing) a.worktree!.missing = missing;
    }
  }
  await saveStore();
}

export function importWorktree(projectId: string, wtPath: string, branch: string): Promise<AgentRecord> {
  const project = store().projects.find((p) => p.id === projectId);
  if (!project) throw new Error('Project not found');
  return (async () => {
    const base = (await g.git(project.path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const baseCommit = (await g.git(project.path, ['merge-base', base, branch])).trim();
    const agent: AgentRecord = {
      id: `a${Date.now().toString(36)}`,
      name: branch.replace(/^(gargantua\/|worktree-)/, ''),
      role: '',
      provider: 'claude',
      model: 'default',
      permissionMode: store().settings.permissionMode,
      cwd: wtPath,
      worktree: { path: wtPath, branch, base, baseCommit, createdBy: 'provider' },
    };
    project.agents.push(agent);
    project.tabs.push(agent.id);
    await saveStore();
    return agent;
  })();
}

/** Installs a recommended plugin with Claude Code's own commands. Only on the user's click after a confirm. */
export async function installClaudePlugin(id: string) {
  const r = RECOMMENDED.find((x) => x.id === id);
  if (!r?.plugin || !r.marketplace) throw new Error('This one is a separate program: open its page to install it.');
  const det = await claudeAdapter.detect();
  if (!det.path) throw new Error('Claude Code is not installed.');
  const claude = (args: string[]) =>
    new Promise<string>((resolve, reject) =>
      execFile(det.path!, args, { windowsHide: true, timeout: 180_000 }, (err, out, errOut) => (err ? reject(new Error((errOut || out || err.message).trim())) : resolve(out.trim()))),
    );
  log('info', 'plugin', 'install', { id, plugin: r.plugin });
  await claude(['plugin', 'marketplace', 'add', r.marketplace]).catch((e) => {
    if (!/already/i.test(e.message)) throw e; // added before: fine
  });
  await claude(['plugin', 'install', r.plugin, '--scope', 'user']);
  return `${r.name} is installed. New agents pick it up when they start.`;
}

export async function claudeLogout() {
  const det = await claudeAdapter.detect();
  if (!det.path) return { ok: false, message: 'Claude Code is not installed.' };
  await stopAll();
  return new Promise<{ ok: boolean; message: string }>((resolve) =>
    execFile(det.path!, ['auth', 'logout'], { windowsHide: true, timeout: 30_000 }, (err, out, errOut) =>
      resolve(err ? { ok: false, message: (errOut || err.message).trim() } : { ok: true, message: out.trim() || 'Signed out of Claude Code.' }),
    ),
  );
}

export { killTree };

/**
 * Continues the agent's session in the user's own terminal: stops our SDK process first so two processes never
 * write one session. Sending a message from the app later resumes the same session here again.
 */
export async function openInTerminal(agentId: string): Promise<{ ok: boolean; command: string }> {
  const { project, agent } = findAgentAnywhere(agentId);
  if (agent.provider !== 'claude') throw new Error('Only Claude agents can continue in a terminal for now.');
  const name = agent.claudeAgent ?? agent.managedFile;
  const safe = (s: string) => /^[\w.-]+$/.test(s);
  if ((agent.claudeSessionId && !safe(agent.claudeSessionId)) || (name && !safe(name))) throw new Error('Unexpected session or agent name.');
  const command = ['claude', ...(agent.claudeSessionId ? ['--resume', agent.claudeSessionId] : []), ...(name ? ['--agent', name] : [])].join(' ');
  if (running.has(agentId)) await stopAgent(agentId, false);
  const cwd = agent.cwd ?? agent.home ?? project.path;
  log('info', 'agent', 'open in terminal', { agent: agent.name, cwd, command });
  return { ok: await openTerminal(cwd, command), command };
}

const MODES: PermissionMode[] = ['auto', 'default', 'acceptEdits', 'plan'];

/** Saves the agent's permission mode and applies it to its running session right away (no restart). */
export async function setPermissionMode(agentId: string, mode: PermissionMode) {
  if (!MODES.includes(mode)) throw new Error('Unknown permission mode');
  const { agent } = findAgentAnywhere(agentId);
  await patchAgent(agent, { permissionMode: mode });
  await running.get(agentId)?.handle.setPermissionMode?.(mode);
  log('info', 'agent', 'permission mode', { agent: agent.name, mode, live: running.has(agentId) });
}

/** Applies a saved model change to the agent's running session right away (no restart). */
export async function setModel(agentId: string, model: string) {
  const r = running.get(agentId);
  if (!r || r.warm || !r.handle.setModel) return; // a warm agent is discarded on save; a stopped one starts with the new model
  await r.handle.setModel(model);
  log('info', 'agent', 'model', { id: agentId, model });
}

/** Running agents in the middle of a turn (working, or waiting on the user). */
export const busyAgents = () => [...running.keys()].filter((id) => ['starting', 'working', 'waiting'].includes(lastStatus.get(id) ?? '')).length;
