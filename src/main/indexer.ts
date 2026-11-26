import { app, screen, shell } from 'electron';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { desktopEntry, PathIndex, type AppEntry } from './pathIndex';

const userData = (f: string) => path.join(app.getPath('userData'), f);
const INDEX = () => userData('path-index.json');
const SPECS = () => userData('pc-specs.json');

let index = new PathIndex();
let scanning = false;
let lastScan = 0;

/** Folder roots come only from Electron/Windows (OneDrive moves Desktop/Documents), plus the user's own pins. */
async function roots(): Promise<string[]> {
  const known = (['desktop', 'documents', 'downloads', 'pictures', 'videos', 'music'] as const).map((k) => {
    try {
      return app.getPath(k);
    } catch {
      return '';
    }
  });
  const extra: string[] = [path.join(os.homedir(), 'OneDrive')];
  try {
    const mine = JSON.parse(await fs.readFile(userData('my_paths.json'), 'utf8')) as { pins?: { path: string }[]; roots?: string[] };
    extra.push(...(mine.roots ?? []), ...(mine.pins ?? []).map((p) => p.path));
  } catch {
    /* no personal roots */
  }
  return [...new Set([...known, ...extra].filter((r) => r && existsSync(r)))];
}

const SKIP_LNK = /uninstall|setup|update|helper|readme|license|documentation|website/i;

/** Windows: Start Menu shortcuts. macOS and Linux have their own lists below. */
async function startMenuApps(): Promise<AppEntry[]> {
  if (process.platform !== 'win32') return [];
  const dirs = [
    path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const apps: AppEntry[] = [];
  const walk = async (dir: string, depth: number) => {
    const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) await walk(p, depth + 1);
      else if (e.name.toLowerCase().endsWith('.lnk') && !SKIP_LNK.test(e.name)) {
        try {
          const target = shell.readShortcutLink(p).target;
          if (target) apps.push({ name: e.name.slice(0, -4), target });
        } catch {
          /* broken shortcut */
        }
      }
    }
  };
  for (const d of dirs) await walk(d, 0);
  return apps;
}

/** macOS: the .app bundles in the Applications folders. */
async function macApps(): Promise<AppEntry[]> {
  if (process.platform !== 'darwin') return [];
  const dirs = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')];
  const apps: AppEntry[] = [];
  for (const d of dirs)
    for (const n of await fs.readdir(d).catch(() => [] as string[])) if (n.endsWith('.app')) apps.push({ name: n.slice(0, -4), target: path.join(d, n) });
  return apps;
}

/** Linux: the app menu's .desktop entries (system, user, Flatpak, Snap). */
async function linuxApps(): Promise<AppEntry[]> {
  if (process.platform !== 'linux') return [];
  const home = os.homedir();
  const dirs = [
    '/usr/share/applications',
    '/usr/local/share/applications',
    path.join(home, '.local', 'share', 'applications'),
    '/var/lib/flatpak/exports/share/applications',
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'share', 'applications'),
    '/var/lib/snapd/desktop/applications',
  ];
  const apps: AppEntry[] = [];
  for (const d of dirs)
    for (const n of await fs.readdir(d).catch(() => [] as string[])) {
      if (!n.endsWith('.desktop')) continue;
      const name = desktopEntry(await fs.readFile(path.join(d, n), 'utf8').catch(() => ''));
      if (name) apps.push({ name, target: path.join(d, n) });
    }
  return apps;
}

async function system32Exes(): Promise<AppEntry[]> {
  if (process.platform !== 'win32') return [];
  const dir = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const list = await fs.readdir(dir).catch(() => [] as string[]);
  return list.filter((n) => n.toLowerCase().endsWith('.exe')).map((n) => ({ name: n, target: path.join(dir, n) }));
}

export async function runScan(deadlineMs = Infinity) {
  if (scanning) return;
  scanning = true;
  const until = Date.now() + deadlineMs;
  try {
    const r = await index.scan(await roots(), fs, { isStopped: () => Date.now() > until });
    index.apps = [...(await startMenuApps()), ...(await system32Exes()), ...(await macApps()), ...(await linuxApps())];
    // If the deadline hit, scannedAt stays 0 so the next start finishes the scan.
    if (!r.complete) index.scannedAt = 0;
    const tmp = `${INDEX()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(index.toJSON()));
    await fs.rename(tmp, INDEX());
    lastScan = Date.now();
  } finally {
    scanning = false;
  }
}

export async function writePcSpecs() {
  const gpu = (await app.getGPUInfo('basic').catch(() => null)) as { gpuDevice?: { description?: string; vendorId?: number }[] } | null;
  const d = screen.getPrimaryDisplay();
  const free = await fs.statfs(process.platform === 'win32' ? `${process.env.SystemDrive ?? 'C:'}\\` : os.homedir()).then((s) => s.bavail * s.bsize, () => undefined);
  const specs = {
    os: `${os.version()} ${os.release()}`,
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    ramGb: Math.round(os.totalmem() / 2 ** 30),
    gpu: gpu?.gpuDevice?.map((g) => g.description ?? `vendor ${g.vendorId}`) ?? [],
    screen: `${d.size.width}x${d.size.height} @${d.scaleFactor}x`,
    cFreeGb: free === undefined ? undefined : Math.round(free / 2 ** 30),
    appVersion: app.getVersion(),
  };
  await fs.writeFile(SPECS(), JSON.stringify(specs, null, 2));
}

/** Installer step: no window, hard 60 s cap, scan for up to 50 s, then exit. */
export async function prepareAndExit() {
  setTimeout(() => app.exit(0), 60_000).unref();
  await writePcSpecs().catch(() => undefined);
  await runScan(50_000).catch(() => undefined);
  app.exit(0);
}

/** Normal start: load the saved index, then keep it fresh cheaply (unchanged folders are reused). */
export async function startIndexer() {
  let had = false;
  try {
    index = PathIndex.fromJSON(JSON.parse(await fs.readFile(INDEX(), 'utf8')));
    had = true;
  } catch {
    /* first run, portable zip, or the installer step failed */
  }
  const specs = await fs.readFile(SPECS(), 'utf8').then((s) => JSON.parse(s) as { appVersion?: string }, () => null);
  if (specs?.appVersion !== app.getVersion()) void writePcSpecs().catch(() => undefined);
  setTimeout(() => void runScan().catch(() => undefined), had ? 15_000 : 1_500);
  setInterval(() => void runScan().catch(() => undefined), 5 * 60_000).unref();
}

/** Call after agents create, move or delete files. At most once a minute. */
export function rescanSoon() {
  if (Date.now() - lastScan > 60_000) void runScan().catch(() => undefined);
}

export const pathIndex = () => index;
