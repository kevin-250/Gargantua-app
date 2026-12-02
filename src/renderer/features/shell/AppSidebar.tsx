import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useState } from 'react';
import {
  BarChart3,
  ChevronRight,
  Folder,
  FolderPlus,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  Search,
  Settings,
  SquarePen,
  Sun,
  MessagesSquare,
  FolderInput,
  History,
  GitBranch,
  X,
  Square,
  Power,
  ListTodo,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ProjectScan } from '../../../shared/model';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import type { ThemeMode } from '../../../shared/ipc';
import type { Agent, Project } from '../../model';
import { errMsg, isSupervisor, newId, useApp } from '../../state';
import type { ProviderId } from '../../../shared/events';
import { ProviderLogo, StatusDot } from '../agents/bits';
import { WorkspaceTree } from './WorkspaceTree';
import { NotificationBell } from './NotificationBell';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { MOD } from '@/lib/utils';

function WorkspaceMenu({ project }: { project: Project }) {
  const { actions, providers } = useApp();
  const [scan, setScan] = useState<ProjectScan | null>(null);
  const [removing, setRemoving] = useState(false);
  const openTasks = (project.tasks ?? []).filter((t) => !t.done).length;
  const resume = async (sessionId: string, title: string) => {
    actions.selectProject(project.id);
    await actions.addAgents([
      { id: newId('a'), name: title.slice(0, 24) || 'Resumed', role: '', provider: 'claude', model: 'default', permissionMode: 'auto', cwd: project.path, claudeSessionId: sessionId },
    ]);
  };
  const importCopy = async (path: string, branch: string) => {
    const a = await window.gargantua.importWorktree(project.id, path, branch).catch((e) => (toast.error(errMsg(e)), null));
    if (a) actions.adoptAgent(project.id, a);
  };
  return (
    <>
    <ConfirmDialog
      open={removing}
      title={`Remove ${project.name}?`}
      description="Removes the workspace and its agents from Argus. Your files, .claude/agents and Claude sessions are not deleted."
      action="Remove workspace"
      onConfirm={() => actions.removeProject(project.id)}
      onClose={() => setRemoving(false)}
    />
    {/* This workspace's tasks, always visible. */}
    <button
      onClick={() => actions.setTasksOpen(project.id)}
      aria-label={`${project.name} tasks`}
      title="Tasks"
      className="absolute top-1/2 right-6 flex -translate-y-1/2 items-center gap-0.5 rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent"
    >
      {openTasks > 0 && <span className="text-[10px] tabular-nums">{openTasks}</span>}
      <ListTodo className="size-3.5" />
    </button>
    <DropdownMenu onOpenChange={(o) => o && window.gargantua.scanProject(project.path).then(setScan).catch(() => setScan(null))}>
      <DropdownMenuTrigger asChild>
        <button
          className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:bg-sidebar-accent focus-visible:opacity-100 data-[state=open]:opacity-100"
          aria-label={`${project.name} options`}
        >
          <MoreHorizontal className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-60">
        <DropdownMenuItem onSelect={() => { actions.selectProject(project.id); actions.setCreateOpen(true); }}>
          <SquarePen /> New agents
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            if (!(await actions.importRoles(project.id))) toast.info('No new agents in .claude/agents');
          }}
        >
          <FolderInput /> Import agents from .claude/agents
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><ProviderLogo provider={project.provider} className="size-3.5" /> Provider</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={project.provider ?? 'claude'} onValueChange={(v) => actions.setWorkspaceProvider(project.id, v as ProviderId)}>
              {providers.map((p) => (
                <DropdownMenuRadioItem key={p.id} value={p.id} disabled={!p.installed || !p.supported}>
                  <ProviderLogo provider={p.id} className="size-3.5" /> {p.label}
                  <DropdownMenuShortcut>{!p.installed ? 'not installed' : !p.supported ? 'soon' : ''}</DropdownMenuShortcut>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><History /> Resume past session</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-w-80">
            {!scan?.sessions.length && <DropdownMenuLabel className="font-normal text-muted-foreground">{scan ? 'No past sessions' : 'Loading…'}</DropdownMenuLabel>}
            {scan?.sessions.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => resume(s.id, s.title)}>
                <span className="truncate">{s.title}</span>
                <DropdownMenuShortcut>{new Date(s.mtime).toLocaleDateString()}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {!!scan?.importable.length && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger><GitBranch /> Import copy</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {scan.importable.map((w) => (
                <DropdownMenuItem key={w.path} onSelect={() => importCopy(w.path, w.branch)}>{w.branch}</DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
          <X /> Remove from list
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

function AccountMenu({ theme, setTheme }: { theme: ThemeMode; setTheme: (t: ThemeMode) => void }) {
  const { actions, projects } = useApp();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const working = projects.flatMap((p) => p.agents).filter((a) => a.status !== 'stopped' && a.status !== 'error').length;
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Tokens moved to the status bar; this is just the menu now. */}
        <SidebarMenuButton tooltip="Settings" className="data-[state=open]:bg-sidebar-accent">
          <Settings /> Settings
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
        <DropdownMenuLabel className="font-normal text-muted-foreground">Signed in with Claude Code</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => actions.setSettings('general')}>
          <Settings /> Settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.setStats('*')}>
          <BarChart3 /> Usage
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Sun /> Theme
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeMode)}>
              <DropdownMenuRadioItem value="system"><Monitor /> System</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light"><Sun /> Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark"><Moon /> Dark</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => actions.setSettings('shortcuts')}>
          <Keyboard /> Keyboard shortcuts
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setConfirmLogout(true)}>
          <LogOut /> Log out
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => setConfirmQuit(true)}>
          <Power /> Quit Argus
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={confirmLogout} onOpenChange={setConfirmLogout}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Log out of Claude Code?</DialogTitle>
          <DialogDescription>Stops all agents and runs “claude auth logout”. You sign in again the next time you use Claude Code.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirmLogout(false)}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={async () => {
              setConfirmLogout(false);
              const r = await window.gargantua.logout();
              (r.ok ? toast.success : toast.error)(r.message);
            }}
          >
            Log out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      open={confirmQuit}
      title="Quit Argus?"
      description={working ? `Stops ${working} running agent${working > 1 ? 's' : ''} and every command ${working > 1 ? 'they' : 'it'} started, then closes the app. Sessions are kept; you can resume them later.` : 'Closes the app. Sessions are kept; you can resume them later.'}
      action="Quit"
      onConfirm={() => void window.gargantua.quit()}
      onClose={() => setConfirmQuit(false)}
    />
    </>
  );
}

