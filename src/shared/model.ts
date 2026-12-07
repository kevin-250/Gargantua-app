import type { Payloads, ProviderId } from './events';

export type GroupColor = 'orange' | 'blue' | 'green' | 'purple' | 'pink' | 'red' | 'yellow' | 'grey';
export type ViewMode = 'tabs' | 'columns' | 'grid' | 'focus';
/** Claude Code permission modes Gargantua offers. 'auto' = Claude's own check, asks only when needed. Never bypass. */
export type PermissionMode = 'auto' | 'default' | 'acceptEdits' | 'plan';

/** An environment doubles as a Chrome-style tab group. */
export type Environment = { id: string; name: string; color: GroupColor; collapsed: boolean };

export type Worktree = {
  path: string;
  branch: string;
  base: string; // branch the copy was made from
  baseCommit: string;
  createdBy: 'provider' | 'app';
  missing?: boolean;
};

export type AgentKind = 'supervisor' | 'worker';

export type AgentRecord = {
  id: string;
  /** The supervisor talks to the user and delegates to the workers of its workspace. */
  kind?: AgentKind;
  tokens?: number;
  costUsd?: number;
  name: string;
  /** One sentence; the agent file's description. */
  role: string;
  /** "How to work" section of the agent file. */
  instructions?: string;
  /** Tool limits for the agent file; empty = all tools. */
  tools?: string[];
  /** Skills this agent may use (SDK skills option); undefined = every installed skill, like the terminal. */
  skills?: string[];
  /** Ponytail level for this agent (PONYTAIL_DEFAULT_MODE); undefined = the workspace's, else the plugin's own default. */
  ponytail?: PonytailLevel;
  /**
   * Slug of the .claude/agents/<slug>.md Gargantua wrote for this agent and keeps in sync.
   * Set by main only, so a user's own or imported file is never overwritten.
   */
  managedFile?: string;
  provider: ProviderId;
  model: string;
  permissionMode: PermissionMode;
  cwd: string;
  envId?: string;
  worktree?: Worktree;
  /** Wants a separate copy; created on first start. */
  wantsWorktree?: boolean;
  claudeSessionId?: string;
  /** Working time of the current session (see shared/workTime.ts). */
  workMs?: number;
  turnStartedAt?: number;
  sessionStartedAt?: number;
  /** Runs as .claude/agents/<claudeAgent>.md (imported from the project). */
  claudeAgent?: string;
  /** Folder the agent lives in when it is not the workspace root (e.g. Genesis/my-app). */
  home?: string;
  slot?: number; // port block: 41000 + 10 * slot
};

export type ProjectRecord = {
  id: string;
  name: string;
  /** Index into the renderer's AVATARS (0–11); each workspace has its own. */
  avatar?: number;
  path: string;
  /** Ponytail level new agents in this workspace start with. */
  ponytail?: PonytailLevel;
  /** Default provider for new agents in this workspace. */
  provider?: ProviderId;
  environments: Environment[];
  agents: AgentRecord[];
  tabs: string[];
  view: ViewMode;
  /** The workspace's todo list. */
  tasks?: Task[];
};

/** A todo in a workspace. agentId = the agent it was sent to (the supervisor when it should pick); none = not sent yet. */
/** state: 'working' while its agent's turn runs, 'failed' when that turn errored or was stopped. */
export type Task = { id: string; text: string; createdAt: number; agentId?: string; done?: boolean; state?: 'working' | 'failed' };

/** Ends the agent's working tasks when its turn ends: done turns them done, anything else failed. */
export const finishTasks = (projects: ProjectRecord[], agentId: string, ok: boolean): ProjectRecord[] =>
  projects.map((p) =>
    p.tasks?.some((t) => t.agentId === agentId && t.state === 'working')
      ? { ...p, tasks: p.tasks.map((t) => (t.agentId === agentId && t.state === 'working' ? (ok ? { ...t, done: true, state: undefined } : { ...t, state: 'failed' as const }) : t)) }
      : p,
  );

export type UsageDay = { tokens: number; costUsd: number };

export type Settings = {
  userName: string;
  email: string;
  theme: 'system' | 'light' | 'dark';
  defaultProvider: ProviderId;
  defaultModel: string;
  worktreesByDefault: boolean;
  permissionMode: PermissionMode;
  notifications: boolean;
  /** Grid and column panes show their message box all the time, not only when focused. */
  paneInputs: boolean;
  providers: ProviderId[]; // the ones the user said they use
  /** A short sound per event (finished, needs input, error) while the window is not focused. */
  sound: boolean;
  /** 0..1 */
  soundVolume: number;
};

