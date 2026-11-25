# Build prompt: Gargantua (first version)

Paste everything below the line into a coding agent opened in `C:\DEV-PROJECTS\KEVIN\Gargantua\my-app`.

---

You are building **Gargantua**, a Windows-first Electron desktop app that manages CLI coding agents (Claude Code first) per project, in a clean tab-based UI. The app runs **no AI of its own**. It starts the user's installed `claude` CLI in the background, on the user's own login, and draws its events as cards. People who dislike terminals should never need to see one.

Work in **phases**. Stop at the end of each phase, tell me what to look at, and wait for my OK before starting the next one.

## Rules that save tokens (follow strictly)

1. **Never hand-write a component that a library already ships.** Install it with the CLI, then only change props, text and Tailwind classes. Pick from these sources, in this order:
   1. **shadcn/ui**: `npx shadcn@latest add <name>`. Use for all basic UI.
   2. **AI Elements** (Vercel, shadcn registry): chat-specific parts. `npx shadcn@latest add https://registry.ai-sdk.dev/all.json`, or add single items. Check the current command at https://ai-sdk.dev/elements.
   3. **Animate UI**: `npx shadcn@latest add @animate-ui/<name>`. Animated tabs, sidebar, counters. Use the animate-ui skill if you have it.
   4. **Magic UI**: `npx shadcn@latest add @magicui/<name>`. Orb or background effects, number tickers, shimmer buttons.
   5. **React Bits**: `npx shadcn@latest add @react-bits/<Name>-TS-TW` (TypeScript + Tailwind variant). Backgrounds and text effects.
   6. **Vengeance UI**: add by its registry URL (see https://vengenceui.com/docs/cli). Use only if nothing above fits.
   7. **Uiverse.io** (https://uiverse.io/elements): copy-paste only, no CLI. Use it **only** for small things (a loader, a toggle), and copy the Tailwind version as-is.
2. Before adding a component, check whether `src/renderer/components/ui` already has it.
3. Never read or edit files under `node_modules`, `.vite` or `out`.
4. Prefer small, targeted edits over rewriting whole files.
5. If a registry command fails, tell me the error. Don't rebuild the component by hand.

## Current state of the folder (already checked)

- **Electron Forge 7 + Vite plugin template**, plain JavaScript, no framework. Files: `src/main.js`, `src/preload.js`, `src/renderer.js`, `src/index.css`, `index.html`, `forge.config.js`, `vite.main|preload|renderer.config.mjs`.
- Electron 39, Vite 5.4, Node 26 / npm 11 on the machine. `node_modules` is installed.
- Git repo exists on `master` with **no commits yet**. Git worktrees need at least one commit, so ask me to make the first commit before phase 3.
- Installed agent CLIs: **only `claude`** (Claude Code 2.1.x, at `C:\Users\FISTON\.local\bin\claude.exe`). `codex` and `gemini` are not installed.
- `main.js` opens DevTools on every start. Only open it in development.

## Phase 1: convert the stack (no features yet)

1. Convert to **TypeScript**. Keep Electron Forge and its Vite plugin.
2. Add **React 19 + Tailwind CSS v4** (`@tailwindcss/vite`) in the renderer.
3. Set up the `@/*` path alias in `tsconfig.json` and `vite.renderer.config.mjs`, then run `npx shadcn@latest init` so the registries above work.
4. Folder layout:
   ```
   src/main/        main process (window, IPC, agents, git)
   src/preload/     contextBridge API only
   src/renderer/    React app (components/ui = library code, features/* = app code)
   src/shared/      types shared by main and renderer (events, IPC contracts)
   ```
5. Security defaults: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The preload exposes one small typed API (`window.gargantua`). Nothing else.
6. Light and dark theme through shadcn CSS variables, following the system theme, with a toggle in Settings.
7. Window: about 1280×800, 1000×640 minimum, app name "Gargantua".

**Done when:** `npm start` shows a blank shadcn-styled window with no console errors.

## Phase 2: UI skeleton with fake data (no real agents)

Reference look: light, airy dashboard. Large rounded outer card on a grey background, white left sidebar, pill-shaped top nav, a big empty centre with a glowing orb and a greeting, and a floating prompt box at the bottom with chip buttons and a round send button.

Layout:

- **Top bar:** app name on the left. Pill nav in the centre: **Agents · Activity · Usage · Settings** (Animate UI tabs). Notification bell and theme toggle on the right.
- **Left sidebar** (shadcn Sidebar):
  - "Projects" header and an **+ Add project** button (opens a folder picker through IPC).
  - Under each project, collapsible **environment** groups (for example "Feature work").
  - Under each environment, one row per **agent**: provider logo as a small badge, agent name, **status dot** (working = animated, waiting for you = amber pulse, done = green, error = red) and a `⋮` menu (rename, restart, delete).
- **Main panel:**
  - **Agent tabs** across the top, like browser tabs: click to switch, × to close, a dot when that agent needs me, and a **+** tab.
  - **Empty state** (no agents in the project): an orb from Magic UI or React Bits, "Hello Kevin" and "Create a team or start a chat", plus a **[Create agents]** button.
  - **Conversation view:** use AI Elements (Conversation, Message, Tool, CodeBlock, Reasoning). Tool calls are collapsible cards with an icon per tool (read, edit, bash, search). File edits show a small diff. Permission requests are a card with **[Allow] [Deny] [Always allow]**.
  - **Prompt box** (AI Elements PromptInput): chips for **Provider ▾**, **Attach file** and **Permission mode ▾**, a mic button (disabled for now, labelled "Voice — coming soon") and a send button.
- **Status bar** at the bottom: "4 agents · 1 waiting · 38k tokens today", using a Magic UI number ticker.
- **"Create agents" dialog** (shadcn Dialog):
  - How many agents: 1–8.
  - Template: **Solo**, **Frontend / Backend / Tester / Reviewer**, or **Custom**.
  - For each agent: name, role description, provider (Claude Code active; Codex, Gemini and Cursor shown but disabled as "not installed") and model.
  - A **"Separate copy (git worktree)"** checkbox, on by default.
- **Ctrl+K command palette** (shadcn Command): jump to a project or agent, create agents, open settings.
- **Windows-style notifications** through Sonner toasts for now.

Use a typed fake data file (`src/renderer/mock/data.ts`) with 2 projects, 2 environments and 5 agents in mixed states, including one conversation that has tool cards and one permission request.

**Done when:** every screen above is clickable with fake data, in light and dark mode. Stop and show me before phase 3.

## Phase 3: real Claude Code agents

### Worktrees: the provider creates them when it can, the app does it otherwise

**Rule:** if the provider has its own worktree feature **and** it works in headless (SDK / `-p`) mode, let the provider create the worktree. If not, Gargantua creates it. **Either way, Gargantua owns everything after creation:** tracking, setup, ports, diff, merge and cleanup. The user sees the same buttons whichever provider is used.

What each provider can do today (checked November 2026, re-check with `--help` at runtime):

| Provider | Own worktree flag | Where it puts them | Notes |
|---|---|---|---|
| Claude Code | `-w, --worktree [name]` | `<repo>/.claude/worktrees/<name>`, branch reported as `worktree-<name>` | Removes the worktree itself on exit if there are no changes. Holds a git lock while running. |
| Gemini CLI | `-w, --worktree [name]` (**experimental**, needs `"experimental": {"worktrees": true}` in its settings) | `<repo>/.gemini/worktrees/<name>`, branch = name | Keeps the worktree on exit |
| Codex CLI | `--worktree` (**experimental**, newer versions only) | Codex-managed | Older versions have none |
| Cursor CLI | Unknown | n/a | Treat as "no" until verified |

#### Step 1: choose the strategy per agent (in the adapter)

Each adapter exposes:
```ts
worktree: {
  native: boolean;                 // provider can create one
  verifiedHeadless: boolean;       // proven to work in SDK/-p mode on this machine
  startArgs(name: string): string[]; // e.g. ['--worktree', name]
}
```
- `native` comes from parsing `<cli> --help` for `--worktree` at detection time. Never assume it from the version number.
- `verifiedHeadless` comes from a one-time smoke test in a throwaway temp git repo: start a tiny headless session with the flag, then check `git worktree list --porcelain`. Cache the result per CLI version.
- For Claude through the Agent SDK: check whether the SDK can pass extra CLI flags (for example an `extraArgs` option). If it can't, `verifiedHeadless = false`.
- Use native only when both are true. Otherwise the app creates the worktree.

#### Step 2a: native path (provider creates it)

1. Run `git worktree list --porcelain` before starting, start the agent with the worktree flag, then run it again. The new entry gives you the real path and branch. Never guess the path from docs.
2. Save `{ path, branch, baseCommit, createdBy: 'provider' }` on the agent.
3. Add `.claude/worktrees/` and `.gemini/worktrees/` to `.git/info/exclude` so they never show as changes in the main checkout.

#### Step 2b: app path (Gargantua creates it)

1. Location: `%USERPROFILE%\.gargantua\worktrees\<repo-name>\<agent-slug>`. This is outside the repo, so the main project's dev server, linters and file watchers never see it, and the path stays short for Windows.
2. Branch `gargantua/<agent-slug>`, made from the base branch's current commit: `git worktree add -b gargantua/<slug> "<path>" <base>`. Save `baseCommit` (`git rev-parse <base>`).
3. While the agent runs: `git worktree lock --reason "gargantua agent running" "<path>"`. Unlock when it stops.
4. If the branch name already exists, add `-2`, `-3`… Git refuses to check out the same branch in two worktrees.

#### Step 3: setup, the same for both paths

This is the pattern Conductor, Superset and emdash all use: a small per-project config file with setup, run and teardown scripts.

- File: `<repo>/.gargantua/config.json` (committed, shared). Personal overrides go in `.gargantua/config.local.json` (git-ignored).
  ```json
  {
    "copy": [".env", ".env.local"],
    "setup": ["npm install"],
    "run": "npm run dev -- --port $GARGANTUA_PORT",
    "teardown": []
  }
  ```
- After the worktree is created:
  1. **Copy** each `copy` file from the main checkout. Worktrees only contain tracked files, so `.env` is missing otherwise. Copy, don't symlink: symlinks on Windows need admin rights or Developer Mode.
  2. Run the `setup` commands **inside the worktree**, with these environment variables:
     - `GARGANTUA_ROOT_PATH` (main checkout)
     - `GARGANTUA_WORKSPACE_PATH`
     - `GARGANTUA_AGENT_NAME`
     - `GARGANTUA_PORT`: the first of a block of **10 ports** reserved for this agent, starting at 41000 + 10 × slot
  3. Stream setup output to a collapsible "Setting up…" card. The agent starts only after setup succeeds. On failure, show the log and a **[Retry setup]** button.
- If there's no config file, offer a **[Create setup file]** button that suggests contents based on the project (for example `npm install` when there's a `package-lock.json`). Never run unknown scripts without the user seeing them once.
- Tip in the UI: with more than 2–3 agents, suggest pnpm (one shared package store) to save disk space and install time.
- Soft limit: warn when starting more than **4** agents with worktrees in the same project.

#### Step 4: diff, merge and cleanup (the same for both paths)

- **Show changes:** `git diff <baseCommit>...HEAD` plus uncommitted changes (`git status --porcelain`, `git diff`), shown as file cards.
- **Merge into <base>:** only when the main checkout has no uncommitted changes. Run `git merge --no-ff <branch>` in the main checkout. On conflict, run `git merge --abort` and show **[Ask agent to rebase]**, which sends the agent "Rebase your branch on <base> and fix conflicts". Never force anything.
- **Delete copy:**
  1. Stop the agent and any `run` process, killing the whole process tree (`taskkill /T /F`).
  2. Run the `teardown` commands, then unlock.
  3. Run `git worktree remove "<path>"`. If there are uncommitted changes, ask first, then use `--force`.
  4. On Windows `EBUSY` or `EPERM` (file still locked by antivirus or an editor), retry 3 times with growing delays. If it still fails, tell the user which folder to close.
  5. Run `git worktree prune`. Ask before deleting the branch, and never delete an unmerged branch without confirmation.
- **On app start:** run `git worktree list --porcelain` for each project. Mark agents whose worktree is gone as "copy missing", and show worktrees Gargantua didn't create (for example made by the Claude CLI directly) as importable.
- **Auto-clean:** when an agent finishes with **no** changes and no new commits, remove its worktree automatically (Claude Code does the same). If it has changes, keep it.

#### Requirements and Windows setup

- If the project isn't a git repo, or has no commits, show a clear message with a **[Make first commit]** button. Never run git commands that change history without a click from the user.
- On first use, per repo: `git config core.longpaths true`. If a path is still too long, show how to enable Windows long paths (Group Policy → System → Filesystem → *Enable Win32 long paths*). The app never changes system settings itself.
- Run all git commands with `execFile('git', [...args], { cwd })`. Never build shell strings, and quote nothing by hand.

### Claude adapter

- Use the **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) in the main process, or better, in an Electron `utilityProcess` so the UI stays responsive.
- Point it at the user's installed CLI (`C:\Users\FISTON\.local\bin\claude.exe`, found at runtime with `where claude`), so it uses **their own login**. **Never read, store or ask for credentials or API keys.** Check the current option name for setting the executable path in the SDK docs.
- Run each agent with `cwd` = its worktree (or the project folder), with its role text appended to the system prompt.
- Resume with the SDK's resume option and the stored Claude session ID.
- Permissions: use the SDK's `canUseTool` callback. It sends a `permission_request` event to the renderer and waits for Allow or Deny. The default permission mode is never "bypass".
- Map SDK messages to one shared event type in `src/shared/events.ts`:
  ```ts
  type AgentEvent = {
    agentId: string; seq: number; ts: number;
    type: 'status' | 'message_delta' | 'message' | 'tool_call' | 'tool_result'
        | 'permission_request' | 'usage' | 'error' | 'ended';
    payload: unknown; // narrow per type
  };
  type AgentStatus = 'starting' | 'working' | 'waiting' | 'done' | 'error' | 'stopped';
  ```
