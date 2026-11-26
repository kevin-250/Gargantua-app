import path from 'node:path';

/** Minimal fs surface so tests can pass a fake. Matches fs.promises. */
export type FsLike = {
  readdir(p: string, o: { withFileTypes: true }): Promise<{ name: string; isDirectory(): boolean; isFile(): boolean }[]>;
  stat(p: string): Promise<{ mtimeMs: number; size: number }>;
};

export type Kid = { n: string; d: boolean; s?: number; m?: number };
export type DirEntry = { m: number; kids: Kid[] };
export type AppEntry = { name: string; target: string };
export type Section = 'installed_apps' | 'personal_files' | 'media_library' | 'system_files';
export type Hit = { path: string; name: string; section: Section; score: number };

const SKIP = new Set(
  [
    'node_modules', 'appdata', '.git', '$recycle.bin', 'system volume information', '__pycache__', 'cache', 'temp', 'tmp', 'windows',
    'program files', 'program files (x86)', 'programdata', 'venv', '.venv', 'dist', 'build', '.next', '.gradle', '.npm',
  ],
);
const MEDIA = new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.jpg', '.jpeg', '.png', '.gif', '.heic']);

// macOS apps, plugins and frameworks are folders inside: thousands of files nobody looks for.
const BUNDLE = /\.(app|bundle|framework|photoslibrary)$/i;
export const skipName = (name: string, platform: string = process.platform) =>
  name.startsWith('.') || name.startsWith('$') || SKIP.has(name.toLowerCase()) || (platform === 'darwin' && BUNDLE.test(name));

/** Linux app menu entry (.desktop file): its name, or null when it is hidden or not an app. */
export function desktopEntry(text: string): string | null {
  const start = text.search(/^\[Desktop Entry\]\s*$/m);
  if (start < 0) return null;
  const rest = text.slice(start).split(/\r?\n/).slice(1);
  const end = rest.findIndex((l) => l.startsWith('['));
  const lines = end < 0 ? rest : rest.slice(0, end);
  const field = (k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1).trim();
  if (field('Type') !== 'Application' || field('NoDisplay') === 'true' || field('Hidden') === 'true') return null;
  return field('Name') || null;
}
const isMedia = (name: string) => MEDIA.has(path.extname(name).toLowerCase());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Levenshtein distance, capped for speed. */
function distance(a: string, b: string, cap = 3) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

export class PathIndex {
  dirs = new Map<string, DirEntry>();
  apps: AppEntry[] = [];
  scannedAt = 0;
  /** Folders read from disk in the last scan (the rest were reused because their mtime was unchanged). */
  lastReads = 0;

  async scan(
    roots: string[],
    fsp: FsLike,
    { maxEntries = 300_000, maxDepth = 7, isStopped = () => false }: { maxEntries?: number; maxDepth?: number; isStopped?: () => boolean } = {},
  ) {
    const seen = new Set<string>();
    const queue: [string, number][] = roots.map((r) => [r, 0]);
    const next = new Map<string, DirEntry>();
    let entries = 0;
    let visited = 0;
    this.lastReads = 0;
    while (queue.length && entries < maxEntries && !isStopped()) {
      const [dir, depth] = queue.shift()!;
      const key = dir.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (++visited % 40 === 0) await sleep(4); // keep the app smooth
      let mtime: number;
      try {
        mtime = (await fsp.stat(dir)).mtimeMs;
      } catch {
        continue;
      }
      let entry = this.dirs.get(dir);
      if (!entry || entry.m !== mtime) {
        try {
          const list = await fsp.readdir(dir, { withFileTypes: true });
          this.lastReads++;
          const kids: Kid[] = [];
          for (const e of list) {
            if (skipName(e.name)) continue;
            const kid: Kid = { n: e.name, d: e.isDirectory() };
            if (!kid.d && isMedia(e.name)) {
              const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
              if (st) Object.assign(kid, { s: st.size, m: st.mtimeMs });
            }
            kids.push(kid);
          }
          entry = { m: mtime, kids };
        } catch {
          continue;
        }
      }
      next.set(dir, entry);
      entries += entry.kids.length;
      if (depth < maxDepth) for (const k of entry.kids) if (k.d) queue.push([path.join(dir, k.n), depth + 1]);
    }
    this.dirs = next;
    this.scannedAt = queue.length && !isStopped() ? this.scannedAt : Date.now();
    return { complete: queue.length === 0, entries };
  }

  toJSON() {
    return { v: 1, t: this.scannedAt, dirs: [...this.dirs].map(([d, e]) => [d, e.m, e.kids] as const), apps: this.apps };
  }

  static fromJSON(j: { v: number; t: number; dirs: [string, number, Kid[]][]; apps?: AppEntry[] }) {
    const idx = new PathIndex();
    if (j?.v !== 1) return idx;
    idx.scannedAt = j.t;
    idx.dirs = new Map(j.dirs.map(([d, m, kids]) => [d, { m, kids }]));
    idx.apps = j.apps ?? [];
    return idx;
  }

  private *candidates(): Generator<{ path: string; name: string; section: Section }> {
    for (const a of this.apps) yield { path: a.target, name: a.name, section: 'installed_apps' };
    for (const [dir, e] of this.dirs)
      for (const k of e.kids) {
        const section: Section = /\\system32$/i.test(dir) ? 'system_files' : isMedia(k.n) ? 'media_library' : 'personal_files';
        yield { path: path.join(dir, k.n), name: k.n, section };
      }
  }

  /** Fast, typo-tolerant name search in memory. */
  lookup(query: string, { sections, limit = 20 }: { sections?: Section[]; limit?: number } = {}): Hit[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: Hit[] = [];
    for (const c of this.candidates()) {
      if (sections && !sections.includes(c.section)) continue;
      const name = c.name.toLowerCase();
      const base = name.replace(/\.[^.]+$/, '');
      let score = 0;
      if (base === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 60;
      else if (q.length >= 4 && distance(base, q) <= (q.length > 7 ? 2 : 1)) score = 40;
      if (score) hits.push({ ...c, score: score - c.path.length / 1000 });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Only the few paths matching the request's words — never the whole tree. */
  contextFor(command: string, perSection = 6) {
    const words = command.toLowerCase().match(/[a-z0-9][a-z0-9._-]{2,}/g) ?? [];
    const out: Partial<Record<Section, string[]>> = {};
    for (const w of new Set(words))
      for (const h of this.lookup(w, { limit: 30 })) {
        const list = (out[h.section] ??= []);
        if (list.length < perSection && !list.includes(h.path)) list.push(h.path);
      }
    return out;
  }
}
