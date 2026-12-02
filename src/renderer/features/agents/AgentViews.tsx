import { SkillsMenu } from './SkillPills';
import { useState } from 'react';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { cn } from '@/lib/utils';
import type { Agent } from '../../model';
import { runsOf, useApp, useProject } from '../../state';
import { ChatView } from '../chat/ChatView';
import { RunsList, RunView } from '../chat/RunView';
import { Bot, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PromptBox } from '../chat/PromptBox';
import { AgentHeader } from './AgentHeader';
import { GROUP_COLORS, StatusDot, statusLabel } from './bits';

/** Working on a turn: the send button becomes Stop. */
const isBusy = (a: Agent) => a.status === 'working' || a.status === 'starting' || a.status === 'waiting';

/** Same pane in every multi-agent layout: header, conversation, own prompt box. */
export function AgentPane({ agent, index }: { agent: Agent; index: number }) {
  const { activeAgentId, attention, settingsData, actions } = useApp();
  const project = useProject();
  const env = project.environments.find((e) => e.id === agent.envId);
  const active = agent.id === activeAgentId;
  // The message box shows on the focused pane only, unless the "every pane" setting is on.
  const showInput = active || !!settingsData?.paneInputs;
  return (
    <section
      onMouseDown={() => actions.setActiveAgentId(agent.id)}
      aria-label={agent.name}
      data-attention={attention[agent.id]}
      className={cn(
        'group/pane relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg border bg-background',
        active && 'border-foreground/25',
        agent.status === 'waiting' && 'border-amber-400',
      )}
    >
      {env && <div className={cn('h-0.5 shrink-0', GROUP_COLORS[env.color].line)} />}
      <AgentHeader
        agent={agent}
        onMaximise={() => {
          actions.setActiveAgentId(agent.id);
          actions.setView('tabs');
        }}
      />
      <AgentBody agent={agent} compact hideInput={!showInput} />
      {!showInput && (
        <Button
          size="icon-sm"
          variant="outline"
          aria-label={`Show message box for ${agent.name}`}
          className="absolute right-2 bottom-2 opacity-0 transition-opacity duration-150 group-hover/pane:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none"
          // mousedown already focused the pane; put the cursor in its message box once it renders
          onClick={(e) => {
            const pane = e.currentTarget.closest('section');
            requestAnimationFrame(() => pane?.querySelector('textarea')?.focus());
          }}
        >
          <MessageSquare />
        </Button>
      )}
    </section>
  );
}

/**
 * What an agent's tab shows: an open subagent run, its list of runs (when it only ran as a subagent, like
 * self-improver under supervisor), or its own chat with a bar linking to its runs.
 */
function AgentBody({ agent, compact, hideInput }: { agent: Agent; compact?: boolean; hideInput?: boolean }) {
  const { openRun, runsListFor, actions } = useApp();
  const project = useProject();
  const runs = runsOf(project, agent);
  // While another agent runs this one as a subagent (e.g. supervisor → self-improver), its tab shows that live run.
  const live = runs.find((r) => r.run.state === 'running');
  const [leftLive, setLeftLive] = useState<string | null>(null);
  if (openRun?.viewerId === agent.id) {
    const owner = project.agents.find((a) => a.id === openRun.ownerId);
    if (owner) return <RunView owner={owner} viewer={agent} runId={openRun.runId} compact={compact} />;
  }
  if (live && leftLive !== live.run.id && runsListFor !== agent.id)
    return <RunView owner={live.owner} viewer={agent} runId={live.run.id} compact={compact} onBack={() => setLeftLive(live.run.id)} />;
  const onlyRuns = runs.length > 0 && !agent.chat.length && !agent.claudeSessionId;
  const prompt = hideInput ? null : (
    <div className={compact ? 'shrink-0 p-2' : 'mx-auto w-full max-w-3xl shrink-0 px-6 pb-5'}>
      <PromptBox
        compact={compact}
        busy={isBusy(agent)}
        onStop={() => actions.interrupt(agent.id)}
        onSend={(t, images) => {
          actions.showRuns(null);
          void actions.sendMessage(agent.id, t, images);
        }}
        images={agent.provider === 'claude'}
        tools={agent.provider === 'claude' && <SkillsMenu agent={agent} />}
        listFiles={() => window.gargantua.listFiles(agent.id)}
        attach
        onTyping={() => void window.gargantua.warm(agent.id).catch(() => undefined)}
        placeholder={onlyRuns ? `Start ${agent.name} on its own…` : `Message ${agent.name}…`}
      />
    </div>
  );
  if (runsListFor === agent.id || onlyRuns)
    return (
      <>
        <RunsList agent={agent} runs={runs} />
        {prompt}
      </>
    );
  return (
    <>
      {runs.length > 0 && (
        <button
          onClick={() => actions.showRuns(agent.id)}
          className="flex shrink-0 items-center gap-2 border-b bg-secondary/40 px-4 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          <Bot className="size-3.5 text-brand" /> {runs.length} run{runs.length === 1 ? '' : 's'} as a subagent of other agents
        </button>
      )}
      <ChatView agent={agent} compact={compact} />
      {prompt}
    </>
  );
}

