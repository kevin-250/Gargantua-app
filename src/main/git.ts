import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChangedFile, Changes, ImportableWorktree, RepoState } from '../shared/model';
import { log } from './log';

/** Runs git with an argument array (never a shell string). Rejects with stderr on non-zero exit. */
export function git(cwd: string, args: string[]): Promise<string> {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      // Read-only probes failing is normal (e.g. "not a repo"); log them quietly as info.
      if (err) log(isWrite(args) ? 'error' : 'info', 'git', args.join(' '), { cwd, ms: Date.now() - t0, error: (stderr || err.message).trim() });
      else if (isWrite(args)) log('info', 'git', args.join(' '), { cwd, ms: Date.now() - t0 });
      if (err) reject(Object.assign(new Error((stderr || err.message).trim()), { code: (err as NodeJS.ErrnoException).code }));
      else resolve(stdout);
    });
  });
}

/** git subcommands that change something: always logged. */
const WRITES = new Set(['init', 'add', 'commit', 'worktree', 'branch', 'merge', 'config', 'checkout', 'reset']);
const READ_FLAGS = new Set(['list', '--list', '--merged', '--get', '--show-current']);
const isWrite = (args: string[]) => WRITES.has(args[0]) && !args.slice(1).some((a) => READ_FLAGS.has(a) || a.startsWith('--format'));

const ok = (p: Promise<unknown>) => p.then(() => true, () => false);

export async function repoState(cwd: string): Promise<RepoState> {
  if (!(await ok(git(cwd, ['rev-parse', '--is-inside-work-tree'])))) return { isRepo: false, hasCommits: false };
  const hasCommits = await ok(git(cwd, ['rev-parse', '--verify', 'HEAD']));
  const branch = hasCommits ? (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() : undefined;
  return { isRepo: true, hasCommits, branch };
}

/** Only on the user's click: stage everything and make the first commit. */
export async function firstCommit(cwd: string) {
  if (!(await repoState(cwd)).isRepo) await git(cwd, ['init']);
  await git(cwd, ['add', '-A']);
  await git(cwd, ['commit', '-m', 'Initial commit']);
}

export type WorktreeEntry = { path: string; branch?: string; head?: string; locked: boolean };

export async function listWorktrees(cwd: string): Promise<WorktreeEntry[]> {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  const list: WorktreeEntry[] = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    const wt = lines.find((l) => l.startsWith('worktree '));
    if (!wt) continue;
    list.push({
      path: path.normalize(wt.slice(9)),
      head: lines.find((l) => l.startsWith('HEAD '))?.slice(5),
      branch: lines.find((l) => l.startsWith('branch '))?.slice(7).replace('refs/heads/', ''),
      locked: lines.some((l) => l.startsWith('locked')),
    });
  }
  return list;
}

// Case-insensitive like the file systems on Windows and macOS (by default); Linux paths are case-sensitive.
const pathKey = (p: string) => (process.platform === 'linux' ? path.resolve(p) : path.resolve(p).toLowerCase());
export const samePath = (a: string, b: string) => pathKey(a) === pathKey(b);

export async function ensureLongPaths(cwd: string) {
  const cur = await git(cwd, ['config', '--get', 'core.longpaths']).catch(() => '');
  if (cur.trim() !== 'true') await git(cwd, ['config', 'core.longpaths', 'true']);
}