- Usage: read token counts and `total_cost_usd` from result messages. Label cost "API-equivalent" because the user is on a subscription.
- When an agent switches to `waiting`, send a real Windows notification (Electron `Notification`). Clicking it focuses that agent's tab.
- Stopping an agent must kill its whole process tree (`taskkill /T /F` on Windows).

### Detecting existing agents in a project

When a project is opened:

- read `.claude/agents/*.md` (Claude Code subagent definitions) and list them as available roles
- find past Claude sessions for that folder under `%USERPROFILE%\.claude\projects\<encoded-path>\*.jsonl` and list them as resumable history. The folder name is the path with `:`, `\` and `/` replaced by `-`, for example `C--DEV-PROJECTS-KEVIN-Gargantua`. Check this against the real folder names.
- Agents created in the app write a role file to `.claude/agents/<slug>.md`, so they also work from the plain CLI.

### Storage

- Keep app data in one JSON file under `app.getPath('userData')`: projects, environments, agents (id, name, role, provider, model, cwd, worktree, Claude session ID) and daily usage totals. Write atomically. **No native modules in the first version.**
- Transcripts stay in Claude's own files. Don't copy them.

**Done when:** I can add a project, create 2 Claude agents in separate worktrees, chat with both, approve a permission request from a card, switch tabs while they work, get a notification when one waits, and see the token counter go up. After restarting the app, the agents are still there and can be resumed.

## Not in the first version

Codex, Gemini, Cursor or OpenCode adapters · usage dashboard charts · raw terminal tab · voice control · auto-update and code signing. Design the adapter interface so Codex can be added next without touching the UI:

```ts
interface AgentAdapter {
  id: 'claude' | 'codex' | 'gemini' | 'cursor' | 'opencode';
  detect(): Promise<{ installed: boolean; version?: string; path?: string }>;
  start(opts: { agentId: string; cwd: string; role?: string; model?: string; resumeId?: string }): AgentHandle;
}
interface AgentHandle {
  send(text: string): void;
  respondPermission(requestId: string, allow: boolean, always?: boolean): void;
  stop(): Promise<void>;
  onEvent(cb: (e: AgentEvent) => void): () => void;
}
```

## General

- Windows first: use `path.join`, avoid shell strings, send prompts through the SDK or stdin, never as command-line arguments.
- Don't commit or push unless I ask. No AI attribution lines in commit messages.
- At the end of each phase, list the libraries you added and why, in one line each.
