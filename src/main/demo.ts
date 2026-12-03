import { app, type BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BellEntry } from '../shared/attention';
import type { AgentEvent, AgentEventType, Payloads } from '../shared/events';
import { IPC } from '../shared/ipc';
import type { AgentRecord, ProjectRecord } from '../shared/model';
import { saveStore, store } from './store';

/**
 * Demo: a fake workspace whose agents show every state, glow, toast and bell entry without running a real agent.
 * Dev: GARGANTUA_DEMO=1 (with GARGANTUA_USER_DATA pointing at a throwaway folder).
 * Store reviewers: a hidden shortcut on the sign-in screen relaunches with --review-demo, in its own data folder.
 */
export const REVIEW_DEMO = process.argv.includes('--review-demo');
export const demoMode = (!app.isPackaged && !!process.env.GARGANTUA_DEMO) || REVIEW_DEMO;

const ID = 'demo-shop';
const agent = (id: string, name: string, role: string, envId?: string): AgentRecord => ({
  id, name, role, provider: 'claude', model: 'opus', permissionMode: 'auto', cwd: '', ...(envId ? { envId } : {}),
});

export async function seedDemo() {
  const dir = path.join(app.getPath('userData'), 'Demo shop');
  await fs.mkdir(dir, { recursive: true });
  // A tiny real site so the workspace has files to browse and agents have something to work on.
  const site: Record<string, string> = {
    'index.html': '<!doctype html>\n<html>\n<head><meta charset="utf-8"><title>Demo shop</title><link rel="stylesheet" href="style.css"></head>\n<body>\n  <h1>Demo shop</h1>\n  <button id="add">Add to cart</button>\n  <p>Cart: <span id="count">0</span></p>\n  <script src="app.js"></script>\n</body>\n</html>\n',
    'style.css': 'body { font-family: system-ui, sans-serif; margin: 2rem; }\nbutton { padding: .5rem 1rem; }\n',
    'app.js': "let count = 0;\ndocument.getElementById('add').addEventListener('click', () => {\n  document.getElementById('count').textContent = ++count;\n});\n",
  };
  for (const [name, text] of Object.entries(site)) await fs.writeFile(path.join(dir, name), text);
  const agents = [
    agent('d-api', 'api', 'Backend routes'),
    agent('d-web', 'web', 'Frontend'),
    agent('d-tests', 'tests', 'Test runner'),
    agent('d-docs', 'docs', 'Docs writer', 'd-infra'),
    agent('d-db', 'db', 'Database', 'd-infra'),
    agent('d-deploy', 'deploy', 'Deploys'),
  ].map((a) => ({ ...a, cwd: dir }));
  const project: ProjectRecord = {
    id: ID, name: 'Demo shop', path: dir, provider: 'claude',
    environments: [{ id: 'd-infra', name: 'Infra', color: 'blue', collapsed: true }],
    agents, tabs: agents.map((a) => a.id), view: 'grid',
  };
  const s = store();
  s.projects = [project, ...s.projects.filter((p) => p.id !== ID)];
  s.bell = [];
  await saveStore();
}

/** Plays a few seconds of fake activity into the window. */
export function playDemo(win: BrowserWindow) {
  const send = (ch: string, arg: unknown) => win.webContents.send(ch, arg);
  const ev = <T extends AgentEventType>(agentId: string, type: T, payload: Payloads[T]) =>
    send(IPC.event, { agentId, seq: 0, ts: Date.now(), type, payload } satisfies AgentEvent);
  const bell: BellEntry[] = [];
  const attention = (agentId: string, agentName: string, kind: BellEntry['kind'], text: string) => {
    const e: BellEntry = { id: `b-${agentId}`, agentId, agentName, kind, text, ts: Date.now() };
    bell.unshift(e);
    send(IPC.attention, e);
  };

  // api: working on an edit, timer already running for 4 minutes.
  send(IPC.agentPatch, { agentId: 'd-api', patch: { turnStartedAt: Date.now() - 252_000, workMs: 0, sessionStartedAt: Date.now() - 600_000 } });
  ev('d-api', 'status', { status: 'working' });
  ev('d-api', 'message', { id: 'u1', role: 'user', text: 'Add rate limiting to the login route' });
  ev('d-api', 'message', { id: 'a1', role: 'assistant', text: 'I will add a limiter in front of the login handler.' });
  ev('d-api', 'tool_call', {
    id: 't1', name: 'Edit',
    input: {
      file_path: 'src/routes/login.ts',
      old_string: "router.post('/login', async (req, res) => {\n  const user = await findUser(req.body.email);\n  return res.json(user);\n});",
      new_string: "const limiter = rateLimit({ windowMs: 60_000, max: 5 });\n\nrouter.post('/login', limiter, async (req, res) => {\n  const user = await findUser(req.body.email);\n  if (!user) return res.status(401).end();\n  return res.json(user);\n});",
    },
  });

  // web: asks for permission.
  ev('d-web', 'message', { id: 'u2', role: 'user', text: 'Run the tests after the button change' });
  ev('d-web', 'permission_request', { requestId: 'r1', toolName: 'Bash', input: { command: 'npm test' } });
  ev('d-web', 'status', { status: 'waiting' });
  attention('d-web', 'web', 'needs-input', 'Wants to run: Bash npm test');

  // tests: finished.
  ev('d-tests', 'message', { id: 'u3', role: 'user', text: 'Fix the failing checkout test' });
  ev('d-tests', 'message', { id: 'a3', role: 'assistant', text: 'The total was rounded twice. Fixed it.\nAll 48 tests pass.' });
  ev('d-tests', 'status', { status: 'done' });
  send(IPC.agentPatch, { agentId: 'd-tests', patch: { workMs: 133_000 } });
  attention('d-tests', 'tests', 'finished', 'All 48 tests pass. The total was rounded twice in cart.ts and checkout.ts; both now round o…');

  // docs (in the collapsed Infra group): error.
  ev('d-docs', 'error', { message: "Claude can't reach its API: HTTP 529 (overloaded)." });
  ev('d-docs', 'status', { status: 'error' });
  attention('d-docs', 'docs', 'error', "Claude can't reach its API: HTTP 529 (overloaded).");

  // Plan usage for the status bar.
  const h = 3_600_000;
  send(IPC.limits, {
    claude: { windows: [{ used: 42, resetsAt: Date.now() + 2.8 * h }, { used: 59, resetsAt: Date.now() + 102 * h }] },
    codex: { windows: [{ used: 48, resetsAt: Date.now() + 3.2 * h }, { used: 63, resetsAt: Date.now() + 33 * h }] },
  });

  ev('d-db', 'status', { status: 'starting' });
  ev('d-deploy', 'status', { status: 'stopped' });

  store().bell = bell;
  void saveStore();
}