/** Adds lines to .git/info/exclude (never committed) if missing. */
export async function excludeLocally(cwd: string, patterns: string[]) {
  const gitDir = path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim());
  const file = path.join(gitDir, 'info', 'exclude');
  const cur = await fs.readFile(file, 'utf8').catch(() => '');
  const missing = patterns.filter((p) => !cur.split(/\r?\n/).includes(p));
  if (!missing.length) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${cur && !cur.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
export { slugify };

/** App-created worktree under %USERPROFILE%\.gargantua\worktrees\<repo>\<slug>, branch gargantua/<slug>[-n]. */
export async function addAppWorktree(repo: string, agentName: string) {
  const base = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const baseCommit = (await git(repo, ['rev-parse', base])).trim();
  const slug = slugify(agentName);
  const existing = new Set((await git(repo, ['branch', '--list', '--format=%(refname:short)'])).split(/\r?\n/).map((s) => s.trim()));
  let branch = `gargantua/${slug}`;
  for (let n = 2; existing.has(branch); n++) branch = `gargantua/${slug}-${n}`;
  const dir = path.join(os.homedir(), '.gargantua', 'worktrees', path.basename(repo), branch.slice('gargantua/'.length));
  await fs.mkdir(path.dirname(dir), { recursive: true });
  await git(repo, ['worktree', 'add', '-b', branch, dir, base]);
  return { path: dir, branch, base, baseCommit };
}

export const lockWorktree = (repo: string, dir: string) =>
  git(repo, ['worktree', 'lock', '--reason', 'gargantua agent running', dir]).catch(() => undefined);
export const unlockWorktree = (repo: string, dir: string) => git(repo, ['worktree', 'unlock', dir]).catch(() => undefined);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** git worktree remove with retries for Windows EBUSY/EPERM (antivirus, open editors). */
export async function removeWorktree(repo: string, dir: string, force: boolean) {
  let last: unknown;
  for (const delay of [0, 500, 1500, 3000]) {
    await sleep(delay);
    try {
      await git(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), dir]);
      await git(repo, ['worktree', 'prune']);
      return;
    } catch (e) {
      last = e;
      if (!/EBUSY|EPERM|Permission denied|being used|Device or resource busy/i.test(String(e))) throw e;
    }
  }
  throw Object.assign(new Error(`Could not remove ${dir}. Close any editor or terminal using that folder and try again.`), { busy: true, cause: last });
}

export async function isDirty(cwd: string) {
  return (await git(cwd, ['status', '--porcelain'])).trim().length > 0;
}

export async function changes(cwd: string, baseCommit: string): Promise<Changes> {
  const [committed, status, uncommitted, count] = await Promise.all([
    git(cwd, ['diff', `${baseCommit}...HEAD`]),
    git(cwd, ['status', '--porcelain']),
    git(cwd, ['diff', 'HEAD']),
    git(cwd, ['rev-list', '--count', `${baseCommit}..HEAD`]),
  ]);
  const committedFiles = (await git(cwd, ['diff', '--name-status', `${baseCommit}...HEAD`])).split(/\r?\n/).filter(Boolean);
  const files = new Map<string, ChangedFile>();
  for (const l of committedFiles) {
    const [st, ...rest] = l.split('\t');
    files.set(rest.at(-1)!, { path: rest.at(-1)!, status: st });
  }
  for (const l of status.split(/\r?\n/).filter(Boolean)) files.set(l.slice(3), { path: l.slice(3), status: l.slice(0, 2).trim() });
  return { files: [...files.values()], diff: [committed, uncommitted].filter(Boolean).join('\n'), commits: Number(count.trim()) || 0 };
}

export async function hasWork(cwd: string, baseCommit: string) {
  const c = await changes(cwd, baseCommit);
  return c.files.length > 0 || c.commits > 0;
}

export async function mergeBranch(repo: string, branch: string): Promise<'ok' | 'dirty' | 'conflict'> {
  if (await isDirty(repo)) return 'dirty';
  try {
    await git(repo, ['merge', '--no-ff', '--no-edit', branch]);
    return 'ok';
  } catch {
    await git(repo, ['merge', '--abort']).catch(() => undefined);
    return 'conflict';
  }
}

export async function isMerged(repo: string, branch: string) {
  const out = await git(repo, ['branch', '--merged', 'HEAD', '--format=%(refname:short)']);
  return out.split(/\r?\n/).map((s) => s.trim()).includes(branch);
}

export async function importable(repo: string, known: string[]): Promise<ImportableWorktree[]> {
  const list = await listWorktrees(repo).catch(() => []);
  return list
    .slice(1) // first entry is the main checkout
    .filter((w) => w.branch && !known.some((k) => samePath(k, w.path)))
    .map((w) => ({ path: w.path, branch: w.branch! }));
}
