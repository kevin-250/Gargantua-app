import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderId } from '../shared/events';
import type { ProviderStatus } from '../shared/model';
import { log } from './log';
import { isWin, which } from './platform';

type Info = {
  id: ProviderId;
  label: string;
  exe: string;
  models: string[];
  /** Shown to the user before anything runs. */
  installCommand: string;
  /** Official source page, shown as a link next to Install. */
  repo: string;
  install: { file: string; args: string[] };
  needsNpm?: boolean;
};

const ps = (script: string) => ({ file: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script] });
const sh = (script: string) => ({ file: '/bin/sh', args: ['-c', script] });
/** The vendor's script installer: PowerShell on Windows, curl | bash on macOS and Linux. */
const script = (win: string, unix: string) => (isWin ? { installCommand: win, install: ps(win) } : { installCommand: unix, install: sh(unix) });

// shortcut: install commands are the vendors' documented ones as of Nov 2026; re-check when a provider changes its installer.
export const PROVIDERS: Info[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    exe: 'claude',
    repo: 'https://github.com/anthropics/claude-code',
    models: ['default', 'opus', 'sonnet', 'haiku'],
    ...script('irm https://claude.ai/install.ps1 | iex', 'curl -fsSL https://claude.ai/install.sh | bash'),
  },
  {
    id: 'codex',
    label: 'Codex',
    exe: 'codex',
    repo: 'https://github.com/openai/codex',
    models: ['default', 'gpt-5-codex', 'gpt-5'],
    installCommand: 'npm install -g @openai/codex',
    install: { file: 'npm', args: ['install', '-g', '@openai/codex'] },
    needsNpm: true,
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    exe: 'gemini',
    repo: 'https://github.com/google-gemini/gemini-cli',
    models: ['default', 'gemini-2.5-pro', 'gemini-2.5-flash'],
    installCommand: 'npm install -g @google/gemini-cli',
    install: { file: 'npm', args: ['install', '-g', '@google/gemini-cli'] },
    needsNpm: true,
  },
  {
    id: 'cursor',
    label: 'Cursor CLI',
    exe: 'cursor-agent',
    repo: 'https://cursor.com/cli', // closed source: its official page
    models: ['default'],
    ...script("irm 'https://cursor.com/install?win32=true' | iex", 'curl https://cursor.com/install -fsS | bash'),
  },
];

/** npm itself: a .cmd shim on Windows (needs cmd.exe), a plain program elsewhere. */
const npm = (args: string[]) => (isWin ? run('cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')]) : run('npm', args));

const run = (file: string, args: string[], timeout = 15_000, windowsVerbatimArguments = false) =>
  new Promise<string>((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout, windowsVerbatimArguments }, (err, out) => (err ? reject(err) : resolve(out.trim()))),
  );

/** .cmd/.bat shims (npm globals) can't be execFile'd directly on Windows; go through cmd.exe. /s strips one outer pair of quotes. */
const runExe = (exe: string, args: string[]) =>
  /\.(cmd|bat)$/i.test(exe) ? run('cmd.exe', ['/d', '/s', '/c', `""${exe}" ${args.join(' ')}"`], 15_000, true) : run(exe, args);

let npmPrefix: string | undefined | null = null;
async function globalNpmBin() {
  if (npmPrefix === null) npmPrefix = await npm(['prefix', '-g']).catch(() => undefined);
  // npm puts global programs in the prefix itself on Windows, in <prefix>/bin elsewhere.
  return npmPrefix && !isWin ? path.join(npmPrefix, 'bin') : npmPrefix;
}

/** Tries several ways to find a CLI: PATH, the vendors' default folders, then npm's global folder. */
export async function locate(exe: string): Promise<string | undefined> {
  const fromPath = await which(exe);
  const home = os.homedir();
  if (!isWin) {
    if (fromPath[0]) return fromPath[0];
    const npmBin = await globalNpmBin();
    const dirs = [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'), ...(npmBin ? [npmBin] : [])];
    return dirs.map((d) => path.join(d, exe)).find((c) => existsSync(c));
  }
  const preferred = fromPath.find((p) => /\.exe$/i.test(p)) ?? fromPath.find((p) => /\.(cmd|bat)$/i.test(p));
  if (preferred) return preferred;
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
  if (info.needsNpm && !(await npm(['--version']).catch(() => ''))) {
    throw new Error(`${info.label} installs with npm. Install Node.js from nodejs.org first, then try again.`);
  }
  const { file, args } = info.install;
  log('info', 'provider', 'install', { id, command: info.installCommand });
  const [cmd, cmdArgs] = file === 'npm' && isWin ? ['cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')]] : [file, args];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { windowsHide: true, windowsVerbatimArguments: file === 'npm' });
    const pipe = (b: Buffer) => b.toString().split(/\r?\n/).filter(Boolean).forEach(onLine);
    child.stdout.on('data', pipe);
    child.stderr.on('data', pipe);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Installer exited with code ${code}`))));
  });
}
