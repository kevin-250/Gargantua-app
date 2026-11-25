import { app } from 'electron';
import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

/**
 * Action log: one JSON line per event in <userData>/logs/gargantua-YYYY-MM-DD.log, kept 7 days.
 * Read it with `npm run logs`. Never logs prompt text or secrets: only sizes, ids, paths and errors.
 */
export type Level = 'info' | 'warn' | 'error';

const KEEP_DAYS = 7;
const dir = () => path.join(app.getPath('userData'), 'logs');
export const logFile = () => path.join(dir(), `gargantua-${new Date().toLocaleDateString('sv')}.log`);

let queue: Promise<void> = Promise.resolve();
let madeDir = '';

/** Keeps log values short and free of message text. */
export function brief(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.length > 200 ? `${v.slice(0, 200)}… (${v.length} chars)` : v;
  if (v === null || typeof v !== 'object') return v;
  if (depth > 3) return Array.isArray(v) ? `[${v.length} items]` : '{…}';
  if (Array.isArray(v)) return v.length > 10 ? `[${v.length} items]` : v.map((x) => brief(x, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 20).map(([k, x]) => [k, brief(x, depth + 1)]));
}

export function log(level: Level, area: string, msg: string, data?: Record<string, unknown>) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, area, msg, ...(data ? { data: brief(data) } : {}) });
  if (!app.isPackaged) (level === 'error' ? console.error : console.log)(`[${area}] ${msg}`, data ? JSON.stringify(brief(data)) : '');
  // The folder is resolved at write time: userData can be changed after this module loads.
  queue = queue
    .then(async () => {
      if (madeDir !== dir()) await mkdir((madeDir = dir()), { recursive: true });
      await appendFile(logFile(), line + '\n');
    })
    .catch(() => undefined);
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Deletes log files older than KEEP_DAYS. */
export async function pruneLogs() {
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  for (const f of await readdir(dir()).catch(() => [] as string[])) {
    const m = /^gargantua-(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
    if (m && new Date(m[1]).getTime() < cutoff) await unlink(path.join(dir(), f)).catch(() => undefined);
  }
}
