import { useState } from 'react';
import { Circle, CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Project } from '../../model';
import { isSupervisor, useApp } from '../../state';

const LATER = 'later';

/** "Send to" choices: the supervisor (it picks the agent), then each agent of the workspace. */
function AgentSelect({ project, value, onChange, className }: { project?: Project; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className={className} aria-label="Send to">
        <SelectValue placeholder="Send to…" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={LATER}>Not assigned</SelectItem>
        {project?.agents.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {isSupervisor(a) ? 'Supervisor decides' : a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TaskList({ project }: { project: Project }) {
  const { actions } = useApp();
  // Open tasks first, newest first within each half.
  const tasks = [...(project.tasks ?? [])].sort((a, b) => Number(!!a.done) - Number(!!b.done) || b.createdAt - a.createdAt);
  if (!tasks.length) return <p className="px-2 py-1 text-xs text-muted-foreground">No tasks</p>;
  return (
    <ul className="flex flex-col">
      {tasks.map((t) => {
        const agent = project.agents.find((a) => a.id === t.agentId);
        return (
          <li key={t.id} className="group/task flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
            <button
              onClick={() => actions.toggleTask(project.id, t.id)}
              aria-label={t.done ? 'Mark as not done' : 'Mark as done'}
              className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            >
              {t.done ? (
                <CircleCheck className="size-5 fill-green-600 text-white dark:text-background" />
              ) : t.state === 'working' ? (
                <LoaderCircle className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Working" />
              ) : t.state === 'failed' ? (
                <CircleAlert className="size-5 text-destructive" />
              ) : (
                <Circle className="size-5" />
              )}
            </button>
            <span className={cn('min-w-0 flex-1 text-sm break-words', t.done && 'text-muted-foreground line-through')}>{t.text}</span>
            {t.state === 'failed' && agent && (
              <>
                <span className="shrink-0 text-xs text-destructive">Didn’t finish</span>
                <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => actions.sendTask(project.id, t.id, agent.id, t.text)}>
                  Send again
                </Button>
              </>
            )}
            {agent ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {t.state === 'working' ? 'Working · ' : ''}
                {isSupervisor(agent) ? 'Supervisor' : agent.name}
              </span>
            ) : t.agentId ? (
              <span className="shrink-0 text-xs text-muted-foreground">Agent removed</span>
            ) : (
              !t.done && <AgentSelect project={project} value="" onChange={(v) => v !== LATER && actions.sendTask(project.id, t.id, v, t.text)} className="h-7 w-40 shrink-0" />
            )}
            <button
              onClick={() => actions.deleteTask(project.id, t.id)}
              aria-label="Delete task"
              className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 group-hover/task:opacity-100 hover:bg-background focus-visible:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Tasks for one workspace, or all workspaces grouped ("*"). */
export function TasksDialog() {
  const { tasks: scope, projects, project: current, actions } = useApp();
  const [text, setText] = useState('');
  const [pickedPid, setPid] = useState('');
  const [agentId, setAgentId] = useState(LATER);
  const all = scope === '*';
  const shown = all ? projects : projects.filter((p) => p.id === scope);
  const pid = all ? pickedPid || current?.id || '' : (scope ?? '');
  const target = projects.find((p) => p.id === pid);
  const open = projects.flatMap((p) => p.tasks ?? []).filter((t) => !t.done).length;

  const add = () => {
    if (!text.trim() || !target) return;
    actions.addTask(target.id, text.trim(), agentId === LATER ? undefined : agentId);
    setText('');
  };

  return (
    <Dialog open={scope !== null} onOpenChange={(o) => !o && (actions.setTasksOpen(null), setAgentId(LATER), setPid(''))}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{all ? 'All tasks' : `${shown[0]?.name ?? ''} tasks`}</DialogTitle>
          <DialogDescription>{all ? `${open} open across ${projects.length} workspace${projects.length === 1 ? '' : 's'}.` : 'Send a task to an agent, or let the supervisor pick one.'}</DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="What needs doing?" className="min-w-48 flex-1" autoFocus />
          {all && (
            <Select value={pid} onValueChange={(v) => (setPid(v), setAgentId(LATER))}>
              <SelectTrigger size="sm" className="w-36" aria-label="Workspace">
                <SelectValue placeholder="Workspace" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <AgentSelect project={target} value={agentId} onChange={setAgentId} className="w-40" />
          <Button type="submit" size="sm" disabled={!text.trim() || !target}>
            {agentId === LATER ? 'Add' : 'Add & send'}
          </Button>
        </form>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-4 pr-3">
            {shown.map((p) => (
              <section key={p.id}>
                {all && <h3 className="mb-1 px-2 text-xs font-medium text-muted-foreground">{p.name}</h3>}
                <TaskList project={p} />
              </section>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
