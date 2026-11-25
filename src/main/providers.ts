import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderId } from '../shared/events';
import type { ProviderStatus } from '../shared/model';
import { log } from './log';

type Info = {
  id: ProviderId;
  label: string;
  exe: string;
  models: string[];
  /** Shown to the user before anything runs. */
  installCommand: string;
  install: { file: string; args: string[] };
  needsNpm?: boolean;
};

const ps = (script: string) => ({ file: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script] });

// shortcut: install commands are the vendors' documented ones as of Nov 2026; re-check when a provider changes its installer.
export const PROVIDERS: Info[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    exe: 'claude',
    models: ['default', 'opus', 'sonnet', 'haiku'],
    installCommand: 'irm https://claude.ai/install.ps1 | iex',
    install: ps('irm https://claude.ai/install.ps1 | iex'),
  },
  {
    id: 'codex',
    label: 'Codex',
    exe: 'codex',
    models: ['default', 'gpt-5-codex', 'gpt-5'],
    installCommand: 'npm install -g @openai/codex',
    install: { file: 'npm', args: ['install', '-g', '@openai/codex'] },
    needsNpm: true,
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    exe: 'gemini',
    models: ['default', 'gemini-2.5-pro', 'gemini-2.5-flash'],
    installCommand: 'npm install -g @google/gemini-cli',
    install: { file: 'npm', args: ['install', '-g', '@google/gemini-cli'] },
    needsNpm: true,
  },
  {
    id: 'cursor',
    label: 'Cursor CLI',
    exe: 'cursor-agent',
    models: ['default'],
    installCommand: "irm 'https://cursor.com/install?win32=true' | iex",
    install: ps("irm 'https://cursor.com/install?win32=true' | iex"),
  },
];

const run = (file: string, args: string[], timeout = 15_000) =>
  new Promise<string>((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout }, (err, out) => (err ? reject(err) : resolve(out.trim()))),
  );

/** .cmd/.bat shims (npm globals) can't be execFile'd directly on Windows; go through cmd.exe. */
const runExe = (exe: string, args: string[]) =>
  /\.(cmd|bat)$/i.test(exe) ? run('cmd.exe', ['/d', '/s', '/c', `"${exe}" ${args.join(' ')}`]) : run(exe, args);

let npmPrefix: string | undefined | null = null;
async function globalNpmBin() {
  if (npmPrefix === null) npmPrefix = await run('cmd.exe', ['/d', '/s', '/c', 'npm prefix -g']).catch(() => undefined);
  return npmPrefix;
}

/** Tries several ways to find a CLI: PATH, the vendors' default folders, then npm's global folder. */
export async function locate(exe: string): Promise<string | undefined> {
  const fromPath = (await run('where', [exe]).catch(() => '')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const preferred = fromPath.find((p) => /\.exe$/i.test(p)) ?? fromPath.find((p) => /\.(cmd|bat)$/i.test(p));
  if (preferred) return preferred;
  const home = os.homedir();
  const npmBin = await globalNpmBin();
  const candidates = [
    path.join(home, '.local', 'bin', `${exe}.exe`),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', exe, `${exe}.exe`),
    path.join(process.env.LOCALAPPDATA ?? '', 'cursor-agent', `${exe}.cmd`),
    path.join(process.env.APPDATA ?? '', 'npm', `${exe}.cmd`),
    ...(npmBin ? [path.join(npmBin, `${exe}.cmd`)] : []),
  ];
  return candidates.find((c) => existsSync(c));
}

export async function detect(info: Info): Promise<ProviderStatus> {
  const p = await locate(info.exe);
  log('info', 'provider', 'detect', { id: info.id, path: p ?? 'not found' });
  if (!p) return { id: info.id, label: info.label, installed: false, models: info.models };
  const version = await runExe(p, ['--version']).then((v) => v.split(/\s+/)[0], () => undefined);
  return { id: info.id, label: info.label, installed: !!version, version, path: p, models: info.models };
}

export const installCommandFor = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)?.installCommand;

/** Runs a provider's official installer in the background, streaming output lines. Only on the user's click. */
export async function installProvider(id: ProviderId, onLine: (l: string) => void): Promise<void> {
  const info = PROVIDERS.find((p) => p.id === id);
  if (!info) throw new Error('Unknown provider');
  if (info.needsNpm && !(await run('cmd.exe', ['/d', '/s', '/c', 'npm --version']).catch(() => ''))) {
    throw new Error(`${info.label} installs with npm. Install Node.js from nodejs.org first, then try again.`);
  }
  const { file, args } = info.install;
  log('info', 'provider', 'install', { id, command: info.installCommand });
  const [cmd, cmdArgs] = file === 'npm' ? ['cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')]] : [file, args];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { windowsHide: true, windowsVerbatimArguments: file === 'npm' });
    const pipe = (b: Buffer) => b.toString().split(/\r?\n/).filter(Boolean).forEach(onLine);
    child.stdout.on('data', pipe);
    child.stderr.on('data', pipe);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Installer exited with code ${code}`))));
  });
}
