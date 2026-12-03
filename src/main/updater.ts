import { app, dialog, net, shell, type BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import { constants, createWriteStream, existsSync } from 'node:fs';
import { access, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { errText, log } from './log';
import { isNewer, pickAsset, type Asset } from './register';
import { store } from './store';

// Argus's own releases (not Genisys's).
const REPO = 'kevin-250/Gargantua-app';
// The developer's own PC: never auto-replace it with a release build.
const SKIP_EMAIL = 'kizkevin3@gmail.com';
const EVERY = 5 * 60_000;

/** Where people download Argus by hand (Linux .deb/.rpm/Arch installs, which need the admin password to update). */
const DOWNLOAD_PAGE = 'https://argusi-app.vercel.app';

/** The .app folder this macOS app runs from (…/Argus.app/Contents/MacOS/<exe>). */
const macBundle = () => path.resolve(process.execPath, '..', '..', '..');

/** Swapping the app in place needs write access to the folder holding it (an admin-owned /Applications copy has none). */
async function canReplace(target: string) {
  try {
    await access(path.dirname(target), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

let ready: { version: string; file?: string } | undefined;
let checking = false;
let offered = false;

/** Checks GitHub for a newer release and downloads its file; then asks the user once per launch. */
async function check(win: () => BrowserWindow | undefined, busy: () => number) {
  if (checking || ready || store().settings.email.trim().toLowerCase() === SKIP_EMAIL) return;
  checking = true;
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const r = (await res.json()) as { tag_name?: string; assets?: Asset[] };
    const version = String(r.tag_name ?? '').replace(/^v/, '');
    if (!isNewer(version, app.getVersion())) return;
    const appImage = process.env.APPIMAGE;
    const target = process.platform === 'darwin' ? macBundle() : appImage;
    const asset = pickAsset(r.assets ?? [], process.platform, process.arch, !!appImage);
    // Nothing we can install ourselves (Linux packages, or a copy we may not overwrite): just say a new version is out.
    if (!asset || (target && !(await canReplace(target)))) {
      ready = { version };
      log('info', 'update', 'available (manual install)', { version });
      return void offer(win, busy);
    }
    const dir = path.join(app.getPath('userData'), 'updates');
    const file = path.join(dir, asset.name);
    if (!existsSync(file)) {
      log('info', 'update', 'downloading', { version, asset: asset.name });
      await mkdir(dir, { recursive: true });
      const dl = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!dl.ok || !dl.body) throw new Error(`download ${dl.status}`);
      const part = `${file}.part`;
      await pipeline(Readable.fromWeb(dl.body as never), createWriteStream(part));
      // A cut connection leaves a short file: drop it and try again next round.
      if ((await stat(part)).size !== asset.size) {
        await rm(part, { force: true });
        throw new Error('download incomplete');
      }
      await rename(part, file);
    }
    ready = { version, file };
    log('info', 'update', 'ready', { version });
    void offer(win, busy);
  } catch (e) {
    log('warn', 'update', 'check failed; will retry', { error: errText(e) });
  } finally {
    checking = false;
  }
}

async function offer(win: () => BrowserWindow | undefined, busy: () => number) {
  const w = win();
  if (!ready || offered || !w) return;
  offered = true;
  if (!w.isFocused()) w.flashFrame(true);
  if (!ready.file) {
    const { response } = await dialog.showMessageBox(w, {
      type: 'info',
      title: 'Update available',
      message: `Argus ${ready.version} is out.`,
      detail: 'Download it from the Argus website and install it over this version. Your workspaces and settings stay.',
      buttons: ['Open download page', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(DOWNLOAD_PAGE);
    return;
  }
  const { response } = await dialog.showMessageBox(w, {
    type: 'info',
    title: 'Update ready',
    message: `Argus ${ready.version} is downloaded.`,
    detail: 'Install it now? Argus closes, updates and opens again.',
    buttons: ['Install now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  const n = busy();
  if (n) {
    const { response: wait } = await dialog.showMessageBox(w, {
      type: 'info',
      title: 'Agents still working',
      message: `${n} agent${n === 1 ? ' is' : 's are'} still working.`,
      detail: 'Argus will install the update as soon as they finish.',
      buttons: ['Wait for them', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    if (wait !== 0) return void (offered = false);
    log('info', 'update', 'waiting for agents', { busy: n });
    while (busy()) await new Promise((r) => setTimeout(r, 5_000));
  }
  log('info', 'update', 'installing', { version: ready.version });
  // Quitting stops every agent first (before-quit); the installer or swap script runs after we exit.
  if (process.platform === 'win32') spawn(ready.file, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
  else {
    // Waits for this process to exit, puts the new app where the old one was, then opens it. Paths go in as $1..$3, never into the script text.
    const target = process.platform === 'darwin' ? macBundle() : process.env.APPIMAGE!;
    const script =
      process.platform === 'darwin'
        ? 'while kill -0 "$3" 2>/dev/null; do sleep 1; done; t=$(mktemp -d) && ditto -x -k "$1" "$t" && n=$(find "$t" -maxdepth 1 -name "*.app" | head -n 1) && [ -n "$n" ] && rm -rf "$2" && mv "$n" "$2" && open "$2"'
        : 'while kill -0 "$3" 2>/dev/null; do sleep 1; done; cp "$1" "$2.new" && chmod +x "$2.new" && mv -f "$2.new" "$2" && nohup "$2" >/dev/null 2>&1 &';
    spawn('/bin/sh', ['-c', script, 'argus-update', ready.file, target, String(process.pid)], { detached: true, stdio: 'ignore' }).unref();
  }
  app.quit();
}

/** Every 5 minutes, and right away whenever the PC comes back online. Installed app only (any OS). */
export function startUpdater(win: () => BrowserWindow | undefined, busy: () => number) {
  // Microsoft Store copies are updated by the Store itself (Store rules forbid self-updating).
  if (!app.isPackaged || process.windowsStore) return;
  let wasOnline = false;
  let last = 0;
  const tick = () => {
    const online = net.isOnline();
    if (online && (!wasOnline || Date.now() - last >= EVERY)) {
      last = Date.now();
      void check(win, busy);
    }
    wasOnline = online;
  };
  tick();
  setInterval(tick, 30_000);
}
