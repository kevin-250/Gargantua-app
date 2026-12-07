import { demoMode, playDemo, REVIEW_DEMO, seedDemo } from './demo';
import type { ImageInput } from '../shared/events';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ProviderId as ProviderStatusId } from '../shared/events';
import started from 'electron-squirrel-startup';
import { API_VERSION, GITHUB_CLIENT_ID, IPC, type ThemeMode } from '../shared/ipc';
import { errText, log, logFile, pruneLogs } from './log';
import type { AgentRecord, PermissionMode, ProjectRecord, Settings, SetupConfig } from '../shared/model';
import * as agents from './agents/manager';
import { addCodexSkill, hasPonytail, listSkills, recommendedPlugins } from './skills';
import { loadShellPath } from './platform';
import { findAgentHomes, findDirs, isRepoDir, pastSessions, readRoles, syncAgentFile } from './claudeFiles';
import { improveInstructions } from './improve';
import * as g from './git';
import { approveSetup, setupInfo, writeSetup } from './setup';
import { installProvider } from './providers';
import { classify, listProcesses, taskkill, type ProcRow } from './processes';
import { EMAIL, heartbeatDue, heartbeatPayload, postJson, registerPayload, registerPending } from './register';
import os from 'node:os';
import { prepareAndExit, startIndexer } from './indexer';
import { startUpdater } from './updater';
import { githubStart, githubWait, type GithubProfile } from './github';

// Installer step (Inno [Run] --prepare): build the folder index and PC specs, open no window, exit.
const PREPARE = process.argv.includes('--prepare');
import { loadStore, needsOnboarding, saveStore, store, today } from './store';

// Onboarding shows once in the installed app until finished; --onboarding forces it (dev and installed).
const FORCE_ONBOARDING = process.argv.includes('--onboarding');
let showOnboarding = false;

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) app.quit();

app.setName('Gargantua');
// Dev only: point at a separate data folder (e.g. to try onboarding as a new user).
if (!app.isPackaged && process.env.GARGANTUA_USER_DATA) app.setPath('userData', process.env.GARGANTUA_USER_DATA);
// The reviewer demo never touches the user's real workspaces or settings.
if (REVIEW_DEMO) app.setPath('userData', `${app.getPath('userData')}-review-demo`);
app.setAppUserModelId('Gargantua');
// No File/Edit/View menu bar.
Menu.setApplicationMenu(null);

const ASSETS = app.isPackaged ? path.join(process.resourcesPath, 'assets') : path.join(__dirname, '../../assets');

// ---- input checks for everything coming from the renderer ----
const str = (v: unknown, name = 'value'): string => {
  if (typeof v !== 'string' || !v || v.length > 4096) throw new Error(`Invalid ${name}`);
  return v;
};
const strArr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** String → string map (question answers); anything else is dropped. */
const textMap = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string').map(([k, s]) => [k.slice(0, 4096), s.slice(0, 20_000)]))
    : undefined;
