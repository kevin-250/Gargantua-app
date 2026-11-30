import { Fragment, useState } from 'react';
import { BarChart3, Columns3, LayoutGrid, MessagesSquare, PanelTop, Plus, Rows3, X } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { Environment, GroupColor, ViewMode } from '../../model';
import { useApp, useProject } from '../../state';
import { formatTokens, GROUP_COLORS, ProviderLogo, StatusDot } from './bits';
import { isSupervisor } from '../../state';
import { RenameDialog } from './RenameDialog';

export const VIEWS: { id: ViewMode; label: string; icon: typeof PanelTop }[] = [
  { id: 'tabs', label: 'Tabs', icon: PanelTop },
  { id: 'columns', label: 'Side by side', icon: Columns3 },
  { id: 'grid', label: 'Grid', icon: LayoutGrid },
  { id: 'focus', label: 'Focus + strip', icon: Rows3 },
];

function GroupChip({ env }: { env: Environment }) {
  const { attention, actions } = useApp();
  const project = useProject();
  // A collapsed group hides its tabs: the chip glows for them, needs-input/error before finished.
  const kinds = env.collapsed ? project.agents.filter((a) => a.envId === env.id).map((a) => attention[a.id]) : [];
  const glow = kinds.find((k) => k && k !== 'finished') ?? kinds.find(Boolean);
  const [renaming, setRenaming] = useState(false);
  return (
    <>
      <Tooltip>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <TooltipTrigger asChild>
              <button
                onClick={() => actions.toggleGroup(env.id)}
                className={cn(
                  'relative mx-1 mb-1.5 h-6 shrink-0 self-end rounded-md px-2 text-xs font-medium transition-[background-color,opacity] duration-150 ease-smooth hover:opacity-80 motion-reduce:transition-none',
                  GROUP_COLORS[env.color].chip,
                )}
                aria-expanded={!env.collapsed}
                data-attention={glow}
              >
                {env.name}
              </button>
            </TooltipTrigger>
          </ContextMenuTrigger>
          <TooltipContent side="bottom">{env.collapsed ? 'Expand group' : 'Collapse group'}</TooltipContent>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => setRenaming(true)}>Rename group</ContextMenuItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger>Colour</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {(Object.keys(GROUP_COLORS) as GroupColor[]).map((c) => (
                  <ContextMenuItem key={c} onSelect={() => actions.recolorGroup(env.id, c)}>
                    <span className={cn('size-2.5 rounded-full', GROUP_COLORS[c].dot)} />
                    <span className="capitalize">{c}</span>
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem onSelect={() => actions.toggleGroup(env.id)}>{env.collapsed ? 'Expand' : 'Collapse'}</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => actions.ungroup(env.id)}>Ungroup</ContextMenuItem>
            <ContextMenuItem variant="destructive" onSelect={() => actions.closeGroup(env.id)}>
              Close group
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </Tooltip>
      <RenameDialog open={renaming} title="Rename group" value={env.name} onClose={() => setRenaming(false)} onSave={(v) => actions.renameGroup(env.id, v)} />
    </>
  );
}

export function AgentTabs() {
  const { activeAgentId, attention, actions } = useApp();
  const project = useProject();
  const [dragId, setDragId] = useState<string | null>(null);
  const envOf = (id?: string) => project.environments.find((e) => e.id === id);
  const visible = project.tabs.filter((id) => !envOf(project.agents.find((a) => a.id === id)?.envId)?.collapsed);

  return (
    <div className="flex h-10 shrink-0 items-end border-b border-border/60 bg-tabstrip pr-2 pl-3">
      <div className="flex min-w-0 flex-1 items-end overflow-x-auto" role="tablist" aria-label="Agents">
        {project.tabs.map((id, i) => {
          const agent = project.agents.find((a) => a.id === id);
          if (!agent) return null;
          const env = envOf(agent.envId);
          const prevEnv = i > 0 ? project.agents.find((a) => a.id === project.tabs[i - 1])?.envId : undefined;
          const startsRun = env && (i === 0 || prevEnv !== env.id);
          const active = id === activeAgentId;
          const afterActive = visible[visible.indexOf(id) - 1] === activeAgentId;
          return (
            <Fragment key={id}>
              {startsRun && <GroupChip env={env} />}
              {!env?.collapsed && (
                <Tooltip delayDuration={500}>
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                    <TooltipTrigger asChild>
                    <div
                      role="tab"
                      aria-selected={active}
                      data-attention={attention[id]}
                      tabIndex={0}
                      draggable
                      onDragStart={() => setDragId(id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => dragId && dragId !== id && actions.moveTab(dragId, id)}
                      onDragEnd={() => setDragId(null)}
                      onClick={() => actions.setActiveAgentId(id)}
                      onKeyDown={(e) => e.key === 'Enter' && actions.setActiveAgentId(id)}
                      className={cn(
                        'group relative flex h-8.5 w-44 min-w-24 shrink cursor-default items-center gap-2 pr-1.5 pl-3 text-[13px] outline-none select-none',
                        active
                          ? 'chrome-tab-active z-10 text-foreground'
                          : 'text-foreground/70 hover-only:hover:text-foreground',
                        // separator between inactive tabs
                        !active && !afterActive && 'before:absolute before:top-2.5 before:left-0 before:h-3.5 before:w-px before:bg-foreground/20',
                        dragId === id && 'opacity-50',
                      )}
                    >
                      {!active && (
                        <span className="pointer-events-none absolute inset-x-1 top-1 bottom-1 rounded-md transition-[background-color] duration-150 ease-smooth group-hover:bg-background/70 motion-reduce:transition-none" />
                      )}
                      {env && <span className={cn('absolute inset-x-2 rounded-full', active ? 'top-0 h-0.5' : 'bottom-0 h-0.5', GROUP_COLORS[env.color].line)} />}
                      {isSupervisor(agent) ? <MessagesSquare className="relative size-3.5 text-muted-foreground" /> : <StatusDot status={agent.status} className="relative" />}
                      <span className="relative min-w-0 flex-1 truncate">{agent.name}</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          actions.closeTab(id);
                        }}
                        className={cn(
                          'relative rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground',
                          !active && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                        )}
                        aria-label={`Close ${agent.name}`}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                    </TooltipTrigger>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>Add to group</ContextMenuSubTrigger>
                      <ContextMenuSubContent>
                        {project.environments.map((e) => (
                          <ContextMenuItem key={e.id} onSelect={() => actions.setAgentGroup(id, e.id)}>
                            <span className={cn('size-2.5 rounded-full', GROUP_COLORS[e.color].dot)} /> {e.name}
                          </ContextMenuItem>
                        ))}
                      </ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuItem onSelect={() => actions.newGroup(id)}>New group</ContextMenuItem>
                    {env && <ContextMenuItem onSelect={() => actions.setAgentGroup(id, undefined)}>Remove from group</ContextMenuItem>}
                    <ContextMenuSeparator />
                    <ContextMenuItem onSelect={() => actions.closeTab(id)}>Close tab</ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
                <TooltipContent side="bottom" className="grid gap-0.5 text-xs">
                  <span className="flex items-center gap-1.5 font-medium"><ProviderLogo provider={agent.provider} className="size-3" /> {agent.name}</span>
                  <span>Model: {agent.model}</span>
                  <span>Tokens: {formatTokens(agent.tokens)}{agent.costUsd ? ` · $${agent.costUsd.toFixed(2)} API-equivalent` : ''}</span>
                  {agent.worktree && <span>Branch: {agent.worktree.branch}</span>}
                  {agent.home && <span>Folder: {agent.home.slice(project.path.length).replace(/^[\\/]+/, '') || agent.home}</span>}
                </TooltipContent>
                </Tooltip>
              )}
            </Fragment>
          );
        })}
        <button
          onClick={() => actions.setCreateOpen(true)}
          className="mb-1 ml-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background/60 hover:text-foreground"
          aria-label="New agent"
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => dragId && actions.moveTab(dragId, null)}
        >
          <Plus className="size-4" />
        </button>
      </div>
      <ToggleGroup
        type="single"
        value={project.view}
        onValueChange={(v) => v && actions.setView(v as ViewMode)}
        className="mb-1.5 shrink-0"
        aria-label="Layout"
      >
        {VIEWS.map((v) => (
          <Tooltip key={v.id}>
            <TooltipTrigger asChild>
              <ToggleGroupItem
                value={v.id}
                aria-label={v.label}
                className="size-7 rounded-md text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground"
              >
                <v.icon className="size-4" />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent side="bottom">{v.label}</TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => actions.setStats(project.id)}
            className="mb-1.5 ml-1 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background/60 hover:text-foreground"
            aria-label="Workspace usage"
          >
            <BarChart3 className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">Workspace usage</TooltipContent>
      </Tooltip>
    </div>
  );
}
