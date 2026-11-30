import { execFile, spawn } from 'node:child_process';

// The few things that differ per OS. Windows keeps its exact commands; "everything else" is macOS and Linux.
export const isWin = process.platform === 'win32';

const run = (file: string, args: string[], timeout = 20_000) =>
  new Promise<string>((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout }, (err, out) => (err ? reject(err) : resolve(out))),
  );

/** Every full path of a program on PATH, first match first ([] when not found). */
export const which = (exe: string) =>
  run(isWin ? 'where' : 'which', isWin ? [exe] : ['-a', exe]).then(
    (out) => out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    () => [] as string[],
  );

/** How to run one shell command line: cmd.exe on Windows (needs windowsVerbatimArguments), /bin/sh elsewhere. */
export const shellCommand = (command: string) =>
  isWin ? { file: 'cmd.exe', args: ['/d', '/s', '/c', command] } : { file: '/bin/sh', args: ['-c', command] };

/**
 * Apps opened from the Dock / app menu on macOS (and many Linux desktops) get a bare PATH (/usr/bin:/bin…),
 * so claude, npm and git from Homebrew or ~/.local/bin are not found. Take PATH from the user's login shell once.
 */
export async function loadShellPath() {
  if (isWin) return;
  const sh = process.env.SHELL || '/bin/sh';
  // Markers keep banners printed by shell startup files out of the value.
  const out = await run(sh, ['-ilc', 'printf "__GARGANTUA_PATH__%s__GARGANTUA_PATH__" "$PATH"'], 5_000).catch(() => '');
  const found = /__GARGANTUA_PATH__(.*?)__GARGANTUA_PATH__/s.exec(out)?.[1];
  if (found) process.env.PATH = [...new Set([...found.split(':'), ...(process.env.PATH ?? '').split(':')])].filter(Boolean).join(':');
}

const launch = (file: string, args: string[], cwd: string, verbatim = false) =>
  new Promise<boolean>((resolve) => {
    const p = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: verbatim });
    p.once('error', () => resolve(false));
    p.once('spawn', () => (p.unref(), resolve(true)));
  });

const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Opens the user's terminal in cwd running command (already validated: no shell metacharacters).
 * false = no terminal found, the caller shows the command to copy.
 * shortcut: macOS always uses Terminal.app (not iTerm); add an iTerm branch if users ask.
 */
export async function openTerminal(cwd: string, command: string) {
  if (isWin) {
    if ((await which('wt')).length) return launch('wt.exe', ['-d', cwd, 'cmd', '/k', command], cwd);
    // start's first quoted argument is the window title, so pass the line verbatim (paths can't contain quotes on Windows).
    return launch('cmd.exe', [`/d /c start "Claude" /D "${cwd}" cmd /k ${command}`], cwd, true);
  }
  const line = `cd ${shQuote(cwd)} && ${command}`;
  if (process.platform === 'darwin') {
    const script = `tell application "Terminal" to do script "${line.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    return launch('osascript', ['-e', script, '-e', 'tell application "Terminal" to activate'], cwd);
  }
  const keep = `${line}; exec "\${SHELL:-sh}"`;
  for (const [term, args] of [
    ['x-terminal-emulator', ['-e', 'sh', '-c', keep]],
    ['gnome-terminal', ['--', 'sh', '-c', keep]],
    ['konsole', ['-e', 'sh', '-c', keep]],
    ['xfce4-terminal', ['-x', 'sh', '-c', keep]],
    ['xterm', ['-e', 'sh', '-c', keep]],
  ] as const)
    if ((await which(term)).length) return launch(term, [...args], cwd);
  return false;
}