/** A workspace folder, or a folder inside one (agents may live in a subfolder repo, e.g. GENISYS/my-app). */
const knownProjectPath = (p: unknown) => {
  const s = str(p, 'path');
  const inside = (root: string) => {
    const rel = path.relative(root, s);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  if (!store().projects.some((x) => inside(x.path))) throw new Error('Unknown workspace');
  return s;
};
/** Folders the user picked in the folder dialog: Add workspace may scan them (read-only) before adding. */
const picked = new Set<string>();
const scannablePath = (p: unknown) => {
  const s = str(p, 'path');
  return [...picked].some((x) => g.samePath(x, s)) ? s : knownProjectPath(s);
};

/** Every IPC call is logged with its arguments (message text reduced to its length), duration and result. */
const handle = (ch: string, fn: (...args: unknown[]) => unknown) =>
  ipcMain.handle(ch, async (_e, ...args) => {
    const t0 = Date.now();
    const shown =
      ch === IPC.send ? [args[0], `${String(args[1] ?? '').length} chars`]
      : ch === IPC.saveProjects ? [`${Array.isArray(args[0]) ? args[0].length : 0} workspaces`]
      : ch === IPC.finishOnboarding ? ['answers (email not logged)']
      : args;
    try {
      const r = await fn(...args);
      if (ch !== IPC.usageLog) log('info', 'ipc', ch, { args: shown, ms: Date.now() - t0 });
      return r;
    } catch (e) {
      log('error', 'ipc', ch, { args: shown, ms: Date.now() - t0, error: errText(e) });
      throw e;
    }
  });

const THEMES: ThemeMode[] = ['system', 'light', 'dark'];
// Same height as --titlebar-h and the --sidebar colours in index.css.
const TITLEBAR_H = 36;
const titleBarColors = () =>
  nativeTheme.shouldUseDarkColors ? { color: '#171717', symbolColor: '#e5e5e5', height: TITLEBAR_H } : { color: '#f4f4f5', symbolColor: '#171717', height: TITLEBAR_H };
handle(IPC.setTheme, (mode) => {
  if (THEMES.includes(mode as ThemeMode)) nativeTheme.themeSource = mode as ThemeMode;
});

ipcMain.handle(IPC.pickFiles, async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const opts = { title: 'Attach files', properties: ['openFile' as const, 'multiSelections' as const] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle(IPC.pickFolder, async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const opts = { title: 'Add workspace', properties: ['openDirectory' as const] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled) return null;
  picked.add(r.filePaths[0]);
  return r.filePaths[0];
});

handle(IPC.load, () => ({
  projects: store().projects,
  usageToday: store().usage[today()] ?? { tokens: 0, costUsd: 0 },
  limits: store().limits,
  settings: store().settings,
  showOnboarding,
  version: app.getVersion(),
  apiVersion: API_VERSION,
}));

const SETTING_KEYS: (keyof Settings)[] = ['userName', 'email', 'theme', 'defaultProvider', 'defaultModel', 'worktreesByDefault', 'permissionMode', 'notifications', 'paneInputs', 'providers', 'sound', 'soundVolume'];
handle(IPC.saveSettings, async (patch) => {
  const p = (patch ?? {}) as Record<string, unknown>;
  const s = store().settings as Record<string, unknown>;
  for (const k of SETTING_KEYS) if (k in p && typeof p[k] === typeof s[k]) s[k] = p[k];
  await saveStore();
  return store().settings;
});

// "*" = every workspace (the general dashboard).
handle(IPC.usageLog, (pid) => (str(pid) === '*' ? store().usageLog : store().usageLog.filter((u) => u.projectId === pid)));

handle(IPC.installProvider, async (id) => {
  const pid = str(id) as Settings['defaultProvider'];
  const emit = (state: 'running' | 'done' | 'failed', line?: string) => mainWindow?.webContents.send(IPC.providerInstall, { id: pid, state, line });
  emit('running', 'Starting installer…');
  try {
    await installProvider(pid, (l) => emit('running', l));
    emit('done');
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    emit('failed', message);
    return { ok: false, message };
  }
});

// Dev only: GARGANTUA_API_URL points registration and check-ins at a local test server.
const DEV_API = app.isPackaged ? undefined : process.env.GARGANTUA_API_URL;
const API = DEV_API || 'https://genisys-landingpage.vercel.app/api/app';
const osName = () => `${os.version()} (${os.release()})`;
const PROVIDER_IDS = ['claude', 'codex', 'gemini', 'cursor', 'opencode'];

/** Sends the saved registration if it has not gone through yet; on failure it stays pending for the next launch. */
async function registerIfPending() {
  const o = store().onboarding;
  if (!o || !registerPending(store())) return;
  try {
    await postJson(`${API}/register`, registerPayload(store(), app.getVersion(), osName()));
    o.registeredAt = Date.now();
    await saveStore();
    log('info', 'onboarding', 'registered', { installId: store().installId });
  } catch (e) {
    log('warn', 'onboarding', 'register failed; will retry on next launch', { error: errText(e) });
  }
}

/** One anonymous "installed" ping (install id, version, OS; no personal data) on first launch, retried until accepted. */
async function installPingIfDue() {
  if (store().installPingAt || demoMode || (!app.isPackaged && !DEV_API)) return;
  try {
    await postJson(`${API}/install`, heartbeatPayload(store(), app.getVersion(), osName()));
    store().installPingAt = Date.now();
    await saveStore();
    log('info', 'telemetry', 'install ping sent');
  } catch (e) {
    log('warn', 'telemetry', 'install ping failed; will retry next launch', { error: errText(e) });
  }
}

let beating = false;
/** Once-a-day check-in for daily active users. Dev builds send it only to a test server, so dev launches never count. */
async function heartbeatIfDue() {
  if (beating || (!app.isPackaged && !DEV_API) || !heartbeatDue(store(), today())) return;
  beating = true;
  try {
    await postJson(`${API}/heartbeat`, heartbeatPayload(store(), app.getVersion(), osName()));
    store().lastHeartbeat = today();
    await saveStore();
    log('info', 'telemetry', 'daily check-in sent');
  } catch (e) {
    log('warn', 'telemetry', 'daily check-in failed; will retry within the hour', { error: errText(e) });
  } finally {
    beating = false;
  }
}

handle(IPC.finishOnboarding, async (r) => {
  const a = (r ?? {}) as { email?: unknown; theme?: unknown; extra?: { providers?: unknown; firstWorkspace?: unknown } };
  const email = typeof a.email === 'string' ? a.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email) || email.length > 254) throw new Error('Invalid email');
  if (!THEMES.includes(a.theme as ThemeMode)) throw new Error('Invalid theme');
  store().settings.email = email;
  store().settings.theme = a.theme as ThemeMode;
  // Saved locally first; the network call never blocks the user.
  store().onboarding = {
    done: true,
    completedAt: Date.now(),
    completedVersion: app.getVersion(),
    extra: { providers: strArr(a.extra?.providers).filter((p) => PROVIDER_IDS.includes(p)) as ProviderStatusId[], firstWorkspace: a.extra?.firstWorkspace === true },
    // Only when they kept the GitHub email: a typed-over email is not that GitHub account.
    github: lastGithub?.email === email ? lastGithub.profile : undefined,
  };
  showOnboarding = false;
  await saveStore();
  void registerIfPending();
  void heartbeatIfDue();
});

