import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings, StoreData, UsageDay, UsageEntry } from '../shared/model';

const defaultSettings = (): Settings => ({
  userName: os.userInfo().username,
  email: '',
  theme: 'system',
  defaultProvider: 'claude',
  defaultModel: 'default',
  worktreesByDefault: true,
  permissionMode: 'auto',
  notifications: true,
  paneInputs: false,
  providers: ['claude'],
  sound: true,
  soundVolume: 0.6,
});

const empty = (): StoreData => ({
  v: 1,
  settings: defaultSettings(),
  seenFeatures: [],
  usageLog: [],
  projects: [],
  usage: {},
  limits: {},
  approvedSetup: {},
  worktreeProbe: {},
});
const file = () => path.join(app.getPath('userData'), 'gargantua.json');

let data: StoreData = empty();
let writing: Promise<void> = Promise.resolve();

/** Loads the store and makes sure it has an install id. */
export async function loadStore(): Promise<void> {
  await read();
  if (!data.installId) {
    data.installId = randomUUID();
    await saveStore();
  }
}

async function read(): Promise<void> {
  try {
    const raw = JSON.parse(await fs.readFile(file(), 'utf8'));
    data = { ...empty(), ...raw, settings: { ...defaultSettings(), ...raw.settings } };
    // Once: move from "ask every time" to Claude's auto mode, like the terminal (asks only when needed).
    if (!raw.autoPermissionsV1) {
      if (data.settings.permissionMode === 'default') data.settings.permissionMode = 'auto';
      for (const p of data.projects) for (const a of p.agents) if (a.permissionMode === 'default') a.permissionMode = 'auto';
      (data as StoreData & { autoPermissionsV1?: boolean }).autoPermissionsV1 = true;
    }
    // Once: imported agents copied 'default' (ask for everything) from Gargantua's own older sessions; use auto like the terminal.
    if (!raw.autoPermissionsV2) {
      for (const p of data.projects) for (const a of p.agents) if (a.claudeAgent && a.permissionMode === 'default') a.permissionMode = 'auto';
      (data as StoreData & { autoPermissionsV2?: boolean }).autoPermissionsV2 = true;
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Keep the unreadable file for the user instead of overwriting it.
      await fs.rename(file(), `${file()}.corrupt-${Date.now()}`).catch(() => undefined);
    }
    data = empty();
  }
}

export const store = () => data;

/** Atomic write: temp file + rename, serialised so writes never interleave. */
export function saveStore(): Promise<void> {
  const snapshot = JSON.stringify(data, null, 2);
  writing = writing.then(async () => {
    const tmp = `${file()}.tmp`;
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(tmp, snapshot, 'utf8');
    await fs.rename(tmp, file());
  });
  return writing;
}

export const today = () => new Date().toLocaleDateString('sv'); // YYYY-MM-DD, local time

const LOG_CAP = 5000;

export function addUsage(entry: UsageEntry): UsageDay {
  const d = (data.usage[today()] ??= { tokens: 0, costUsd: 0 });
  d.tokens += entry.tokens;
  d.costUsd += entry.costUsd;
  data.usageLog.push(entry);
  if (data.usageLog.length > LOG_CAP) data.usageLog.splice(0, data.usageLog.length - LOG_CAP);
  void saveStore();
  return d;
}

/**
 * Onboarding is decided from stored state, never from the app version: it shows until a finished record
 * is saved, so new users and existing users who update both see it once. Old "migrated" records (marked
 * done without being shown) count as not done.
 */
export const needsOnboarding = () => !data.onboarding?.done || !!data.onboarding.migrated;
