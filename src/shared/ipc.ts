import type { AgentEvent } from './events';
import type {
  SkillInfo,
  RecommendedPlugin,
  PastSession,
  OnboardingExtra,
  Settings,
  UsageEntry,
  AgentRecord,
  Changes,
  ProjectRecord,
  ProjectScan,
  ProviderStatus,
  SetupConfig,
  SetupInfo,
  UsageDay,
  StoreData,
} from './model';

export type ThemeMode = 'system' | 'light' | 'dark';

/**
 * Bump whenever main and renderer must change together. In dev the window hot-reloads but the main
 * process does not, so the renderer compares this with main's copy and offers a restart on mismatch.
 */
export const API_VERSION = 12;

/** Public id of the GitHub OAuth App for "Continue with GitHub" (Device Flow must be on in its settings). Empty = button hidden. */
export const GITHUB_CLIENT_ID = 'Ov23liGQyq3Ly1DgTiYX';

export const IPC = {
  setTheme: 'theme:set',
  pickFolder: 'dialog:pick-folder',
  pickFiles: 'dialog:pick-files',
  load: 'store:load',
  saveProjects: 'store:save-projects',
  providers: 'providers:detect',
  scanProject: 'project:scan',
  firstCommit: 'project:first-commit',
  setupInfo: 'setup:info',
  writeSetup: 'setup:write',
  approveSetup: 'setup:approve',
  start: 'agent:start',
  send: 'agent:send',
  permission: 'agent:permission',
  stop: 'agent:stop',
  retrySetup: 'agent:retry-setup',
  transcript: 'agent:transcript',
  changes: 'agent:changes',
  merge: 'agent:merge',
  deleteCopy: 'agent:delete-copy',
  importWorktree: 'agent:import-worktree',
  logout: 'claude:logout',
  quit: 'app:quit',
  activeAgent: 'ui:active-agent',
  restart: 'app:restart',
  agentSessions: 'agent:sessions',
  listSkills: 'agent:skills',
  hasPonytail: 'skills:has-ponytail',
  recommendedPlugins: 'plugins:recommended',
  allSkills: 'skills:all',
  installPlugin: 'plugins:install',
  addCodexSkill: 'skills:add-codex',
  interrupt: 'agent:interrupt',
  warm: 'agent:warm',
  useSession: 'agent:use-session',
  log: 'app:log',
  saveSettings: 'settings:save',
  usageLog: 'usage:log',
  installProvider: 'providers:install',
  finishOnboarding: 'onboarding:finish',
  resetOnboarding: 'onboarding:reset',
  openDataFolder: 'app:open-data-folder',
  reportProblem: 'app:report-problem',
  improveAgent: 'agent:improve',
  stopAll: 'agents:stop-all',
  refreshLimits: 'limits:refresh',
  processes: 'agents:processes',
  killProcess: 'agents:kill-process',
  trashAgentFile: 'agent:trash-file',
  providerInstall: 'providers:install-progress',
  // main → renderer
  event: 'agent:event',
  agentPatch: 'agent:patch',
  usage: 'usage:update',
  limits: 'limits:update',
  focusAgent: 'agent:focus',
  attention: 'agent:attention',
  bell: 'bell:list',
  setBell: 'bell:set',
  openInTerminal: 'agent:open-in-terminal',
  setPermissionMode: 'agent:permission-mode',
  listFiles: 'agent:list-files',
  githubStart: 'github:start',
  githubWait: 'github:wait',
  reviewDemo: 'app:review-demo',
} as const;

/** A coding-agent CLI process running on this PC (Running agents list). */
export type AgentProcess = {
  pid: number;
  provider: 'claude' | 'codex' | 'gemini' | 'cursor' | 'opencode';
  /** The --agent name, or the CLI's name. */
  name: string;
  /** gargantua = ours; desktop = a Claude desktop app session (maybe the user's live one). */
  source: 'gargantua' | 'terminal' | 'desktop' | 'orphan' | 'other';
  parentName?: string;
  started: number;
  memory: number;
  /** Set for Gargantua's own agents: stop them with stop(agentId). */
  agentId?: string;
};
export type KillResult = { ok: true } | { ok: false; reason: 'admin' | 'gone' | 'error'; message: string };

export type MergeResult = { ok: true } | { ok: false; reason: 'dirty' | 'conflict' | 'error'; message: string };
export type DeleteResult = { ok: true } | { ok: false; reason: 'uncommitted' | 'busy' | 'unmerged' | 'error'; message: string };

/** Everything the renderer can reach, exposed as window.gargantua. */
export interface GargantuaApi {
  /** process.platform: the title bar differs per OS. */
  platform: string;
  setTheme(mode: ThemeMode): Promise<void>;
  pickFolder(): Promise<string | null>;
  /** Files to attach to a message: their paths go into the text and the agent reads them. */
  pickFiles(): Promise<string[]>;