const REPORT_TYPES = ['bug', 'idea', 'question', 'other'];
handle(IPC.reportProblem, async (r) => {
  const a = (r ?? {}) as { type?: unknown; message?: unknown };
  const message = str(a.message, 'message').trim().slice(0, 2000);
  if (!message) throw new Error('Invalid message');
  const s = store().settings;
  await postJson(`${API}/report`, {
    app: 'gargantua',
    installId: store().installId,
    version: app.getVersion(),
    os: osName(),
    type: REPORT_TYPES.includes(a.type as string) ? a.type : 'other',
    message,
    email: EMAIL.test(s.email) ? s.email : undefined,
    name: s.userName || undefined,
  });
});

handle(IPC.githubStart, async () => {
  const { userCode, url } = await githubStart(GITHUB_CLIENT_ID);
  // The URL comes from GitHub's answer: only ever open github.com.
  await shell.openExternal(url.startsWith('https://github.com/') ? url : 'https://github.com/login/device');
  return { userCode };
});
// The profile stays in main; the window only gets the name and email to fill in.
let lastGithub: { email: string; profile: GithubProfile } | undefined;
handle(IPC.githubWait, async () => {
  const u = await githubWait();
  lastGithub = { email: u.email.toLowerCase(), profile: u.profile };
  // Register now, not only at the end of onboarding, so people who stop on a later step still show in the admin.
  if (app.isPackaged || DEV_API) {
    const data = { installId: store().installId, settings: { ...store().settings, email: u.email, userName: u.name }, onboarding: { done: false, github: u.profile } };
    void postJson(`${API}/register`, registerPayload(data, app.getVersion(), osName())).then(
      () => log('info', 'onboarding', 'registered at sign-in'),
      (e) => log('warn', 'onboarding', 'register at sign-in failed (sent again at the end)', { error: errText(e) }),
    );
  }
  return { name: u.name, email: u.email };
});

