import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import type { SetupConfig, SetupInfo } from '../shared/model';
import { shellCommand } from './platform';
import { saveStore, store } from './store';

const EMPTY: SetupConfig = { copy: [], setup: [], teardown: [] };
const cfgPath = (repo: string, local = false) => path.join(repo, '.gargantua', local ? 'config.local.json' : 'config.json');

async function readJson(file: string): Promise<Partial<SetupConfig> | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** config.json merged with the personal config.local.json (local wins per key). */
export async function readSetup(repo: string): Promise<{ exists: boolean; config: SetupConfig }> {
  const shared = await readJson(cfgPath(repo));
  const local = await readJson(cfgPath(repo, true));
  const merged = { ...EMPTY, ...shared, ...local };
  return {
    exists: !!(shared || local),
    config: { copy: strings(merged.copy), setup: strings(merged.setup), teardown: strings(merged.teardown), run: typeof merged.run === 'string' ? merged.run : undefined },
  };
}

const hash = (c: SetupConfig) => createHash('sha256').update(JSON.stringify(c)).digest('hex');

export function suggestSetup(repo: string): SetupConfig {
  const has = (f: string) => existsSync(path.join(repo, f));
  const install = has('pnpm-lock.yaml') ? 'pnpm install' : has('yarn.lock') ? 'yarn install' : has('package-lock.json') ? 'npm ci' : has('package.json') ? 'npm install' : undefined;
  return {
    copy: ['.env', '.env.local'].filter(has),
    setup: install ? [install] : [],
    run: has('package.json') ? 'npm run dev -- --port $GARGANTUA_PORT' : undefined,
    teardown: [],
  };
}

export async function setupInfo(repo: string): Promise<SetupInfo> {
  const { exists, config } = await readSetup(repo);
  const nothingToRun = !config.setup.length && !config.teardown.length;
  return {
    exists,
    config,
    suggestion: exists ? undefined : suggestSetup(repo),
    approved: nothingToRun || store().approvedSetup[repo.toLowerCase()] === hash(config),
  };
}

export async function writeSetup(repo: string, config: SetupConfig) {
  await fs.mkdir(path.dirname(cfgPath(repo)), { recursive: true });
  await fs.writeFile(cfgPath(repo), JSON.stringify(config, null, 2) + '\n');
  // config.local.json holds personal overrides and must not be committed.
  const gi = path.join(repo, '.gargantua', '.gitignore');
  if (!existsSync(gi)) await fs.writeFile(gi, 'config.local.json\n');
  await approveSetup(repo);
}

export async function approveSetup(repo: string) {
  const { config } = await readSetup(repo);
  store().approvedSetup[repo.toLowerCase()] = hash(config);
  await saveStore();
}

export const portFor = (slot: number) => 41000 + 10 * slot;

export type SetupEnv = { root: string; workspace: string; agentName: string; slot: number };

const envFor = (e: SetupEnv) => ({
  ...process.env,
  GARGANTUA_ROOT_PATH: e.root,
  GARGANTUA_WORKSPACE_PATH: e.workspace,
  GARGANTUA_AGENT_NAME: e.agentName,
  GARGANTUA_PORT: String(portFor(e.slot)),
});

/** Runs one configured command in the OS shell, cmd.exe or /bin/sh (setup scripts are shell commands by nature). */
function runCommand(command: string, e: SetupEnv, onLine: (l: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const sh = shellCommand(command.replaceAll('$GARGANTUA_PORT', String(portFor(e.slot))));
    const child = spawn(sh.file, sh.args, {
      cwd: e.workspace,
      env: envFor(e),
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    const pipe = (b: Buffer) => b.toString().split(/\r?\n/).filter(Boolean).forEach(onLine);
    child.stdout.on('data', pipe);
    child.stderr.on('data', pipe);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`"${command}" exited with code ${code}`))));
  });
}

/** Copy env files from the main checkout, then run setup commands inside the worktree. */
export async function runSetup(e: SetupEnv, onLine: (l: string) => void) {
  const info = await setupInfo(e.root);
  if (!info.approved) throw new Error('The setup file changed and has not been approved yet.');
  for (const rel of info.config.copy) {
    const from = path.join(e.root, rel);
    if (!existsSync(from)) continue;
    await fs.mkdir(path.dirname(path.join(e.workspace, rel)), { recursive: true });
    await fs.copyFile(from, path.join(e.workspace, rel)); // copy, not symlink: symlinks need admin on Windows
    onLine(`Copied ${rel}`);
  }
  for (const cmd of info.config.setup) {
    onLine(`> ${cmd}`);
    await runCommand(cmd, e, onLine);
  }
}

export async function runTeardown(e: SetupEnv, onLine: (l: string) => void) {
  const info = await setupInfo(e.root);
  if (!info.approved) return;
  for (const cmd of info.config.teardown) await runCommand(cmd, e, onLine).catch((err) => onLine(String(err)));
}
