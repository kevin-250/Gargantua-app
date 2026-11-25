import { ArrowLeft, Bot, ChevronRight, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Agent, Run } from '../../model';
import { useApp } from '../../state';
import { ChatView } from './ChatView';

const stateText = (r: Run) =>
  r.state === 'running' ? <Loader2 className="inline size-3.5 animate-spin motion-reduce:animate-none" /> : r.state === 'error' ? 'failed' : r.state;

/**
 * One subagent run, read-only: the same steps you see when you switch to that subagent in the terminal.
 * owner = the agent whose session ran it; viewer = the tab it is shown in.
 */
export function RunView({ owner, viewer, runId, compact, onBack }: { owner: Agent; viewer: Agent; runId: string; compact?: boolean; onBack?: () => void }) {
  const { actions } = useApp();
  const run = owner.runs?.[runId];
  if (!run) return null;
  const back = onBack ?? (() => (viewer.id === owner.id ? actions.closeRun() : actions.showRuns(viewer.id)));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-secondary/40 px-3 text-sm">
        <button onClick={back} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <ArrowLeft className="size-3.5" /> {viewer.id === owner.id ? owner.name : 'All runs'}
        </button>
        <span className="text-muted-foreground">/</span>
        <Bot className="size-3.5 text-brand" />
        <span className="font-medium">{run.agentType}</span>
        <span className="min-w-0 truncate text-muted-foreground">{run.description}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          run by {owner.name} · {stateText(run)}
        </span>
      </div>
      <ChatView agent={{ ...owner, chat: run.chat, setup: undefined }} compact={compact} />
      <p className="shrink-0 border-t px-4 py-2 text-center text-xs text-muted-foreground">
        This run is part of {owner.name}&apos;s session. To give {run.agentType} more work, message {owner.name}.
      </p>
    </div>
  );
}

/** Every run of this agent found in other agents' sessions, newest first (e.g. self-improver called by supervisor). */
export function RunsList({ agent, runs }: { agent: Agent; runs: { run: Run; owner: Agent }[] }) {
  const { actions } = useApp();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-2 p-6">
        <h2 className="text-sm font-medium">
          {agent.name} ran {runs.length} time{runs.length === 1 ? '' : 's'} as a subagent
        </h2>
        <p className="pb-2 text-xs text-muted-foreground">These runs live inside the session of the agent that called {agent.name}, exactly as in the terminal.</p>
        {runs.map(({ run, owner }) => (
          <button
            key={run.id}
            onClick={() => actions.openRun(owner.id, run.id)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-lg border bg-background px-3 py-2.5 text-left text-sm',
              'transition-[background-color] duration-150 ease-smooth hover:bg-secondary motion-reduce:transition-none',
            )}
          >
            <Bot className="size-4 shrink-0 text-brand" />
            <span className="min-w-0 flex-1 truncate">{run.description || 'Untitled run'}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              by {owner.name} · {stateText(run)} · {run.chat.length} steps
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}