// Hidden shortcut on the sign-in screen (for Microsoft Store reviewers): restart into the demo workspace.
handle(IPC.reviewDemo, () => {
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--onboarding'), '--review-demo'] });
  app.exit(0);
});

handle(IPC.resetOnboarding, async () => {
  store().onboarding = undefined;
  showOnboarding = true; // a reload keeps showing it
  await saveStore();
});

handle(IPC.openDataFolder, () => shell.openPath(app.getPath('userData')));

/** The renderer owns UI fields; main keeps the runtime fields it manages (copy, session, port slot). */
/** Agent fields a running Claude process was started with. */
const WARM_KEYS = ['name', 'role', 'instructions', 'model', 'tools', 'skills', 'ponytail', 'claudeAgent'] as const;

handle(IPC.saveProjects, async (incoming) => {
  if (!Array.isArray(incoming)) throw new Error('Invalid projects');
  const prev = new Map(store().projects.flatMap((p) => p.agents.map((a) => [a.id, a] as const)));
  const prevPonytail = new Map(store().projects.map((p) => [p.id, p.ponytail]));
  const synced: Promise<unknown>[] = [];
  store().projects = (incoming as ProjectRecord[]).map((p) => ({
    ...p,
    agents: p.agents.map((a): AgentRecord => {
      const old = prev.get(a.id);
      const home = a.home ?? p.path; // subfolder agents (imported parent folder) live in their own folder
      if (!old) return { ...a, cwd: home, managedFile: undefined }; // only main marks a file as Gargantua's
      const next: AgentRecord = { ...a, worktree: old.worktree, claudeSessionId: old.claudeSessionId, slot: old.slot, managedFile: old.managedFile, cwd: old.worktree ? old.cwd : home };
      // A hidden warm agent started with the old settings: drop it, the next keystroke starts a fresh one.
      if (WARM_KEYS.some((k) => JSON.stringify(old[k]) !== JSON.stringify(next[k])) || prevPonytail.get(p.id) !== p.ponytail) void agents.discardWarm(a.id);
      if (old.model !== next.model) agents.setModel(a.id, next.model).catch((e) => log('warn', 'agent', 'model switch failed', { id: a.id, error: errText(e) }));
      // Keep Gargantua's own agent file in step with edits (rename, role, model, tools). The slug stays, so sessions still match.
      const slug = old.managedFile;
      if (slug)
        synced.push(
          syncAgentFile(home, slug, old, next).then(
            (r) => {
              if (r === 'same') return;
              log('info', 'agent', r === 'written' ? 'agent file updated' : 'agent file edited outside Gargantua; no longer synced', { agent: a.name, file: `.claude/agents/${slug}.md` });
              if (r === 'released') {
                delete next.managedFile;
                mainWindow?.webContents.send(IPC.agentPatch, { agentId: a.id, patch: { managedFile: undefined } });
              }
            },
            (e) => log('error', 'agent', 'agent file update failed', { agent: a.name, error: errText(e) }),
          ),
        );
      return next;
    }),
  }));
  await Promise.all(synced);
  await saveStore();
});

// One-shot polish of a drafted agent's "How to work" text with the user's own Claude Code. Only on request.
handle(IPC.improveAgent, (d) => {
  const draft = (d ?? {}) as Record<string, unknown>;
  const field = (k: string) => (typeof draft[k] === 'string' ? (draft[k] as string).slice(0, 2000) : '');
  return improveInstructions({ name: str(field('name'), 'name'), role: field('role'), instructions: field('instructions') });
});

handle(IPC.providers, () => agents.detectProviders());

