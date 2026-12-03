import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type GargantuaApi } from '../shared/ipc';

const invoke = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args);
const PUSH = { event: IPC.event, agentPatch: IPC.agentPatch, usage: IPC.usage, limits: IPC.limits, focusAgent: IPC.focusAgent, attention: IPC.attention, providerInstall: IPC.providerInstall } as const;

const api: GargantuaApi = {
  platform: process.platform,
  setTheme: (mode) => invoke(IPC.setTheme, mode),
  pickFolder: () => invoke(IPC.pickFolder),
  pickFiles: () => invoke(IPC.pickFiles),
  load: () => invoke(IPC.load),
  saveSettings: (patch) => invoke(IPC.saveSettings, patch),
  usageLog: (projectId) => invoke(IPC.usageLog, projectId),
  installProvider: (id) => invoke(IPC.installProvider, id),
  finishOnboarding: (r) => invoke(IPC.finishOnboarding, r),
  resetOnboarding: () => invoke(IPC.resetOnboarding),
  githubStart: () => invoke(IPC.githubStart),
  githubWait: () => invoke(IPC.githubWait),
  reviewDemo: () => invoke(IPC.reviewDemo),
  openDataFolder: () => invoke(IPC.openDataFolder),
  reportProblem: (r) => invoke(IPC.reportProblem, r),
  improveAgent: (d) => invoke(IPC.improveAgent, d),
  stopAll: () => invoke(IPC.stopAll),
  refreshLimits: () => invoke(IPC.refreshLimits),
  processes: () => invoke(IPC.processes),
  killProcess: (pid) => invoke(IPC.killProcess, pid),
  trashAgentFile: (agentId) => invoke(IPC.trashAgentFile, agentId),
  saveProjects: (p) => invoke(IPC.saveProjects, p),
  providers: () => invoke(IPC.providers),
  scanProject: (path) => invoke(IPC.scanProject, path),
  firstCommit: (path) => invoke(IPC.firstCommit, path),
  setupInfo: (path) => invoke(IPC.setupInfo, path),
  writeSetup: (path, config) => invoke(IPC.writeSetup, path, config),
  approveSetup: (path) => invoke(IPC.approveSetup, path),
  start: (projectId, agentId) => invoke(IPC.start, projectId, agentId),
  send: (agentId, text, images) => invoke(IPC.send, agentId, text, images),
  listFiles: (agentId) => invoke(IPC.listFiles, agentId),
  respondPermission: (agentId, requestId, allow, always, answers) => invoke(IPC.permission, agentId, requestId, allow, always, answers),
  stop: (agentId) => invoke(IPC.stop, agentId),
  retrySetup: (projectId, agentId) => invoke(IPC.retrySetup, projectId, agentId),
  transcript: (agentId) => invoke(IPC.transcript, agentId),
  changes: (agentId) => invoke(IPC.changes, agentId),
  merge: (projectId, agentId) => invoke(IPC.merge, projectId, agentId),
  deleteCopy: (projectId, agentId, opts) => invoke(IPC.deleteCopy, projectId, agentId, opts),
  importWorktree: (projectId, path, branch) => invoke(IPC.importWorktree, projectId, path, branch),
  logout: () => invoke(IPC.logout),
  quit: () => invoke(IPC.quit),
  setActiveAgent: (id) => ipcRenderer.send(IPC.activeAgent, id),
  restart: () => invoke(IPC.restart),
  agentSessions: (agentId) => invoke(IPC.agentSessions, agentId),
  listSkills: (agentId) => invoke(IPC.listSkills, agentId),
  hasPonytail: () => invoke(IPC.hasPonytail),
  recommendedPlugins: () => invoke(IPC.recommendedPlugins),
  allSkills: () => invoke(IPC.allSkills),
  installPlugin: (id) => invoke(IPC.installPlugin, id),
  addCodexSkill: (name) => invoke(IPC.addCodexSkill, name),
  interrupt: (agentId) => invoke(IPC.interrupt, agentId),
  warm: (agentId) => invoke(IPC.warm, agentId),
  useSession: (agentId, sessionId) => invoke(IPC.useSession, agentId, sessionId),
  bell: () => invoke(IPC.bell),
  setBell: (entries) => invoke(IPC.setBell, entries),
  openInTerminal: (agentId) => invoke(IPC.openInTerminal, agentId),
  setPermissionMode: (agentId, mode) => invoke(IPC.setPermissionMode, agentId, mode),
  log: (level, msg, data) => ipcRenderer.send(IPC.log, level, msg, data),
  on(channel: keyof typeof PUSH, cb: (arg: never) => void) {
    const listener = (_e: IpcRendererEvent, arg: unknown) => cb(arg as never);
    ipcRenderer.on(PUSH[channel], listener);
    return () => ipcRenderer.removeListener(PUSH[channel], listener);
  },
};

contextBridge.exposeInMainWorld('gargantua', api);