/** Answers of onboarding steps 3 and 4, sent as "extra" with the registration. */
export type OnboardingExtra = { providers: ProviderId[]; firstWorkspace: boolean };
/** From "Continue with GitHub": public profile facts only, never the token. */
export type GithubProfile = { login: string; id?: number; name?: string; avatarUrl?: string; company?: string; blog?: string; location?: string; followers?: number; publicRepos?: number; createdAt?: string };
export type OnboardingRecord = {
  done: boolean;
  completedVersion?: string;
  completedAt?: number;
  skippedAt?: number;
  /** Old records: marked done for existing users without showing onboarding. They now see it once. */
  migrated?: boolean;
  extra?: OnboardingExtra;
  /** Set when the user signed in with GitHub and kept that email. */
  github?: GithubProfile;
  /** When the server accepted the registration; missing = send again on next launch. */
  registeredAt?: number;
};

export type UsageEntry = { ts: number; projectId: string; agentId: string; agentName: string; model: string; tokens: number; costUsd: number; durationMs: number };

export type StoreData = {
  v: 1;
  /** Latest plan usage windows per provider. */
  limits: Partial<Record<ProviderId, Payloads['limits']>>;
  settings: Settings;
  onboarding?: OnboardingRecord;
  /** Random id made once per install, sent with the registration. */
  installId?: string;
  /** Local day (YYYY-MM-DD) of the last accepted daily check-in. */
  lastHeartbeat?: string;
  /** When the server accepted the one anonymous "installed" ping (first launch, before onboarding). */
  installPingAt?: number;
  seenFeatures: string[];
  /** Notification bell, newest first, capped (shared/attention.ts). */
  bell?: import('./attention').BellEntry[];
  /** Per-turn usage, newest last, capped. */
  usageLog: UsageEntry[];
  projects: ProjectRecord[];
  usage: Record<string, UsageDay>; // key: YYYY-MM-DD
  /** Hash of each project's approved setup config, so unseen scripts never run. */
  approvedSetup: Record<string, string>;
  /** Cached native-worktree smoke test per CLI version. */
  worktreeProbe: Record<string, { native: boolean; verifiedHeadless: boolean }>;
};

export type ProviderStatus = {
  id: ProviderId;
  label: string;
  installed: boolean;
  /** Gargantua has an adapter for it (only Claude Code in v1). */
  supported?: boolean;
  version?: string;
  path?: string;
  models: string[];
  /** Display names by model value ("opus" → "Opus 5.5"), when the CLI reports them. */
  modelNames?: Record<string, string>;
  installCommand?: string;
  /** The CLI's official source page, to read and download it yourself. */
  repo?: string;
};

export type RepoState = { isRepo: boolean; hasCommits: boolean; branch?: string };

export type SetupConfig = { copy: string[]; setup: string[]; run?: string; teardown: string[] };

export type SetupInfo = {
  exists: boolean;
  config: SetupConfig;
  /** Suggested file contents when none exists. */
  suggestion?: SetupConfig;
  approved: boolean;
};

/** A Claude Code session. agent = the --agent it ran as; entry = where it started ('cli' terminal, 'sdk-ts' Gargantua, …). */
export type PastSession = { id: string; title: string; mtime: number; agent?: string; entry?: string; permissionMode?: string };
export type RoleFile = { slug: string; name: string; description: string; model?: string; lastSession?: PastSession; outsideMode?: string };
export type AgentHome = { path: string; rel: string; roles: RoleFile[]; isRepo: boolean; hasCommits: boolean };
export type ImportableWorktree = { path: string; branch: string };

export type ProjectScan = {
  repo: RepoState;
  roles: RoleFile[];
  sessions: PastSession[];
  importable: ImportableWorktree[];
  /** Folders that hold .claude/agents: the workspace itself, or subfolders when it has none. */
  homes: AgentHome[];
  /** Git repositories: the workspace itself, or those in its subfolders when it is not one. */
  repos: { path: string; rel: string; hasCommits: boolean }[];
  /** Agent setups already in the folder, per provider (used by Import). */
  found: { provider: ProviderId; file: string }[];
};

export type ChangedFile = { path: string; status: string };
export type Changes = { files: ChangedFile[]; diff: string; commits: number };

/** A skill found on disk. id is what Claude loads (name, or plugin:name); Codex ones are codex:name until added. */
export type SkillInfo = { id: string; name: string; description: string; source: string; codex?: boolean };

/** A plugin Gargantua recommends. plugin set = installs with `claude plugin install`; without it, a separate program (link only). */
export type RecommendedPlugin = { id: string; name: string; what: string; repo: string; plugin?: string; marketplace?: string; installed: boolean };

/** The ponytail plugin's levels; 'off' skips it. */
export type PonytailLevel = 'off' | 'lite' | 'full' | 'ultra';