handle(IPC.scanProject, async (p) => {
  const repo = scannablePath(p);
  const project = store().projects.find((x) => g.samePath(x.path, repo));
  const known = project?.agents.flatMap((a) => (a.worktree ? [a.worktree.path] : [])) ?? [];
  const [state, roles, sessions, importable] = await Promise.all([g.repoState(repo), readRoles(repo), pastSessions(repo), g.importable(repo, known)]);
  const marks: [ProviderStatusId, string][] = [
    ['claude', '.claude/agents'], ['claude', 'CLAUDE.md'], ['codex', 'AGENTS.md'], ['codex', '.codex'],
    ['gemini', 'GEMINI.md'], ['gemini', '.gemini'], ['cursor', '.cursor/rules'],
  ];
  const found = marks.filter(([, f]) => existsSync(path.join(repo, f))).map(([provider, file]) => ({ provider, file }));
  const homes = await Promise.all(
    (await findAgentHomes(repo)).map(async (h) => {
      const st = await g.repoState(h);
      const roles = await readRoles(h);
      const withSessions = await Promise.all(
        roles.map(async (r) => {
          const recent = await pastSessions(h, 10, r.slug);
          // Permission mode as the user runs it outside Gargantua (terminal, desktop, IDE), never one Gargantua set itself.
          return { ...r, lastSession: recent[0], outsideMode: recent.find((s) => s.entry !== 'sdk-ts')?.permissionMode };
        }),
      );
      return { path: h, rel: path.relative(repo, h), roles: withSessions, isRepo: st.isRepo, hasCommits: st.hasCommits };
    }),
  );
  // Git repositories: the folder itself, or the ones in its subfolders when it is not one (same search as for agents).
  const repos = state.isRepo
    ? [{ path: repo, rel: '', hasCommits: state.hasCommits }]
    : await Promise.all((await findDirs(repo, isRepoDir)).map(async (r) => ({ path: r, rel: path.relative(repo, r), hasCommits: (await g.repoState(r)).hasCommits })));
  return { repo: state, roles, sessions, importable, found, homes, repos };
});

