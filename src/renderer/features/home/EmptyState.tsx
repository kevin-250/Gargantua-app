import { FolderPlus, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyHero } from '@/components/empty-hero';
import { useApp } from '../../state';

export function EmptyState() {
  const { project, actions } = useApp();
  return (
    <EmptyHero
      className="flex-1"
      title={project ? `${project.name} is ready` : 'Welcome to Argus'}
      description={project ? 'Create a team of agents. They work inside this folder with your own login.' : 'Add a project folder, then put a team of coding agents to work on it.'}
    >
      {project && (
        <Button onClick={() => actions.setCreateOpen(true)}>
          <SquarePen /> Create agents
        </Button>
      )}
      <Button variant={project ? 'outline' : 'default'} onClick={() => actions.setAddOpen(true)}>
        <FolderPlus /> Add workspace
      </Button>
    </EmptyHero>
  );
}