export function AppSidebar({ theme, setTheme }: { theme: ThemeMode; setTheme: (t: ThemeMode) => void }) {
  const { projects, project: current, actions } = useApp();

  const addWorkspace = () => actions.setAddOpen(true);
  const openTasks = projects.flatMap((p) => p.tasks ?? []).filter((t) => !t.done).length;
  // Running here: working, waiting, or done with its turn but still running a background subagent.
  const running = projects
    .flatMap((p) => p.agents)
    .filter((a) => ['starting', 'working', 'waiting'].includes(a.status) || (a.status !== 'stopped' && Object.values(a.runs ?? {}).some((r) => r.state === 'running'))).length;

  return (
    <Sidebar collapsible="icon">
      {/* The app name and logo live in the title bar. */}
      <SidebarHeader className="flex-row items-center justify-end">
        <SidebarTrigger className="text-muted-foreground" />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="New agents" onClick={() => actions.setCreateOpen(true)}>
                <SquarePen /> New agents
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip={`Search (${MOD}+K)`} onClick={() => actions.setPaletteOpen(true)}>
                <Search /> Search
                <kbd className="ml-auto text-[10px] text-muted-foreground">{MOD} K</kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="Add workspace" onClick={addWorkspace}>
                <FolderPlus /> Add workspace
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="Tasks" onClick={() => actions.setTasksOpen('*')}>
                <ListTodo /> Tasks
                {openTasks > 0 && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{openTasks}</span>}
              </SidebarMenuButton>
            </SidebarMenuItem>
            {running > 0 && (
              <SidebarMenuItem>
                <SidebarMenuButton tooltip="Stop all agents" onClick={() => void actions.stopAll()}>
                  <Square /> Stop all agents <span className="ml-auto text-xs text-muted-foreground tabular-nums">{running}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Workspaces</SidebarGroupLabel>
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarGroupAction onClick={addWorkspace} aria-label="Add workspace">
                <FolderPlus />
              </SidebarGroupAction>
            </TooltipTrigger>
            <TooltipContent side="right">Add workspace</TooltipContent>
          </Tooltip>
          <WorkspaceTree menu={(p) => <WorkspaceMenu project={p} />} />
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        {/* Notifications sit on their own just above the account. */}
        <SidebarMenu>
          <SidebarMenuItem>
            <NotificationBell />
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarMenu>
          <SidebarMenuItem>
            <AccountMenu theme={theme} setTheme={setTheme} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