handle(IPC.firstCommit, async (p) => {
  try {
    await g.firstCommit(knownProjectPath(p));
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
});

handle(IPC.setupInfo, (p) => setupInfo(knownProjectPath(p)));
handle(IPC.writeSetup, (p, c) => {
  const cfg = c as SetupConfig;
  return writeSetup(knownProjectPath(p), { copy: strArr(cfg?.copy), setup: strArr(cfg?.setup), teardown: strArr(cfg?.teardown), run: typeof cfg?.run === 'string' ? cfg.run : undefined });
});
handle(IPC.approveSetup, (p) => approveSetup(knownProjectPath(p)));

handle(IPC.start, (pid, aid) => agents.startAgent(str(pid), str(aid)));
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMAGE_B64 = 7_000_000; // about 5 MB of image
/** Pasted images from the renderer: at most 5, known types, base64 only. */
const images = (v: unknown): ImageInput[] =>
  (Array.isArray(v) ? v : [])
    .filter((i): i is ImageInput => !!i && IMAGE_TYPES.includes(i.mediaType) && typeof i.data === 'string' && i.data.length <= MAX_IMAGE_B64 && /^[A-Za-z0-9+/=]+$/.test(i.data))
    .slice(0, 5);
handle(IPC.send, (aid, text, imgs) => {
  agents.setActiveAgent(str(aid));
  const list = images(imgs);
  return agents.sendToAgent(str(aid), list.length ? String(text ?? '') : str(text, 'message'), list);
});
handle(IPC.listFiles, (aid) => agents.listFiles(str(aid)));
handle(IPC.permission, (aid, rid, allow, always, answers) => agents.respondPermission(str(aid), str(rid), allow === true, always === true, textMap(answers)));
handle(IPC.stop, (aid) => agents.stopAgent(str(aid)));
handle(IPC.retrySetup, (pid, aid) => agents.retrySetup(str(pid), str(aid)));
handle(IPC.transcript, (aid) => agents.transcript(str(aid)));
handle(IPC.changes, (aid) => agents.agentChanges(str(aid)));
handle(IPC.merge, (pid, aid) => agents.mergeAgent(str(pid), str(aid)));
handle(IPC.deleteCopy, (pid, aid, o) => {
  const opts = (o ?? {}) as { force?: unknown; deleteBranch?: unknown };
  return agents.deleteCopy(str(pid), str(aid), { force: opts.force === true, deleteBranch: opts.deleteBranch === true });
});
handle(IPC.importWorktree, (pid, p, b) => agents.importWorktree(str(pid), str(p), str(b)));
handle(IPC.logout, () => agents.claudeLogout());
handle(IPC.quit, () => app.quit()); // before-quit stops every agent and its tools first
ipcMain.on(IPC.activeAgent, (_e, id) => agents.setActiveAgent(typeof id === 'string' ? id : null));
ipcMain.on(IPC.log, (_e, level, msg, data) => {
  const lv = level === 'error' || level === 'warn' ? level : 'info';
  log(lv, 'renderer', typeof msg === 'string' ? msg.slice(0, 500) : 'log', data && typeof data === 'object' ? data : undefined);
});
handle(IPC.agentSessions, (aid) => agents.agentSessions(str(aid)));
handle(IPC.listSkills, (aid) => agents.agentSkills(str(aid)));
handle(IPC.hasPonytail, () => hasPonytail());
handle(IPC.recommendedPlugins, () => recommendedPlugins());
handle(IPC.allSkills, () => listSkills());
handle(IPC.installPlugin, (id) =>
  agents.installClaudePlugin(str(id)).then(
    (message) => ({ ok: true, message }),
    (e) => ({ ok: false, message: errText(e) }),
  ),
);
handle(IPC.addCodexSkill, (name) => addCodexSkill(str(name, 'skill name')));
handle(IPC.interrupt, (aid) => agents.interruptAgent(str(aid)));
handle(IPC.warm, (aid) => agents.warmAgent(str(aid)));
handle(IPC.useSession, (aid, sid) => agents.useSession(str(aid), sid === null ? null : str(sid)));
handle(IPC.bell, () => store().bell ?? []);
handle(IPC.openInTerminal, (aid) => agents.openInTerminal(str(aid)));
handle(IPC.setPermissionMode, (aid, mode) => agents.setPermissionMode(str(aid), str(mode) as PermissionMode));
// Renderer marks entries read or clears them; keep only well-formed entries.
handle(IPC.setBell, (list) => agents.setBell(Array.isArray(list) ? list.filter((x) => x && typeof x.id === 'string' && typeof x.agentId === 'string') : []));
handle(IPC.stopAll, () => agents.stopAll());
handle(IPC.refreshLimits, () => agents.refreshLimits());

// Running agents: the latest list is the only thing killProcess may stop.
let listed = new Map<number, ProcRow>();
handle(IPC.processes, async () => {
  const rows = await listProcesses();
  const list = classify(rows, process.pid, agents.agentPids());
  listed = new Map(list.map((a) => [a.pid, rows.find((r) => r.pid === a.pid)!]));
  log('info', 'processes', 'list', { total: rows.length, agents: list.map((a) => `${a.pid} ${a.provider} ${a.source}`) });
  return list;
});
handle(IPC.killProcess, async (pid) => {
  const seen = typeof pid === 'number' && Number.isInteger(pid) ? listed.get(pid) : undefined;
  if (!seen) throw new Error('Not in the running agents list');
  // Same PID, same exe and same start time, or it is another process that reused the PID.
  const [now] = await listProcesses(seen.pid);
  if (!now || now.created !== seen.created || now.exe !== seen.exe) {
    log('info', 'processes', 'stop skipped: already gone', { pid: seen.pid });
    return { ok: false, reason: 'gone', message: 'It already stopped.' };
  }
  const agentId = agents.agentPids().get(seen.pid);
  const r = agentId ? await agents.stopAgent(agentId).then(() => ({ ok: true as const })) : await taskkill(seen.pid);
  log(r.ok ? 'info' : 'warn', 'processes', 'stop', { pid: seen.pid, name: seen.name, agentId, ...(r.ok ? {} : { reason: r.reason, error: r.message }) });
  if (r.ok) listed.delete(seen.pid);
  return r;
});
// Delete agent → also its file: the one Gargantua manages, or the imported .md it runs as. Recycle Bin, not a hard delete.
handle(IPC.trashAgentFile, async (aid) => {
  const { project, agent } = agents.findAgentAnywhere(str(aid));
  const slug = agent.managedFile ?? agent.claudeAgent;
  if (!slug || !/^[\w.-]+$/.test(slug)) return null; // a plain file name, never a path
  const file = path.join(agent.home ?? project.path, '.claude', 'agents', `${slug}.md`);
  if (!existsSync(file)) return null;
  await shell.trashItem(file);
  log('info', 'agent', 'agent file moved to Recycle Bin', { agent: agent.name, file });
  return file;
});
handle(IPC.restart, async () => {
  log('info', 'app', 'restart requested');
  await agents.stopAll();
  app.relaunch();
  app.exit(0);
});

let mainWindow: BrowserWindow | undefined;
agents.setWindowGetter(() => mainWindow);

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1000,
    minHeight: 640,
    title: 'Argus',
    // .ico on Windows: crisp at every taskbar and title-bar size.
    icon: path.join(ASSETS, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#212121' : '#ffffff',
    // Each OS its own frame. Windows: our title bar (App.tsx) with the real min/max/close drawn over it (snap layouts work).
    // macOS: our title bar with the traffic lights inside it. Linux: the window manager's own frame (title bars vary too much).
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarColors() }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 12, y: (TITLEBAR_H - 14) / 2 } }
        : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged, // released builds: no inspector into the app's code
    },
  });
  mainWindow.on('closed', () => (mainWindow = undefined));
  // Links (a CLI's GitHub page) open in the user's browser, never inside the app. Only https.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  nativeTheme.on('updated', () => {
    if (process.platform === 'win32') mainWindow?.setTitleBarOverlay(titleBarColors());
    mainWindow?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#212121' : '#ffffff');
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }

  if (!app.isPackaged) mainWindow.webContents.openDevTools({ mode: 'detach' });
};

