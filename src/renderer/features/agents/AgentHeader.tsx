import { useEffect, useState } from 'react';
import { Check, Cpu, FileDiff, GitBranch, GitMerge, History, Maximize2, MoreHorizontal, Plus, RotateCcw, ShieldCheck, Square, SquareTerminal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { DiffView } from '@/components/DiffView';
import { patchFiles } from '@/lib/diff';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { Changes, PastSession, PermissionMode } from '../../../shared/model';
import { MODES } from '../shell/SettingsDialog';
import type { Agent } from '../../model';
import { errMsg, useApp, useModelName, useProject } from '../../state';
import { SkillIcon, StatusDot, statusLabel, useWorkTime } from './bits';
import { SkillsDialog } from './SkillsDialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatDuration } from '../../../shared/workTime';

/** Active working time of this session; computed from timestamps so a throttled window can't drift. */
function WorkTimer({ agent }: { agent: Agent }) {
  const { turn, total } = useWorkTime(agent);
  const start = agent.turnStartedAt;
  if (!total) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">· {formatDuration(total)}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="grid gap-0.5 text-xs">
        {start && <span>This turn: {formatDuration(turn)}</span>}
        <span>Session working time: {formatDuration(total)}</span>
        {agent.sessionStartedAt && <span>Session started {new Date(agent.sessionStartedAt).toLocaleString()}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

function ChangesDialog({ agent, changes, onClose }: { agent: Agent; changes: Changes | null; onClose: () => void }) {
  return (
    <Dialog open={!!changes} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Changes by {agent.name}</DialogTitle>
          <DialogDescription>
            {changes?.files.length ?? 0} file(s), {changes?.commits ?? 0} commit(s) on {agent.worktree?.branch} since {agent.worktree?.base}
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh]">
          <ul className="mb-3 space-y-1 text-sm">
            {changes?.files.map((f) => (
              <li key={f.path} className="flex gap-2 font-mono text-xs">
                <span className="w-6 text-muted-foreground">{f.status}</span>
                {f.path}
              </li>
            ))}
          </ul>
          {changes?.diff ? (
            <div className="space-y-2">
              {patchFiles(changes.diff).map((f) => (
                <DiffView key={f.path} path={f.path} rows={f.rows} binary={f.binary} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

function DeleteCopyDialog({ agent, open, onClose }: { agent: Agent; open: boolean; onClose: () => void }) {
  const project = useProject();
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [confirmForce, setConfirmForce] = useState<string | null>(null);
  const run = async (force: boolean) => {
    const r = await window.gargantua.deleteCopy(project.id, agent.id, { force, deleteBranch });
    if (r.ok) {
      toast.success(`Deleted ${agent.name}'s copy`);
      setConfirmForce(null);
      onClose();
    } else if (r.reason === 'uncommitted' || r.reason === 'unmerged') setConfirmForce(r.message);
    else toast.error(r.message);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && (setConfirmForce(null), onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {agent.name}'s copy?</DialogTitle>
          <DialogDescription>
            Stops the agent, runs teardown, then removes the folder {agent.worktree?.path}. The agent stays in the list and works in the main folder after this.
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={deleteBranch} onCheckedChange={(v) => setDeleteBranch(v === true)} /> Also delete branch {agent.worktree?.branch}
        </label>
        {confirmForce && <p className="rounded-md border border-destructive/30 px-3 py-2 text-sm text-destructive">{confirmForce}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {confirmForce ? (
            <Button variant="destructive" onClick={() => run(true)}>Delete anyway</Button>
          ) : (
            <Button variant="destructive" onClick={() => run(false)}>Delete copy</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AgentHeader({ agent, onMaximise }: { agent: Agent; onMaximise?: () => void }) {
  const { actions, providers } = useApp();
  const modelName = useModelName();
  const project = useProject();
  const [changes, setChanges] = useState<Changes | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [toTerminal, setToTerminal] = useState(false);
  const wt = agent.worktree;

  const openInTerminal = async () => {
    try {
      const r = await window.gargantua.openInTerminal(agent.id);
      if (r.ok) toast(`${agent.name} continues in your terminal`, { description: 'Send a message here to bring it back.' });
      else
        toast('No terminal found', {
          description: `Run this in ${agent.cwd}: ${r.command}`,
          duration: 30_000,
          action: { label: 'Copy', onClick: () => void navigator.clipboard.writeText(r.command) },
        });
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const merge = async () => {
    const r = await window.gargantua.merge(project.id, agent.id).catch((e) => ({ ok: false as const, reason: 'error' as const, message: errMsg(e) }));
    if (r.ok) return toast.success(`Merged ${wt?.branch} into ${wt?.base}`);
    toast.error(r.message, {
      action:
        r.reason === 'conflict' && wt
          ? { label: 'Ask agent to rebase', onClick: () => actions.sendMessage(agent.id, `Rebase your branch on ${wt.base} and fix conflicts.`) }
          : undefined,
    });
  };

  return (
    <header className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-sm">
      <StatusDot status={agent.status} />
      <span className="truncate font-medium">{agent.name}</span>
      <span className="truncate text-xs text-muted-foreground">{statusLabel(agent.status)}</span>
      <WorkTimer agent={agent} />
      {wt && (
        <span className="hidden items-center gap-1 truncate text-xs text-muted-foreground md:flex" title={wt.path}>
          <GitBranch className="size-3" /> {wt.missing ? 'copy missing' : wt.branch}
        </span>
      )}
      <div className="ml-auto flex items-center gap-0.5">
        {agent.status !== 'stopped' && agent.status !== 'error' && (
          // Ends the agent's process and every tool it started, not just the current turn.
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={() => actions.stopAgent(agent.id)}
                aria-label={`Stop ${agent.name}`}
                className="mr-1 flex h-6 items-center gap-1.5 rounded-full bg-destructive px-2.5 text-xs font-medium text-white transition-colors hover:bg-destructive/85 focus-visible:ring-2 focus-visible:ring-destructive/40 focus-visible:outline-none motion-reduce:transition-none"
              >
                <span className="size-2 rounded-[2px] bg-current" aria-hidden /> Stop
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end">Stop this agent now</TooltipContent>
          </Tooltip>
        )}
        <SessionPicker agent={agent} />
        {agent.provider === 'claude' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={() => (agent.status === 'working' || agent.status === 'waiting' ? setToTerminal(true) : void openInTerminal())}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                aria-label={`Continue ${agent.name} in a terminal`}
              >
                <SquareTerminal className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end">Continue in terminal</TooltipContent>
          </Tooltip>
        )}
        <ConfirmDialog
          open={toTerminal}
          title={`Stop ${agent.name}'s turn?`}
          description="It is still working. Continuing in a terminal stops the current turn first; the conversation is kept."
          action="Stop and open terminal"
          onConfirm={() => void openInTerminal()}
          onClose={() => setToTerminal(false)}
        />
        {onMaximise && (
          <button onClick={onMaximise} className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label={`Maximise ${agent.name}`}>
            <Maximize2 className="size-3.5" />
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label={`${agent.name} actions`}>
              <MoreHorizontal className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {agent.status === 'stopped' || agent.status === 'error' ? (
              <DropdownMenuItem onSelect={() => actions.restartAgent(agent.id)}><RotateCcw /> Start</DropdownMenuItem>
            ) : (
              <DropdownMenuItem variant="destructive" onSelect={() => actions.stopAgent(agent.id)}><Square className="fill-current" /> Stop</DropdownMenuItem>
            )}
            {agent.provider === 'claude' && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <ShieldCheck /> Permissions: {MODES.find((m) => m.id === agent.permissionMode)?.label.split(' (')[0]}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup
                    value={agent.permissionMode}
                    onValueChange={(v) => void window.gargantua.setPermissionMode(agent.id, v as PermissionMode).catch((e) => toast.error(errMsg(e)))}
                  >
                    {MODES.map((m) => (
                      <DropdownMenuRadioItem key={m.id} value={m.id}>{m.label}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Cpu /> Model: {modelName(agent.model)}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={agent.model} onValueChange={(model) => actions.editAgent(agent.id, { model })}>
                  {(providers.find((p) => p.id === agent.provider)?.models ?? ['default']).map((m) => (
                    <DropdownMenuRadioItem key={m} value={m}>{modelName(m)}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {/* Skill filter and ponytail are Claude Agent SDK / Claude plugin features. */}
            {agent.provider === 'claude' && (
              <DropdownMenuItem onSelect={() => setSkillsOpen(true)}>
                <SkillIcon /> Skills{agent.skills?.length ? ` (${agent.skills.length})` : ''}…
              </DropdownMenuItem>
            )}
            {wt && !wt.missing && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => window.gargantua.changes(agent.id).then(setChanges).catch((e) => toast.error(errMsg(e)))}
                >
                  <FileDiff /> Show changes
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={merge}><GitMerge /> Merge into {wt.base}</DropdownMenuItem>
              </>
            )}
            {wt && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}><Trash2 /> Delete copy</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ChangesDialog agent={agent} changes={changes} onClose={() => setChanges(null)} />
      <SkillsDialog agent={agent} open={skillsOpen} onClose={() => setSkillsOpen(false)} />
      {wt && <DeleteCopyDialog agent={agent} open={deleting} onClose={() => setDeleting(false)} />}
    </header>
  );
}

const WHERE: Record<string, string> = { cli: 'Terminal', 'sdk-ts': 'Argus', 'claude-vscode': 'VS Code', 'claude-desktop': 'Desktop' };
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The Claude sessions this agent ran, from the terminal or from Gargantua. Pick one to continue it here. */
function SessionPicker({ agent }: { agent: Agent }) {
  const { actions } = useApp();
  const [list, setList] = useState<PastSession[] | null>(null);
  const current = list?.find((x) => x.id === agent.claudeSessionId);
  return (
    <DropdownMenu onOpenChange={(o) => o && window.gargantua.agentSessions(agent.id).then(setList).catch(() => setList([]))}>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Sessions">
          <History className="size-3.5" />
          <span className="hidden lg:inline">{agent.claudeSessionId ? (current ? WHERE[current.entry ?? ''] ?? 'Session' : 'Session') : 'New session'}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuItem onSelect={() => actions.useSession(agent.id, null)}>
          <Plus /> New session
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {!list && <DropdownMenuItem disabled>Loading…</DropdownMenuItem>}
        {list?.length === 0 && <DropdownMenuItem disabled>No sessions yet{agent.claudeAgent ? ` for --agent ${agent.claudeAgent}` : ''}</DropdownMenuItem>}
        {list?.map((x) => (
          <DropdownMenuItem key={x.id} onSelect={() => x.id !== agent.claudeSessionId && actions.useSession(agent.id, x.id)} className="items-start">
            <Check className={x.id === agent.claudeSessionId ? 'mt-0.5' : 'invisible'} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{x.title}</span>
              <span className="text-xs text-muted-foreground">
                {WHERE[x.entry ?? ''] ?? x.entry ?? 'Unknown'} · {when(x.mtime)}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
