# Terminal parity: what the Claude Code terminal can do vs. the app

Checked by reading the code (Nov 30, 2026); no row was tried live. This pass added a live permission switch, queued messages, image paste, `@` file mentions and **Continue in terminal** (agent header, terminal icon). That button stops the app's SDK process and runs `claude --resume <session> [--agent <name>]` in the user's terminal. Rows marked *falls back* use that button.

| In the terminal | Result | Where |
|---|---|---|
| Accept, deny or always-allow a tool | **Works**: Deny, Always allow and Allow | `ChatView.tsx` PermissionCard |
| Answer a question | **Works**: single choice, multi-select and a typed "other" answer | `ChatView.tsx` question card |
| Approve or reject a plan | **Works**: the whole plan in a scroll box, with Approve plan / Keep planning | `ChatView.tsx` PlanCard |
| Stop the current turn (Esc) | **Works**: Stop interrupts the turn and the session stays alive | `PromptBox` → `interruptAgent` → `handle.interrupt()` |
| Change permission mode | **Added**: agent menu → Permissions switches the running session via the SDK's `setPermissionMode`, with no restart | `AgentHeader.tsx`, `manager.setPermissionMode` |
| Slash commands (clear, compact, model) | **Unverified, falls back**: the text goes to the SDK as a prompt. `/model` and `/clear` are terminal-only UI commands | `claude.ts` `send` |
| Mention files with @, paste images | **Added**: `@` opens a picker of the folder's files (`git ls-files`). Pasted images (PNG, JPEG, GIF, WebP; up to 5, 5 MB each) go to Claude as image blocks | `PromptBox.tsx`, `claude.ts` Inbox |
| Send a message while it works | **Added**: the message shows "Queued" until its turn starts | `manager.sendToAgent`, `model.ts` |
| Sign in again when the login expires | **Partly, falls back**: a 401 shows "login expired, run `claude` in a terminal". Continue in terminal now opens one | `claude.ts:158` |
| Trust-folder or other first-run prompts | **Not detected, falls back**: the SDK runs non-interactively and the app never sees these prompts | none |

## Still open
1. Slash commands are unverified: a menu for `/compact` and `/model` would need checking against the SDK.
2. `@path` is inserted as text. Claude reads the file itself; the SDK may not expand it the way the terminal does.
