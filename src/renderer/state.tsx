import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { ImageInput, ProviderId } from '../shared/events';
import type { AgentRecord, PonytailLevel, GroupColor, OnboardingExtra, ProjectRecord, ProviderStatus, Settings, StoreData, UsageDay, ViewMode } from '../shared/model';
import { finishTasks } from '../shared/model';
import { applyEvent, emptyRuntime, withAvatars, type Agent, type AgentRuntime, type Project } from './model';
import { API_VERSION, type ThemeMode } from '../shared/ipc';
import { playAttentionSound } from './lib/sounds';
import { BELL_CAP, outranks, type AttentionKind, type BellEntry } from '../shared/attention';
import { AVATARS } from './components/dot-avatar';

export type SettingsTab = 'general' | 'defaults' | 'usage' | 'providers' | 'skills' | 'shortcuts' | 'report' | 'about';

let idSeq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(++idSeq).toString(36)}`;
const api = () => window.gargantua;
/** Writes to the action log. Safe even when main is older than this window (no log handler yet). */
export const uiLog = (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => {
  try {
    api().log?.(level, msg, data);
  } catch {
    /* logging must never break the app */
  }
};
/** Every workspace has one supervisor: the chat you talk to, which delegates to the other agents. */
export const supervisorFor = (p: Pick<ProjectRecord, 'path' | 'provider'>, settings?: Settings): AgentRecord => ({
  id: newId('s'),
  kind: 'supervisor',
  name: 'Supervisor',
  role: '',
  // Only Claude has the team tools (list_agents, message_agent); its workers can run on any CLI.
  provider: 'claude',
  model: (settings?.defaultProvider ?? 'claude') === 'claude' ? (settings?.defaultModel ?? 'default') : 'default',
  permissionMode: settings?.permissionMode ?? 'auto',
  cwd: p.path,
});
/**
 * Not every workspace wants a supervisor, so none is added by default. Earlier versions added one to every
 * workspace: drop those that were never used (no imported role, no session, no tokens).
 */
const withoutUnusedAutoSupervisor = (p0: ProjectRecord): ProjectRecord => {
  // An imported .claude/agents/supervisor.md is a normal agent, not a Gargantua supervisor.
  const p = p0.agents.some((a) => a.kind === 'supervisor' && a.claudeAgent)
    ? { ...p0, agents: p0.agents.map((a) => (a.kind === 'supervisor' && a.claudeAgent ? { ...a, kind: 'worker' as const, name: a.name === 'Supervisor' ? a.claudeAgent : a.name } : a)) }
    : p0;
  const unused = p.agents.filter((a) => a.kind === 'supervisor' && !a.claudeAgent && !a.claudeSessionId && !a.tokens).map((a) => a.id);
  if (!unused.length) return p;
  return { ...p, agents: p.agents.filter((a) => !unused.includes(a.id)), tabs: p.tabs.filter((t) => !unused.includes(t)) };
};
export const isSupervisor = (a: { kind?: string }) => a.kind === 'supervisor';

const errMsg = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));

/** Attention kind → status colour token (index.css --status-*), so dot, glow and toast match. */
export const ATTENTION_STATUS: Record<AttentionKind, string> = { 'needs-input': 'waiting', error: 'error', finished: 'done' };

function useAppState() {
  const [records, setRecords] = useState<ProjectRecord[]>([]);
  const [runtime, setRuntime] = useState<Record<string, AgentRuntime>>({});
  const [projectId, setProjectId] = useState<string | null>(null);
  const [activeAgentId, setActiveAgentIdState] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [usage, setUsage] = useState<UsageDay>({ tokens: 0, costUsd: 0 });
  const [limits, setLimits] = useState<StoreData['limits']>({});
  /** Agents that want the user (glow), until that agent is focused. */
  const [attention, setAttention] = useState<Record<string, AttentionKind>>({});
  const [bell, setBellState] = useState<BellEntry[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [settingsData, setSettingsData] = useState<Settings | null>(null);
  const settingsRef = useRef(settingsData);
  settingsRef.current = settingsData;
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [version, setVersion] = useState('');
  const [installs, setInstalls] = useState<Record<string, { state: 'running' | 'done' | 'failed'; log: string[] }>>({});
  /** Usage dashboard scope: a workspace id, "*" for all workspaces, null when closed. */
  const [stats, setStats] = useState<string | null>(null);
  /** Tasks card scope: a workspace id, "*" for all workspaces, null when closed. */
  const [tasks, setTasksOpen] = useState<string | null>(null);
  /** A subagent run shown in place of its agent's chat (like switching to it in the terminal). */
  /**
   * A subagent run on screen. ownerId = the agent whose session ran it; viewerId = the tab showing it
   * (the agent of the same name when there is one, e.g. self-improver, else the owner).
   */
  const [openRun, setOpenRun] = useState<{ viewerId: string; ownerId: string; runId: string } | null>(null);
  /** Agent whose run list is shown instead of its chat. */
  const [runsListFor, setRunsListFor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  // ---- load + subscriptions ----
  useEffect(() => {
    api()
      .load()
      .then((d) => {
        const withSup = withAvatars(d.projects.map(withoutUnusedAutoSupervisor), AVATARS.length);
        setRecords(withSup);
        // Workspaces from before supervisors/avatars existed: save what was added now so main knows it.
        if (withSup.some((p, i) => p !== d.projects[i])) void api().saveProjects(withSup);
        setUsage(d.usageToday);
        setLimits(d.limits ?? {});
        setSettingsData(d.settings);
        setShowOnboarding(d.showOnboarding);
        setVersion(d.version);
        if (d.apiVersion !== API_VERSION) {
          uiLog('warn', 'renderer and main out of sync', { renderer: API_VERSION, main: d.apiVersion ?? 'none' });
          toast.info('Argus was updated', {
            description: 'Restart to finish the update. Until then some actions may fail.',
            duration: Infinity,
            action: {
              label: 'Restart',
              onClick: () => void (api().restart?.() ?? Promise.reject()).catch(() => toast.error('Close Argus and open it again to finish the update.')),
            },
          });
        }
        setProjectId(d.projects[0]?.id ?? null);
        setActiveAgentIdState(d.projects[0]?.tabs[0] ?? null);
        setLoaded(true);
      });
    api().providers().then(setProviders);
    const offs = [
      api().on('event', (e) => {
        // Our own turns also touch the session file: they are not "outside activity".
        if (e.type === 'status' || e.type === 'ended') seen.current[e.agentId] = Date.now() + 2000;
        setRuntime((r) => ({ ...r, [e.agentId]: applyEvent(r[e.agentId] ?? emptyRuntime(), e) }));
        // The end of the agent's own turn (not a subagent's) settles the tasks it was working on.
        const st = e.type === 'status' && !e.sub ? (e.payload as { status: string }).status : '';
        if (st === 'done' || st === 'error' || st === 'stopped') setRecords((ps) => finishTasks(ps, e.agentId, st === 'done'));
      }),
      api().on('agentPatch', ({ agentId, patch }) =>
        setRecords((ps) => ps.map((p) => ({ ...p, agents: p.agents.map((a) => (a.id === agentId ? { ...a, ...patch } : a)) }))),
      ),
      api().on('usage', setUsage),
      api().on('limits', setLimits),
      api().on('attention', (e) => {
        setAttention((m) => (outranks(e.kind, m[e.agentId]) ? { ...m, [e.agentId]: e.kind } : m));
        setBellState((b) => [e, ...b].slice(0, BELL_CAP));
        const st = settingsRef.current;
        if (st?.sound && !document.hasFocus()) playAttentionSound(e.kind, st.soundVolume);
        // One toast per agent and kind: a repeat replaces it instead of stacking.
        // The status icon says what happened; long names and replies are cut so the toast keeps its size (full text: the bell).
        const show = e.kind === 'finished' ? toast.success : e.kind === 'error' ? toast.error : toast.warning;
        show(`${e.agentName} ${e.kind === 'finished' ? 'finished' : e.kind === 'error' ? 'hit an error' : 'needs you'}`, {
          id: e.agentId + e.kind,
          description: e.text,
          // content: full width beside the icon (3rem), else the clamped text shrinks and "Show" squeezes in beside it.
          classNames: { content: 'basis-[calc(100%-3rem)]', title: 'truncate', description: 'line-clamp-2 [overflow-wrap:anywhere]' },
          action: { label: 'Show', onClick: () => openRef.current(e.agentId) },
        });
      }),
      api().on('providerInstall', (p) =>
        setInstalls((m) => ({ ...m, [p.id]: { state: p.state, log: [...(p.state === 'running' && m[p.id]?.state !== 'running' ? [] : (m[p.id]?.log ?? [])), ...(p.line ? [p.line] : [])].slice(-200) } })),
      ),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // ---- persist UI-owned fields (debounced) ----
  const skipSave = useRef(true);
  useEffect(() => {
    if (!loaded) return;
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    const t = setTimeout(() => void api().saveProjects(records), 300);
    return () => clearTimeout(t);
  }, [records, loaded]);
  // Latest records for actions that chain (add workspace, then add agents) before React re-renders.
  const latest = useRef(records);
  latest.current = records;
  const saveNow = (next: ProjectRecord[]) => {
    latest.current = next;
    setRecords(next);
    return api().saveProjects(next);
  };

  const projects: Project[] = useMemo(
    () => records.map((p) => ({ ...p, agents: p.agents.map((a): Agent => ({ ...a, ...(runtime[a.id] ?? emptyRuntime()) })) })),
    [records, runtime],
  );
  const project: Project | null = projects.find((p) => p.id === projectId) ?? projects.at(0) ?? null;

  const updateProject = (id: string, fn: (p: ProjectRecord) => ProjectRecord) => setRecords((ps) => ps.map((p) => (p.id === id ? fn(p) : p)));
  const updateCurrent = (fn: (p: ProjectRecord) => ProjectRecord) => project && updateProject(project.id, fn);
  const updateAgent = (agentId: string, fn: (a: AgentRecord) => AgentRecord) =>
    updateCurrent((p) => ({ ...p, agents: p.agents.map((a) => (a.id === agentId ? fn(a) : a)) }));
  const updateEnv = (envId: string, fn: (e: ProjectRecord['environments'][number]) => ProjectRecord['environments'][number]) =>
    updateCurrent((p) => ({ ...p, environments: p.environments.map((e) => (e.id === envId ? fn(e) : e)) }));
  const setRt = (agentId: string, fn: (r: AgentRuntime) => AgentRuntime) => setRuntime((r) => ({ ...r, [agentId]: fn(r[agentId] ?? emptyRuntime()) }));

  const setActiveAgentId = useCallback((id: string | null) => {
    setActiveAgentIdState(id);
    if (id) setAttention((m) => (m[id] ? (({ [id]: _, ...rest }) => rest)(m) : m));
    setOpenRun((r) => (r && r.viewerId === id ? r : null));
    setRunsListFor((v) => (v === id ? v : null));
    api().setActiveAgent(id);
  }, []);

  // Load every agent's history from Claude's own files when its workspace is open, so subagent runs
  // (e.g. self-improver's work inside supervisor's session) show up under their agent right away.
  useEffect(() => {
    for (const a of project?.agents ?? []) {
      if (a.loaded || !a.claudeSessionId || a.chat.length) continue;
      setRt(a.id, (r) => ({ ...r, loaded: true }));
      api()
        .transcript(a.id)
        .then((events) => setRt(a.id, (r) => events.reduce(applyEvent, { ...r, chat: [], runs: {} })));
    }
  }, [project]);

  // Mirror the terminal: an imported agent (claude --agent <name>) may have been used outside Gargantua (terminal,
  // desktop, IDE). When you come back to it and it is not busy here, show what happened there: a newer session for
  // that agent, or new turns in its current one. Only activity newer than what we last saw counts, so a session
  // you picked by hand is not replaced until something new happens.
  const seen = useRef<Record<string, number>>({});
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const syncOutside = useCallback(async (id: string | null) => {
    const a = id ? latest.current.flatMap((p) => p.agents).find((x) => x.id === id) : undefined;
    const status = id ? runtimeRef.current[id]?.status : undefined;
    if (!a?.claudeAgent || status === 'working' || status === 'starting' || status === 'waiting') return;
    const [newest] = await api().agentSessions(a.id).catch(() => []);
    if (!newest) return;
    const last = seen.current[a.id];
    seen.current[a.id] = Math.max(newest.mtime, last ?? 0);
    if (last === undefined || newest.mtime <= last) return;
    uiLog('info', 'picked up outside activity', { agent: a.name, session: newest.id, entry: newest.entry, switched: newest.id !== a.claudeSessionId });
    if (newest.id !== a.claudeSessionId) await api().useSession(a.id, newest.id);
    setRecords((ps) => ps.map((p) => ({ ...p, agents: p.agents.map((x) => (x.id === a.id ? { ...x, claudeSessionId: newest.id } : x)) })));
    setRt(a.id, () => emptyRuntime()); // reloaded from Claude's files by the effect above
  }, []);
  useEffect(() => void syncOutside(activeAgentId), [activeAgentId]);
  useEffect(() => {
    const onFocus = () => {
      const id = activeAgentIdRef.current;
      void syncOutside(id);
      if (id) setAttention((m) => (m[id] ? (({ [id]: _, ...rest }) => rest)(m) : m));
    };
    void api().bell().then(setBellState, () => {});
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  const activeAgentIdRef = useRef(activeAgentId);
  activeAgentIdRef.current = activeAgentId;

  const actions = {
    selectProject(id: string) {
      setProjectId(id);
      setActiveAgentId(records.find((x) => x.id === id)?.tabs[0] ?? null);
    },
    openAgent(agentId: string, pid?: string) {
      const target = pid ?? records.find((p) => p.agents.some((a) => a.id === agentId))?.id ?? project?.id;
      if (!target) return;
      setProjectId(target);
      updateProject(target, (p) => ({ ...p, tabs: p.tabs.includes(agentId) ? p.tabs : [...p.tabs, agentId] }));
      setActiveAgentId(agentId);
    },
    closeTab(agentId: string) {
      if (!project) return;
      const tabs = project.tabs.filter((t) => t !== agentId);
      updateCurrent((p) => ({ ...p, tabs }));
      if (activeAgentId === agentId) setActiveAgentId(tabs[0] ?? null);
    },
    moveTab(agentId: string, beforeId: string | null) {
      updateCurrent((p) => {
        const rest = p.tabs.filter((t) => t !== agentId);
        const at = beforeId ? rest.indexOf(beforeId) : rest.length;
        rest.splice(at < 0 ? rest.length : at, 0, agentId);
        return { ...p, tabs: rest };
      });
    },
    setView: (view: ViewMode) => updateCurrent((p) => ({ ...p, view })),
    async addProject(path: string, avatar?: number) {
      const existing = latest.current.find((p) => p.path.toLowerCase() === path.toLowerCase());
      if (existing) {
        actions.selectProject(existing.id);
        return existing.id;
      }
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
      // No pick (e.g. onboarding): the first avatar no other workspace has; none once all are taken.
      avatar ??= AVATARS.findIndex((_, n) => !latest.current.some((x) => x.avatar === n));
      const p: ProjectRecord = { id: newId('p'), name, path, avatar: avatar < 0 ? undefined : avatar, provider: settingsData?.defaultProvider ?? 'claude', environments: [], agents: [], tabs: [], view: 'tabs' };
      uiLog('info', 'add workspace', { path });
      await saveNow([...latest.current, p]);
      setProjectId(p.id);
      setActiveAgentId(p.tabs[0] ?? null);
      await actions.importRoles(p.id).catch((e) => (uiLog('error', 'import agents failed', { path, error: errMsg(e) }), toast.error)(`Could not read the agents in ${name}`, { description: errMsg(e) }));
      return p.id;
    },
    /**
     * Turns the agents defined in the folder (.claude/agents/*.md) into Gargantua agents, run exactly like the
     * terminal: `claude --agent <name>` in that folder. Each one opens its newest Claude session, so the context
     * matches what you saw in the terminal. No agent is special. Nothing starts until you message it.
     */
    async importRoles(pid: string) {
      const proj = latest.current.find((p) => p.id === pid);
      if (!proj) return 0;
      // Agents may live in subfolders (Genesis/ → Genesis/my-app/.claude/agents); each keeps its own folder as home.
      const scan = await api().scanProject(proj.path);
      const key = (home: string | undefined, slug?: string) => `${(home ?? proj.path).toLowerCase()}|${slug}`;
      // Agents made in Gargantua already own their file (managedFile): never import it a second time.
      const known = new Set(proj.agents.map((a) => key(a.home, a.claudeAgent ?? a.managedFile)));
      // Older main processes (before a restart) send only the root's roles.
      const homes = scan.homes ?? [{ path: proj.path, rel: '', roles: scan.roles, isRepo: scan.repo.isRepo, hasCommits: scan.repo.hasCommits }];
      const agents: AgentRecord[] = [];
      for (const h of homes) {
        const home = h.rel ? h.path : undefined; // undefined = the workspace folder itself
        for (const r of h.roles) {
          if (known.has(key(home, r.slug))) continue;
          agents.push({
            id: newId('a'),
            kind: 'worker',
            name: r.name,
            role: r.description,
            provider: 'claude',
            model: r.model ?? 'default',
            // Same permission mode as its last session outside Gargantua (terminal/desktop), so it asks exactly when the terminal would.
            permissionMode: (['auto', 'default', 'acceptEdits', 'plan'] as const).find((m) => m === r.outsideMode) ?? settingsData?.permissionMode ?? 'auto',
            cwd: h.path,
            home,
            claudeAgent: r.slug,
            claudeSessionId: r.lastSession?.id, // continue where the terminal left off
            wantsWorktree: false, // like the terminal: work in the real folder
          });
        }
      }
      if (agents.length) await actions.addAgents(agents, undefined, pid, false);
      const count = agents.length;
      const resumed = agents.filter((a) => a.claudeSessionId).length;
      uiLog('info', 'import agents', {
        workspace: proj.path,
        homes: homes.map((h) => ({ rel: h.rel || '.', roles: h.roles.map((r) => r.slug) })),
        imported: count,
        resumed,
      });
      const where = [...new Set(homes.filter((h) => h.rel).map((h) => h.rel))];
      if (count)
        toast.success(`Found ${count} agent(s) in .claude/agents`, {
          description: [where.length ? `in ${where.join(', ')}` : '', resumed ? `${resumed} continue their last Claude session` : '', agents.map((w) => w.name).join(', ')]
            .filter(Boolean)
            .join(' · '),
        });
      return count;
    },
    removeProject(id: string) {
      setRecords((ps) => ps.filter((p) => p.id !== id));
      if (projectId === id) setProjectId(records.find((p) => p.id !== id)?.id ?? null);
    },
    /** Saves new agents, then starts each one (creates its copy and runs setup when needed). */
    async addAgents(agents: AgentRecord[], envName?: string, targetId?: string, start = true) {
      const project = latest.current.find((p) => p.id === (targetId ?? projectId)) ?? latest.current[0];
      if (!project) return;
      let envs = project.environments;
      let envId: string | undefined;
      if (envName) {
        const found = envs.find((e) => e.name === envName);
        envId = found?.id ?? newId('e');
        if (!found) envs = [...envs, { id: envId, name: envName, color: 'grey', collapsed: false }];
      }
      const withEnv = agents.map((a) => ({ ...a, envId }));
      await saveNow(
        latest.current.map((p) =>
          p.id === project.id ? { ...p, environments: envs, agents: [...p.agents, ...withEnv], tabs: [...p.tabs, ...withEnv.map((a) => a.id)] } : p,
        ),
      );
      setActiveAgentId(withEnv[0]?.id ?? null);
      if (!start) return;
      for (const a of withEnv) {
        setRt(a.id, (r) => ({ ...r, status: 'starting' }));
        api()
          .start(project.id, a.id)
          .catch((e) => {
            setRt(a.id, (r) => ({ ...r, status: 'error', chat: [...r.chat, { id: newId('err'), kind: 'error', text: errMsg(e) }] }));
          });
      }
    },
    /** Adds an agent record main already saved (e.g. an imported copy). */
    adoptAgent(pid: string, agent: AgentRecord) {
      updateProject(pid, (p) => ({ ...p, agents: [...p.agents, agent], tabs: [...p.tabs, agent.id] }));
      setProjectId(pid);
      setActiveAgentId(agent.id);
    },
    renameAgent: (id: string, name: string) => updateAgent(id, (a) => ({ ...a, name })),
    setSkills: (id: string, skills: string[] | undefined) => updateAgent(id, (a) => ({ ...a, skills })),
    setPonytail: (id: string, ponytail: PonytailLevel | undefined) => updateAgent(id, (a) => ({ ...a, ponytail })),
    setWorkspacePonytail: (pid: string, ponytail: PonytailLevel) => updateProject(pid, (p) => ({ ...p, ponytail })),
    /** Saving syncs the agent's own .claude/agents file in main (only files Gargantua wrote). */
    editAgent: (id: string, patch: Partial<Pick<AgentRecord, 'name' | 'role' | 'instructions' | 'model' | 'tools'>>) => updateAgent(id, (a) => ({ ...a, ...patch })),
    async restartAgent(id: string) {
      if (!project) return;
      await api().stop(id).catch(() => undefined);
      setRt(id, (r) => ({ ...r, status: 'starting' }));
      await api()
        .start(project.id, id)
        .catch((e) => (toast.error(errMsg(e)), setRt(id, (r) => ({ ...r, status: 'error' })))); // else "Starting…" stays up
    },
    async interrupt(id: string) {
      uiLog('info', 'stop turn', { agentId: id });
      // A stopped turn ends as "done": settle its tasks as not finished first.
      setRecords((ps) => finishTasks(ps, id, false));
      await (api().interrupt?.(id) ?? api().stop(id)).catch((e) => toast.error(errMsg(e)));
    },
    async stopAll() {
      const n = await api().stopAll().catch((e) => (toast.error(errMsg(e)), 0));
      uiLog('info', 'stop all agents', { stopped: n });
      toast.success(n ? `Stopped ${n} agent${n > 1 ? 's' : ''}` : 'No agents were running');
    },
    async stopAgent(id: string) {
      await api().stop(id).catch((e) => toast.error(errMsg(e)));
    },
    /** withFile: also move its .claude/agents file to the Recycle Bin, so it is gone from the terminal too. */
    async deleteAgent(id: string, withFile = false) {
      if (!project) return;
      const a = project.agents.find((x) => x.id === id);
      if (a?.worktree) {
        const r = await api().deleteCopy(project.id, id, {});
        if (!r.ok) return toast.error(r.message, { description: 'Use “Delete copy” in the agent menu to decide what to keep.' });
      } else await api().stop(id).catch(() => undefined);
      if (withFile) {
        const file = await api().trashAgentFile(id).catch((e) => (toast.error('Could not delete the agent file', { description: errMsg(e) }), null));
        uiLog('info', 'delete agent', { agentId: id, file: file ?? 'none' });
        if (file) toast.success(`Deleted ${a?.name ?? 'agent'}`, { description: `${file.split(/[\\/]/).slice(-3).join('/')} is in the Recycle Bin.` });
      }
      updateCurrent((p) => ({ ...p, agents: p.agents.filter((x) => x.id !== id), tabs: p.tabs.filter((t) => t !== id) }));
      if (activeAgentId === id) setActiveAgentId(project.tabs.find((t) => t !== id) ?? null);
    },
    async sendMessage(agentId: string, text: string, images?: ImageInput[]) {
      uiLog('info', 'send message', { agentId, chars: text.length });
      setRt(agentId, (r) => ({ ...r, status: r.status === 'stopped' ? 'starting' : r.status }));
      await api()
        .send(agentId, text, images)
        .catch((e) => setRt(agentId, (r) => ({ ...r, status: 'error', chat: [...r.chat, { id: newId('err'), kind: 'error', text: errMsg(e) }] })));
    },
    answerPermission(agentId: string, requestId: string, answer: 'allow' | 'deny' | 'always', answers?: Record<string, string>) {
      uiLog('info', 'permission answer', { agentId, answer });
      setRt(agentId, (r) => ({ ...r, chat: r.chat.map((c) => (c.kind === 'permission' && c.requestId === requestId ? { ...c, answer, answers } : c)) }));
      void api().respondPermission(agentId, requestId, answer !== 'deny', answer === 'always', answers);
    },
    async retrySetup(agentId: string) {
      if (!project) return;
      await api().retrySetup(project.id, agentId).catch(() => undefined);
    },
    // Tab groups (= environments)
    setAgentGroup: (agentId: string, envId: string | undefined) => updateAgent(agentId, (a) => ({ ...a, envId })),
    newGroup(agentId: string) {
      const id = newId('e');
      updateCurrent((p) => ({
        ...p,
        environments: [...p.environments, { id, name: 'New group', color: 'grey' as GroupColor, collapsed: false }],
        agents: p.agents.map((a) => (a.id === agentId ? { ...a, envId: id } : a)),
      }));
    },
    renameGroup: (envId: string, name: string) => updateEnv(envId, (e) => ({ ...e, name })),
    recolorGroup: (envId: string, color: GroupColor) => updateEnv(envId, (e) => ({ ...e, color })),
    toggleGroup: (envId: string) => updateEnv(envId, (e) => ({ ...e, collapsed: !e.collapsed })),
    ungroup(envId: string) {
      updateCurrent((p) => ({
        ...p,
        environments: p.environments.filter((e) => e.id !== envId),
        agents: p.agents.map((a) => (a.envId === envId ? { ...a, envId: undefined } : a)),
      }));
    },
    closeGroup(envId: string) {
      if (!project) return;
      const ids = new Set(project.agents.filter((a) => a.envId === envId).map((a) => a.id));
      const tabs = project.tabs.filter((t) => !ids.has(t));
      updateCurrent((p) => ({ ...p, tabs }));
      if (activeAgentId && ids.has(activeAgentId)) setActiveAgentId(tabs[0] ?? null);
    },
    refreshProviders: () => api().providers().then(setProviders),
    async saveSettings(patch: Partial<Settings>) {
      setSettingsData(await api().saveSettings(patch));
    },
    setWorkspaceProvider: (pid: string, provider: ProviderId) => updateProject(pid, (p) => ({ ...p, provider })),
    async installProvider(id: ProviderId) {
      const r = await api().installProvider(id);
      if (r.ok) toast.success('Installed. Checking it works…');
      else toast.error(r.message ?? 'Install failed');
      setProviders(await api().providers());
    },
    /** Saves the answers (the overlay stays open on its "all set" screen until closeOnboarding). */
    async finishOnboarding(answers: { email: string; theme: ThemeMode; extra: OnboardingExtra }) {
      await api().finishOnboarding(answers);
      setSettingsData((s) => s && { ...s, email: answers.email.trim().toLowerCase(), theme: answers.theme });
    },
    closeOnboarding: () => setShowOnboarding(false),
    async resetOnboarding() {
      await api().resetOnboarding();
      setShowOnboarding(true);
    },
    setStats,
    setTasksOpen,
    /** Adds a task; with an agent it is sent right away. */
    addTask(pid: string, text: string, agentId?: string) {
      const task = { id: newId('t'), text, createdAt: Date.now() };
      updateProject(pid, (p) => ({ ...p, tasks: [...(p.tasks ?? []), task] }));
      if (agentId) actions.sendTask(pid, task.id, agentId, text);
    },
    /** Sends a task to an agent as a message; the supervisor is asked to pick the right agent. */
    sendTask(pid: string, taskId: string, agentId: string, text: string) {
      const agent = records.find((p) => p.id === pid)?.agents.find((a) => a.id === agentId);
      if (!agent) return;
      updateProject(pid, (p) => ({ ...p, tasks: p.tasks?.map((t) => (t.id === taskId ? { ...t, agentId, done: false, state: 'working' } : t)) }));
      void actions.sendMessage(agentId, isSupervisor(agent) ? `New task. Give it to the agent best suited for it:\n\n${text}` : text);
    },
    toggleTask: (pid: string, taskId: string) =>
      updateProject(pid, (p) => ({ ...p, tasks: p.tasks?.map((t) => (t.id === taskId ? { ...t, done: !t.done, state: undefined } : t)) })),
    deleteTask: (pid: string, taskId: string) => updateProject(pid, (p) => ({ ...p, tasks: p.tasks?.filter((t) => t.id !== taskId) })),
    /** Opens a run in the tab of the agent it belongs to (same name), else in the tab of the agent that ran it. */
    openRun(ownerId: string, runId: string) {
      const run = project?.agents.find((a) => a.id === ownerId)?.runs?.[runId];
      const viewer = (run && project?.agents.find((a) => a.id !== ownerId && (a.claudeAgent ?? a.name) === run.agentType)) || null;
      const viewerId = viewer?.id ?? ownerId;
      actions.openAgent(viewerId);
      setOpenRun({ viewerId, ownerId, runId });
    },
    showRuns: (agentId: string | null) => {
      setOpenRun(null);
      setRunsListFor(agentId);
    },
    closeRun: () => setOpenRun(null),
    /** Switch the Claude session an agent continues (terminal or Gargantua), then show its history. */
    async useSession(agentId: string, sessionId: string | null) {
      await api().useSession(agentId, sessionId);
      setOpenRun(null);
      setRt(agentId, () => ({ ...emptyRuntime(), loaded: !sessionId }));
      uiLog('info', 'use session', { agentId, session: sessionId ?? 'new' });
    },
    setSettings,
    setActiveAgentId,
    setCreateOpen,
    setAddOpen,
    /** Agents in a workspace right now (after an action that has not re-rendered yet). */
    agentCount: (pid: string) => latest.current.find((p) => p.id === pid)?.agents.length,
    setPaletteOpen,
    /** Marks bell entries read (all when ids is omitted). */
    markBellRead(ids?: string[]) {
      setBellState((b) => {
        const next = b.map((x) => (!ids || ids.includes(x.id) ? { ...x, read: true } : x));
        void api().setBell(next);
        return next;
      });
    },
    clearBell() {
      setBellState([]);
      void api().setBell([]);
    },
  };

  // Clicking a Windows notification focuses that agent.
  const openRef = useRef(actions.openAgent);
  openRef.current = actions.openAgent;
  useEffect(() => api().on('focusAgent', (id) => openRef.current(id)), []);

  const userName = settingsData?.userName ?? '';
  return { attention, bell, loaded, projects, project, activeAgentId, settings, createOpen, addOpen, paletteOpen, usage, limits, providers, userName, settingsData, showOnboarding, version, installs, stats, tasks, openRun, runsListFor, actions };
}

type AppState = ReturnType<typeof useAppState>;
const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const state = useAppState();
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export function useApp() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useApp outside AppStateProvider');
  return s;
}

export { errMsg };

/** Runs of this agent found in any session of its workspace (e.g. self-improver's runs inside supervisor's). */
export function runsOf(project: Project, agent: Agent) {
  const type = agent.claudeAgent ?? agent.name;
  return project.agents
    .filter((o) => o.id !== agent.id)
    .flatMap((o) => Object.values(o.runs ?? {}).filter((r) => r.agentType === type).map((r) => ({ run: r, owner: o })))
    .reverse();
}

/** "opus" → "Opus 5.5", from the names the CLI reported; unknown values show as they are. */
export function useModelName() {
  const { providers } = useApp();
  return (m: string) => providers.find((p) => p.modelNames?.[m])?.modelNames?.[m] ?? m;
}

/** For components that only render inside an open workspace. */
export function useProject() {
  const { project } = useApp();
  if (!project) throw new Error('useProject without a workspace');
  return project;
}
