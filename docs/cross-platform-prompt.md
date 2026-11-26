# Task: make Gargantua run on macOS and Linux (keep Windows working)

## Context
Gargantua (`my-app/`) is an Electron + React app that manages CLI coding agents (Claude Code, Codex, Gemini, Cursor, OpenCode).
It was built and tested only on Windows. The UI and most main-process code are OS-neutral, but a set of
functions call Windows-only programs (`powershell.exe`, `taskkill`, `where`, `cmd.exe`) or Windows-only paths.
On macOS/Linux those calls fail, so process listing, stopping agents, finding CLIs, installing providers and
running setup commands break.

Goal: one codebase, one folder. Windows behavior must stay exactly as it is today.

## Rule before you change anything
Everything below is a **suggestion from an earlier analysis, not verified on a Mac or Linux machine**.
For each item:
1. Read the actual code it points to (and every caller of that function: grep for it).
2. Decide if the suggestion works as written. Check the output formats, argument quoting, and error handling the callers depend on.
3. If it works, do it. If it doesn't, or you find a simpler or more correct way, use your own approach and say why in one line.
4. If you find Windows-only code that is not listed here, handle it the same way.

Do not invent abstractions beyond what is needed. Do not break the existing tests (`npm test`, `npm run typecheck`).

## Known Windows-only spots (verify each)
| File | Problem | Suggested fix |
|---|---|---|
| `src/main/processes.ts` (`listProcesses`, `PS`, `QUERY`) | Lists processes with PowerShell `Get-CimInstance Win32_Process`, which returns JSON | On non-Windows, run `ps -axo pid=,ppid=,rss=,lstart=,comm=,args=` (check the flags on macOS vs Linux) and parse into the same `ProcRow` shape (`pid, ppid, name, exe, cmd, created, mem`). This is the only non-trivial new logic: add a test with sample `ps` output |
| `src/main/processes.ts` (`classify`, `TERMINALS`) | Matches names like `claude.exe`, `node.exe`, `cmd.exe`; checks paths with `\\` | Compare names with `.exe` stripped, normalize path separators, and add Unix terminal/shell names (`zsh`, `bash`, `Terminal`, `iTerm2`, …) |
| `src/main/processes.ts` (`taskkill`) | `taskkill /T /F /PID`; the "admin" reason is detected from Windows error text | On non-Windows, kill the process tree (`process.kill(-pid)` only works if the child was started as a group leader, so check how agents are spawned; otherwise kill children via `pkill -P` and then the pid). Map `EPERM` to the `'admin'` reason |
| `src/main/agents/claude.ts` (`killTree`, `detect`) | `taskkill`; `where claude` and a preference for `.exe` | Reuse the same kill as above; use `which claude` on non-Windows |
| `src/main/providers.ts` (`ps()`, `locate`, install, npm calls) | PowerShell installers (`irm … \| iex`, `?win32=true`), `cmd.exe` for npm and `.cmd` shims, `%APPDATA%` / `%LOCALAPPDATA%` paths | On non-Windows, use each provider's official `curl … \| sh` or npm install command (check the real install docs); call `npm` directly; search `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, and `npm prefix -g`/bin |
| `src/main/setup.ts`, `src/main/improve.ts` | Runs commands through `cmd.exe /d /s /c` | Use `/bin/sh -c` on non-Windows. Keep the `$GARGANTUA_PORT` replacement |
| `src/main/indexer.ts` (`startMenuApps`, `system32Exes`, `writePcSpecs`) | Start Menu `.lnk` files, `System32`, `statfs('C:\\')`; `roots()` may also assume Windows folders | Return `[]` for the app lists on non-Windows (a scanner for `/Applications` can come later); use `statfs(os.homedir())`; check `roots()` |
| `src/main/main.ts` (window) | `titleBarStyle: 'hidden'` + `titleBarOverlay` draws the Windows caption buttons | On macOS, use `trafficLightPosition` and add left padding to the custom title bar in `App.tsx`; on Linux, check whether the overlay works or fall back to a framed window |
| `src/renderer/features/shell/WorkspaceTree.tsx:25` | Builds paths with `\\` | Use the separator found in `project.path`, or `/` |
| `src/main/git.ts` and docs | Comments mention `%USERPROFILE%`; check that the actual code uses `os.homedir()` | Fix only if the code is wrong |
| `forge.config.js`, `package.json` | Squirrel (Windows) installer; `overrides` stubs only `claude-agent-sdk-win32-x64` | Add the darwin/linux SDK packages to the same override if they are pulled in; add `@electron-forge/maker-dmg` for macOS; keep deb/rpm (or AppImage) for Linux |
| `src/main/processes.test.ts`, `pathIndex.test.ts` | Windows-only fixtures | Keep them; add Unix fixtures for the new branches |

Suggested shape (verify it fits the codebase first): branch on `process.platform === 'win32'` inside each
existing function, with "Windows" and "everything else" as the two cases, so callers do not change. If several files
end up repeating the same helpers (find a program, run a shell command, kill a tree), move those into one
small module and import it from there.

## Out of scope for this task
- Code signing / notarization, CI, auto-update
- The landing page's OS-detecting download route (separate task)

## Done when
- `npm run typecheck` and `npm test` pass, including new tests for the `ps` parser and the Unix classify cases.
- Windows behavior is unchanged (same commands, same arguments).
- You report: what you changed per file, which suggestions you replaced with your own approach and why,
  and what you could not verify without a real macOS/Linux machine.
