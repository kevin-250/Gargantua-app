import { useEffect, useState, type ReactNode } from 'react';
import { Bot, ChevronRight, CircleCheck, FolderIcon, Loader2, MessagesSquare, MoreHorizontal } from 'lucide-react';
import { formatDuration } from '../../../shared/workTime';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { Agent, Project } from '../../model';
import { isSupervisor, runsOf, useApp } from '../../state';
import { ProviderLogo, StatusDot, useWorkTime } from '../agents/bits';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DotAvatar } from '@/components/dot-avatar';
import { EditAgentDialog } from '../agents/EditAgentDialog';
import { RenameDialog } from '../agents/RenameDialog';

/** A folder in the tree: the agents that live there and its subfolders (e.g. GENISYS → my-app). */
type Node = { name: string; path: string; agents: Agent[]; folders: Node[] };

function buildTree(project: Project): Node {
  const root: Node = { name: project.name, path: project.path, agents: [], folders: [] };
  const sep = project.path.includes('\\') ? '\\' : '/'; // the OS's own separator, as found in the workspace path
  for (const a of project.agents) {
    const rel = a.home ? a.home.slice(project.path.length).replace(/^[\\/]+/, '') : '';
    let node = root;
    for (const part of rel.split(/[\\/]/).filter(Boolean)) {
      let next = node.folders.find((f) => f.name === part);
      if (!next) node.folders.push((next = { name: part, path: `${node.path}${sep}${part}`, agents: [], folders: [] }));
      node = next;
    }
    node.agents.push(a);
  }
  // Supervisor first, then the rest in their saved order.
  const sort = (n: Node) => {
    n.agents.sort((x, y) => Number(isSupervisor(y)) - Number(isSupervisor(x)));
    n.folders.forEach(sort);
  };
  sort(root);
  return root;
}

const rowActions = 'absolute top-1/2 right-1 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:bg-sidebar-accent focus-visible:opacity-100 data-[state=open]:opacity-100';

