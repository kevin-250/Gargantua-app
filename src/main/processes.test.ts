// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, parsePs, type ProcRow } from './processes.ts';

const WA = 'C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_1.0.0.0_x64__abc\\app\\Claude.exe';
const CLI = 'C:\\Users\\me\\.local\\bin\\claude.exe';
const DESK_CLI = 'C:\\Users\\me\\AppData\\Roaming\\Claude\\claude-code\\2.1.0\\claude.exe';
const row = (pid: number, ppid: number, name: string, exe: string | null, cmd: string | null, created = pid): ProcRow => ({ pid, ppid, name, exe, cmd, created, mem: 1 << 20 });

const SELF = 100;
const rows: ProcRow[] = [
  row(100, 1, 'electron.exe', 'C:\\app\\electron.exe', 'electron.exe .', 1), // Gargantua itself
  row(101, 100, 'claude.exe', CLI, `"${CLI}" --agent reviewer`), // Gargantua's agent
  row(102, 100, 'powershell.exe', 'C:\\Windows\\powershell.exe', 'powershell -Command Get-CimInstance'), // our query
  row(200, 1, 'cmd.exe', 'C:\\Windows\\cmd.exe', 'cmd.exe', 2),
  row(201, 200, 'claude.exe', CLI, `"${CLI}"`), // terminal
  row(202, 201, 'claude.exe', CLI, `"${CLI}" -p`), // started by another agent: hidden
  row(300, 999, 'claude.exe', CLI, `"${CLI}" --agent=old`), // parent gone: orphan
  row(400, 1, 'Claude.exe', WA, `"${WA}"`, 4), // desktop app: never listed
  row(401, 400, 'Claude.exe', WA, `"${WA}" --type=renderer`), // desktop helper: never listed
  row(402, 1, 'claude.exe', 'C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\app-1.0\\claude.exe', 'claude.exe'), // non-Store desktop
  row(403, 400, 'claude.exe', DESK_CLI, `"${DESK_CLI}" --output-format stream-json`), // desktop session
  row(500, 200, 'node.exe', 'C:\\node\\node.exe', 'node C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'),
  row(501, 500, 'codex.exe', 'C:\\npm\\codex.exe', 'codex.exe'), // child of the node launcher: hidden
  row(600, 200, 'node.exe', 'C:\\node\\node.exe', 'node C:/npm/node_modules/@google/gemini-cli/dist/index.js'),
  row(700, 200, 'cursor-agent.exe', 'C:\\x\\cursor-agent.exe', 'cursor-agent'),
  row(710, 200, 'opencode.exe', 'C:\\x\\opencode.exe', 'opencode'),
  row(800, 200, 'node.exe', 'C:\\node\\node.exe', 'node server.js'), // plain node: not an agent
  row(900, 50, 'claude.exe', CLI, `"${CLI}"`, 900), // parent PID 50 reused by a newer process
  row(50, 1, 'explorer.exe', 'C:\\Windows\\explorer.exe', 'explorer.exe', 950),
];

test('classify finds agents and where they came from', () => {
  const got = Object.fromEntries(classify(rows, SELF, new Map([[101, 'agent-1']])).map((a) => [a.pid, [a.provider, a.source, a.name, a.agentId]]));
  assert.deepEqual(got, {
    101: ['claude', 'gargantua', 'reviewer', 'agent-1'],
    201: ['claude', 'terminal', 'Claude Code', undefined],
    300: ['claude', 'orphan', 'old', undefined],
    403: ['claude', 'desktop', 'Claude Code', undefined],
    500: ['codex', 'terminal', 'Codex', undefined],
    600: ['gemini', 'terminal', 'Gemini CLI', undefined],
    700: ['cursor', 'terminal', 'Cursor Agent', undefined],
    710: ['opencode', 'terminal', 'opencode', undefined],
    900: ['claude', 'orphan', 'Claude Code', undefined],
  });
});

// ps -A -o pid=,ppid=,rss=,lstart=,args= with LC_ALL=C, as on macOS (paths) and Linux (bare names, "-zsh" login shell).
const PS_OUT = [
  '    1     0  12000 Mon Nov 24 08:00:00 2026 /sbin/launchd',
  '  510     1 220000 Tue Nov 25 09:00:00 2026 /Applications/Claude.app/Contents/MacOS/Claude',
  '  520     1   8000 Tue Nov 25 09:01:00 2026 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
  '  521   520   3000 Tue Nov 25 09:01:01 2026 -zsh',
  '  522   521  90000 Tue Nov 25 09:02:00 2026 /Users/me/.local/bin/claude --agent reviewer',
  '  530   521  70000 Sat Dec  5 09:03:00 2026 node /opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js',
  '  540   510  60000 Tue Nov 25 09:04:00 2026 /Users/me/Library/Application Support/Claude/claude-code/2.1/claude --output-format stream-json',
  'garbage line',
].join('\n');

test('parsePs reads macOS/Linux ps output into rows', () => {
  const rows = parsePs(PS_OUT);
  assert.equal(rows.length, 7);
  const zsh = rows.find((r) => r.pid === 521)!;
  assert.deepEqual([zsh.name, zsh.exe, zsh.ppid, zsh.mem], ['zsh', null, 520, 3000 * 1024]);
  const cli = rows.find((r) => r.pid === 522)!;
  assert.deepEqual([cli.name, cli.exe, cli.cmd], ['claude', '/Users/me/.local/bin/claude', '/Users/me/.local/bin/claude --agent reviewer']);
  assert.equal(cli.created, new Date(2026, 10, 25, 9, 2, 0).getTime());
  assert.equal(rows.find((r) => r.pid === 530)!.created, new Date(2026, 11, 5, 9, 3, 0).getTime()); // space-padded day
});

test('classify on macOS/Linux: terminal CLI, node codex, desktop app never listed, desktop session', () => {
  const list = classify(parsePs(PS_OUT), 9999, new Map());
  const by = Object.fromEntries(list.map((a) => [a.pid, a]));
  assert.deepEqual(Object.keys(by).map(Number).sort(), [522, 530, 540]);
  assert.deepEqual([by[522].provider, by[522].source, by[522].name], ['claude', 'terminal', 'reviewer']);
  assert.deepEqual([by[530].provider, by[530].source], ['codex', 'terminal']);
  // "Application Support" has a space, so argv[0] is cut: still a claude process whose parent is the desktop app.
  assert.equal(by[540].source, 'desktop');
});
