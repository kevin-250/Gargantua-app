import { app, dialog, net, type BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { errText, log } from './log';
import { isNewer } from './register';
import { store } from './store';

// Argus's own releases (not Genisys's).
const REPO = 'kevin-250/Gargantua-app';
// The developer's own PC: never auto-replace it with a release build.
const SKIP_EMAIL = 'kizkevin3@gmail.com';
const EVERY = 5 * 60_000;

let ready: { version: string; file: string } | undefined;
let checking = false;
let offered = false;

/** Checks GitHub for a newer release and downloads its installer; then asks the user once per launch. */
async function check(win: () => BrowserWindow | undefined, busy: () => number) {
  if (checking || ready || store().settings.email.trim().toLowerCase() === SKIP_EMAIL) return;
  checking = true;
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const r = (await res.json()) as { tag_name?: string; assets?: { name: string; browser_download_url: string; size: number }[] };
    const version = String(r.tag_name ?? '').replace(/^v/, '');
    const exe = r.assets?.find((a) => a.name.toLowerCase().endsWith('.exe'));
    if (!exe || !isNewer(version, app.getVersion())) return;
    const dir = path.join(app.getPath('userData'), 'updates');
    const file = path.join(dir, `Argus-Setup-${version}.exe`);
    if (!existsSync(file)) {
      log('info', 'update', 'downloading', { version });
      await mkdir(dir, { recursive: true });
      const dl = await fetch(exe.browser_download_url, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!dl.ok || !dl.body) throw new Error(`download ${dl.status}`);
      const part = `${file}.part`;
      await pipeline(Readable.fromWeb(dl.body as never), createWriteStream(part));
      // A cut connection leaves a short file: drop it and try again next round.
      if ((await stat(part)).size !== exe.size) {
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
  // The installer closes nothing we still need: quitting stops every agent first (before-quit).
  spawn(ready.file, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
  app.quit();
}

/** Every 5 minutes, and right away whenever the PC comes back online. Installed Windows app only. */
export function startUpdater(win: () => BrowserWindow | undefined, busy: () => number) {
  if (!app.isPackaged || process.platform !== 'win32') return;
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
