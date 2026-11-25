import { FolderPlus, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import logo from '../../../../assets/icon.svg';
import { useApp } from '../../state';

export function EmptyState() {
  const { project, actions } = useApp();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
      <img src={logo} alt="" className="size-16" />
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{project ? `No agents in ${project.name}` : 'Welcome to Gargantua'}</h1>
        <p className="text-sm text-muted-foreground">
          {project ? 'Create a team of agents to start working on this workspace.' : 'Add a project folder to start. Agents run on your own Claude Code login.'}
        </p>
      </div>
      <div className="flex gap-2">
        {project && (<Button onClick={() => actions.setCreateOpen(true)}>
          <SquarePen /> Create agents
        </Button>)}
        <Button variant={project ? 'outline' : 'default'} onClick={() => actions.setAddOpen(true)}>
          <FolderPlus /> Add workspace
        </Button>
      </div>
    </div>
  );
}
