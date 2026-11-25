// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, type ProcRow } from './processes.ts';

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