process.on('uncaughtException', (e) => log('error', 'main', 'uncaught exception', { error: errText(e), stack: e.stack }));
process.on('unhandledRejection', (e) => log('error', 'main', 'unhandled rejection', { error: errText(e) }));

app.whenReady().then(async () => {
  log('info', 'app', 'start', { version: app.getVersion(), apiVersion: API_VERSION, packaged: app.isPackaged, prepare: PREPARE, log: logFile() });
  void pruneLogs();
  if (PREPARE) return prepareAndExit();
  await loadShellPath(); // macOS/Linux: the login shell's PATH, so claude, npm and git are found
  await loadStore();
  showOnboarding = FORCE_ONBOARDING || (app.isPackaged && !demoMode && needsOnboarding());
  void installPingIfDue();
  void registerIfPending();
  void heartbeatIfDue();
  // An app left open past midnight still checks in for the new day.
  setInterval(() => void heartbeatIfDue(), 3_600_000);
  await agents.reconcileWorktrees().catch(() => undefined);
  if (demoMode) await seedDemo();
  createWindow();
  if (demoMode) mainWindow?.webContents.once('did-finish-load', () => setTimeout(() => mainWindow && playDemo(mainWindow), 3000));
  // After the window loads: on macOS the first scan brings up "allow access to Documents/Desktop/Downloads" prompts.
  mainWindow?.webContents.once('did-finish-load', () => void startIndexer());
  if (!demoMode) startUpdater(() => mainWindow, agents.busyAgents);
  // The usage bar is otherwise only filled by agents' turns: read the real numbers once at start.
  if (!demoMode) {
    mainWindow?.webContents.once('did-finish-load', () => void agents.refreshLimits());
    setInterval(() => void agents.refreshLimits(), 30_000);
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault();
  quitting = true;
  // Stop agents (kills their process trees) and unlock copies before exit.
  agents.stopAll().finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