function StripTile({ agent }: { agent: Agent }) {
  const { attention, actions } = useApp();
  const last = [...agent.chat].reverse().find((c) => c.kind === 'user' || c.kind === 'assistant');
  return (
    <button
      onClick={() => actions.setActiveAgentId(agent.id)}
      data-attention={attention[agent.id]}
      className={cn(
        'flex h-full w-56 shrink-0 flex-col gap-1 rounded-lg border bg-background p-3 text-left transition-[background-color] duration-150 ease-smooth hover:bg-muted/50 motion-reduce:transition-none',
        agent.status === 'waiting' && 'border-amber-400',
      )}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        <StatusDot status={agent.status} /> {agent.name}
      </span>
      <span className="line-clamp-2 text-xs text-muted-foreground">
        {last && 'text' in last ? last.text : statusLabel(agent.status)}
      </span>
    </button>
  );
}

export function visibleAgents(agentsInTabs: Agent[], collapsed: Set<string>) {
  return agentsInTabs.filter((a) => !a.envId || !collapsed.has(a.envId));
}

export function AgentViews({ agents }: { agents: Agent[] }) {
  const { activeAgentId, actions } = useApp();
  const project = useProject();
  const active = agents.find((a) => a.id === activeAgentId) ?? agents[0];
  if (!active) return null;

  if (project.view === 'tabs') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <AgentHeader agent={active} />
        <AgentBody agent={active} />
      </div>
    );
  }

  if (project.view === 'columns') {
    const shown = agents.slice(0, 4);
    return (
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1 gap-1 p-2">
        {shown.map((a, i) => (
          <PanelWithHandle key={a.id} first={i === 0}>
            <AgentPane agent={a} index={i} />
          </PanelWithHandle>
        ))}
      </ResizablePanelGroup>
    );
  }

  if (project.view === 'grid') {
    const shown = agents.slice(0, 8);
    const cols = shown.length <= 4 ? 2 : shown.length <= 6 ? 3 : 4;
    const rows = Array.from({ length: Math.ceil(shown.length / cols) }, (_, r) => shown.slice(r * cols, r * cols + cols));
    return (
      <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1 gap-1 p-2">
        {rows.map((row, r) => (
          <PanelWithHandle key={r} first={r === 0}>
            <ResizablePanelGroup orientation="horizontal" className="gap-1">
              {row.map((a, c) => (
                <PanelWithHandle key={a.id} first={c === 0}>
                  <AgentPane agent={a} index={r * cols + c} />
                </PanelWithHandle>
              ))}
            </ResizablePanelGroup>
          </PanelWithHandle>
        ))}
      </ResizablePanelGroup>
    );
  }

  // focus + strip
  const rest = agents.filter((a) => a.id !== active.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="min-h-0 flex-1">
        <AgentPane agent={active} index={agents.indexOf(active)} />
      </div>
      {rest.length > 0 && (
        <div className="flex h-24 shrink-0 gap-2 overflow-x-auto">
          {rest.map((a) => (
            <StripTile key={a.id} agent={a} />
          ))}
        </div>
      )}
    </div>
  );
}

function PanelWithHandle({ first, children }: { first: boolean; children: React.ReactNode }) {
  return (
    <>
      {!first && <ResizableHandle className="bg-transparent transition-colors duration-150 hover:bg-border data-[separator=active]:bg-foreground/20" />}
      <ResizablePanel minSize="15%" className="min-h-0">
        {children}
      </ResizablePanel>
    </>
  );
}