function AgentLeaf({ agent, project }: { agent: Agent; project: Project }) {
  // Working as a subagent inside another agent's session counts as working.
  const subRunning = runsOf(project, agent).some((r) => r.run.state === 'running');
  const { activeAgentId, bell, project: current, actions } = useApp();
  // Its newest unread notification, so the sidebar says what it wants without opening the bell.
  const note = bell.find((b) => b.agentId === agent.id && !b.read);
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [withFile, setWithFile] = useState(true);
  const fileSlug = agent.managedFile ?? agent.claudeAgent;
  const madeHere = !isSupervisor(agent) && !agent.claudeAgent;
  const active = current?.id === project.id && activeAgentId === agent.id;
  return (
    <div className="group/row relative">
      <Button
        variant="ghost"
        size="sm"
        className={cn('w-full justify-start gap-2 pr-7 font-normal', active && 'bg-sidebar-accent font-medium')}
        onClick={() => actions.openAgent(agent.id, project.id)}
        title={agent.home ?? project.path}
      >
        {/* agent first, then where it runs: provider logo + model, then status */}
        {isSupervisor(agent) ? <MessagesSquare className="text-muted-foreground" /> : <Bot className="text-muted-foreground" />}
        <span className="truncate">{agent.name}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <ProviderLogo provider={agent.provider} className="size-3" />
          <span className="text-[10px] text-muted-foreground">{agent.model}</span>
          <AgentState agent={agent} busy={subRunning || agent.status === 'working' || agent.status === 'starting'} />
        </span>
      </Button>
      {note && <p className="truncate pr-2 pb-1 pl-8 text-[11px] leading-4 text-muted-foreground">{note.text}</p>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={rowActions} aria-label={`${agent.name} options`}>
            <MoreHorizontal className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start">
          {/* Agents made here: edit everything in their file. Imported (.md of the user's) and supervisors: rename only. */}
          {madeHere ? (
            <DropdownMenuItem onSelect={() => setEditing(true)}>Edit…</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => actions.restartAgent(agent.id)}>Restart</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameDialog open={renaming} title="Rename agent" value={agent.name} onClose={() => setRenaming(false)} onSave={(v) => actions.renameAgent(agent.id, v)} />
      {madeHere && <EditAgentDialog agent={agent} open={editing} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={deleting}
        title={`Delete ${agent.name}?`}
        description={`Removes it from Argus.${agent.worktree ? ' Its separate copy is deleted if it has no unsaved work.' : ''} Its past Claude sessions stay on disk.`}
        action="Delete agent"
        onConfirm={() => actions.deleteAgent(agent.id, !!fileSlug && withFile)}
        onClose={() => setDeleting(false)}
      >
        {fileSlug && (
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={withFile} onCheckedChange={(v) => setWithFile(v === true)} />
            <span>
              Also delete <code className="font-mono text-xs">.claude/agents/{fileSlug}.md</code>
              <span className="block text-xs text-muted-foreground">Moved to the Recycle Bin, so `claude --agent {fileSlug}` stops working too.</span>
            </span>
          </label>
        )}
      </ConfirmDialog>
      <AgentRuns agent={agent} project={project} />
    </div>
  );
}

/** Spinner + working time while busy, a green check when done, the status dot otherwise. */
function AgentState({ agent, busy }: { agent: Agent; busy: boolean }) {
  const { total } = useWorkTime(agent);
  if (busy)
    return (
      <>
        <Loader2 className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Working" />
        {total > 0 && <span className="text-[10px] tabular-nums text-muted-foreground">{formatDuration(total)}</span>}
      </>
    );
  if (agent.status === 'done') return <CircleCheck className="size-3.5 text-emerald-500" aria-label="Done" />;
  return <StatusDot status={agent.status} />;
}

/** Subagent runs this agent's session started (newest first), like the terminal's subagent list. */
function AgentRuns({ agent, project }: { agent: Agent; project: Project }) {
  const { openRun, actions } = useApp();
  // Runs of an agent that exists in this workspace are shown under that agent (its own row), not here.
  const named = new Set(project.agents.map((a) => a.claudeAgent ?? a.name));
  const runs = Object.values(agent.runs ?? {}).filter((r) => !named.has(r.agentType)).reverse().slice(0, 6);
  if (!runs.length) return null;
  return (
    <div className="ml-4 flex flex-col border-l pl-1">
      {runs.map((r) => (
        <Button
          key={r.id}
          variant="ghost"
          size="sm"
          className={cn('h-7 w-full justify-start gap-1.5 text-xs font-normal text-muted-foreground', openRun?.runId === r.id && 'bg-sidebar-accent text-foreground')}
          onClick={() => actions.openRun(agent.id, r.id)}
          title={r.description}
        >
          <Bot className="size-3.5 text-brand" />
          <span className="shrink-0 text-foreground">{r.agentType}</span>
          <span className="truncate">{r.description}</span>
          {r.state === 'running' && <Loader2 className="ml-auto size-3 animate-spin motion-reduce:animate-none" />}
        </Button>
      ))}
    </div>
  );
}

function FolderNode({
  node,
  project,
  icon,
  onOpen,
  actions,
  defaultOpen = true,
}: {
  node: Node;
  project: Project;
  icon?: ReactNode;
  onOpen?: () => void;
  actions?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Selecting a workspace (from anywhere) opens it; others keep whatever the user left them at.
  useEffect(() => { if (defaultOpen) setOpen(true); }, [defaultOpen]);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/collapsible">
      <div className="group/row relative">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className={cn('w-full justify-start gap-1.5', actions ? 'pr-14' : 'pr-7')} title={node.path} onClick={onOpen}>
            <ChevronRight className="transition-transform duration-150 ease-smooth group-data-[state=open]/collapsible:rotate-90 motion-reduce:transition-none" />
            {icon ?? <FolderIcon className="text-muted-foreground" />}
            <span className="truncate">{node.name}</span>
          </Button>
        </CollapsibleTrigger>
        {actions}
      </div>
      <CollapsibleContent>
        <div className="ml-4 flex flex-col">
          {node.agents.map((a) => (
            <AgentLeaf key={a.id} agent={a} project={project} />
          ))}
          {node.folders.map((f) => (
            <FolderNode key={f.path} node={f} project={project} />
          ))}
          {!node.agents.length && !node.folders.length && <p className="px-2 py-1 text-xs text-muted-foreground">No agents yet</p>}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The Workspaces list as a file tree: workspace → subfolders where agents live → agents. */
export function WorkspaceTree({ menu }: { menu: (p: Project) => ReactNode }) {
  const { projects, project: current, actions } = useApp();
  return (
    <div className="flex flex-col">
      {projects.map((p) => (
        <FolderNode
          key={p.id}
          node={buildTree(p)}
          project={p}
          icon={p.avatar === undefined ? undefined : <DotAvatar index={p.avatar} className="size-5" />}
          defaultOpen={p.id === current?.id}
          onOpen={() => actions.selectProject(p.id)}
          actions={menu(p)}
        />
      ))}
    </div>
  );
}