  load(): Promise<{ projects: ProjectRecord[]; usageToday: UsageDay; limits: StoreData['limits']; settings: Settings; showOnboarding: boolean; version: string; apiVersion?: number }>;
  /** Stops the agent's current turn (like Esc in the terminal). */
  interrupt(agentId: string): Promise<void>;
  /** Starts the agent hidden while the user types; nothing shows until a message is sent. */
  warm(agentId: string): Promise<void>;
  /** Claude Code sessions this agent ran (terminal or Gargantua), newest first. */
  agentSessions(agentId: string): Promise<PastSession[]>;
  /** Skills the agent can use, from Claude (personal, project, plugins) and Codex. */
  listSkills(agentId: string): Promise<SkillInfo[]>;
  /** Whether the ponytail plugin is installed and turned on. */
  hasPonytail(): Promise<boolean>;
  /** Gargantua's built-in list of token-saving plugins, with whether each is on. */
  recommendedPlugins(): Promise<RecommendedPlugin[]>;
  /** The user's skills (personal, enabled plugins, Codex), not a project's. */
  allSkills(): Promise<SkillInfo[]>;
  installPlugin(id: string): Promise<{ ok: boolean; message: string }>;
  /** Copies a Codex skill into ~/.claude/skills; returns its Claude name. */
  addCodexSkill(name: string): Promise<string>;
  /** Points the agent at an existing Claude session (null = start a new one next time). */
  useSession(agentId: string, sessionId: string | null): Promise<void>;
  /** Stops agents and relaunches the app (used when main is older than the window). */
  restart(): Promise<void>;
  /** Writes a line to the action log (renderer errors and user actions). */
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  usageLog(projectId: string): Promise<UsageEntry[]>;
  installProvider(id: string): Promise<{ ok: boolean; message?: string }>;
  /** Saves the onboarding answers, marks it done, then registers in the background (never waits on the network). */
  finishOnboarding(answers: { email: string; theme: ThemeMode; extra: OnboardingExtra }): Promise<void>;
  /** Forgets that onboarding was done, so it shows again (Settings → About). */
  resetOnboarding(): Promise<void>;
  /** Continue with GitHub, step 1: opens github.com/login/device and returns the code to type there. */
  githubStart(): Promise<{ userCode: string }>;
  /** Step 2: resolves with the user's GitHub name and primary verified email once they approve. */
  githubWait(): Promise<{ name: string; email: string }>;
  /** Restarts the app into the demo workspace (own data folder): the hidden reviewer shortcut on the sign-in screen. */
  reviewDemo(): Promise<void>;
  openDataFolder(): Promise<void>;
  /** Sends a bug report, idea or question to the developer (with the saved email, so they can reply). */
  reportProblem(r: { type: 'bug' | 'idea' | 'question' | 'other'; message: string }): Promise<void>;
  /** Polishes a draft agent's "How to work" text with the user's own Claude Code (claude -p). */
  improveAgent(draft: { name: string; role: string; instructions: string }): Promise<string>;
  /** Stops every running agent; returns how many were running. */
  stopAll(): Promise<number>;
  /** Re-reads the plan usage windows (Claude) and returns them. */
  refreshLimits(): Promise<StoreData['limits']>;
  /** Coding-agent processes on this PC, including ones started outside Gargantua. */
  processes(): Promise<AgentProcess[]>;
  /** Stops one process from the latest processes() list (Gargantua's own via stop()). */
  killProcess(pid: number): Promise<KillResult>;
  /** Moves the agent's .claude/agents/<name>.md to the Recycle Bin; returns its path, or null if it has none. */
  trashAgentFile(agentId: string): Promise<string | null>;
  saveProjects(projects: ProjectRecord[]): Promise<void>;
  providers(): Promise<ProviderStatus[]>;
  scanProject(path: string): Promise<ProjectScan>;
  firstCommit(path: string): Promise<{ ok: boolean; message?: string }>;

  setupInfo(projectPath: string): Promise<SetupInfo>;
  writeSetup(projectPath: string, config: SetupConfig): Promise<void>;
  approveSetup(projectPath: string): Promise<void>;

  /** Starts (or resumes) an agent; creates its worktree and runs setup first when needed. */
  start(projectId: string, agentId: string): Promise<void>;
  send(agentId: string, text: string, images?: import('./events').ImageInput[]): Promise<void>;
  /** The agent folder's files (relative paths), for @ mentions. */
  listFiles(agentId: string): Promise<string[]>;
  /** answers: replies to an AskUserQuestion card (question text → chosen label(s) or typed text). */
  respondPermission(agentId: string, requestId: string, allow: boolean, always?: boolean, answers?: Record<string, string>): Promise<void>;
  stop(agentId: string): Promise<void>;
  retrySetup(projectId: string, agentId: string): Promise<void>;
  transcript(agentId: string): Promise<AgentEvent[]>;

  changes(agentId: string): Promise<Changes>;
  merge(projectId: string, agentId: string): Promise<MergeResult>;
  deleteCopy(projectId: string, agentId: string, opts: { force?: boolean; deleteBranch?: boolean }): Promise<DeleteResult>;
  importWorktree(projectId: string, path: string, branch: string): Promise<AgentRecord>;
  logout(): Promise<{ ok: boolean; message: string }>;
  /** Quits the app; before-quit stops every agent first. */
  quit(): Promise<void>;
  /** Tells main which agent is on screen, so it skips notifying about it. */
  setActiveAgent(agentId: string | null): void;

  on(channel: 'event', cb: (e: AgentEvent) => void): () => void;
  on(channel: 'agentPatch', cb: (p: { agentId: string; patch: Partial<AgentRecord> }) => void): () => void;
  on(channel: 'usage', cb: (u: UsageDay) => void): () => void;
  on(channel: 'limits', cb: (l: StoreData['limits']) => void): () => void;
  on(channel: 'focusAgent', cb: (agentId: string) => void): () => void;
  on(channel: 'attention', cb: (e: import('./attention').BellEntry) => void): () => void;
  bell(): Promise<import('./attention').BellEntry[]>;
  setBell(entries: import('./attention').BellEntry[]): Promise<void>;
  /** Stops the agent and continues its session in the user's terminal; ok=false: no terminal found, show command. */
  openInTerminal(agentId: string): Promise<{ ok: boolean; command: string }>;
  /** Saves and applies the mode to the running session. */
  setPermissionMode(agentId: string, mode: import('./model').PermissionMode): Promise<void>;
  on(channel: 'providerInstall', cb: (p: { id: string; line?: string; state: 'running' | 'done' | 'failed' }) => void): () => void;
}
