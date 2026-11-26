import { useEffect } from 'react';
import { Columns3, FolderGit2, LayoutGrid, PanelTop, Rows3, Settings, Users } from 'lucide-react';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import type { ViewMode } from '../../model';
import { useApp } from '../../state';
import { AgentAvatar } from '../agents/bits';
import { modKey } from '@/lib/utils';

const VIEWS: { id: ViewMode; label: string; icon: typeof PanelTop }[] = [
  { id: 'tabs', label: 'Tabs', icon: PanelTop },
  { id: 'columns', label: 'Columns', icon: Columns3 },
  { id: 'grid', label: 'Grid', icon: LayoutGrid },
  { id: 'focus', label: 'Focus + strip', icon: Rows3 },
];

export function CommandPalette() {
  const { projects, paletteOpen, actions } = useApp();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modKey(e) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        actions.setPaletteOpen(!paletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, actions]);

  const run = (fn: () => void) => {
    actions.setPaletteOpen(false);
    fn();
  };

  return (
    <CommandDialog open={paletteOpen} onOpenChange={actions.setPaletteOpen}>
      <Command>
      <CommandInput placeholder="Jump to a project or agent, or run a command…" />
      <CommandList>
        <CommandEmpty>Nothing found.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem onSelect={() => run(() => actions.setCreateOpen(true))}>
            <Users /> Create agents
          </CommandItem>
          <CommandItem onSelect={() => run(() => actions.setSettings('general'))}>
            <Settings /> Open settings
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Switch view">
          {VIEWS.map((v) => (
            <CommandItem key={v.id} onSelect={() => run(() => actions.setView(v.id))}>
              <v.icon /> {v.label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Projects">
          {projects.map((p) => (
            <CommandItem key={p.id} value={`project ${p.name}`} onSelect={() => run(() => actions.selectProject(p.id))}>
              <FolderGit2 /> {p.name}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Agents">
          {projects.flatMap((p) =>
            p.agents.map((a) => (
              <CommandItem key={a.id} value={`agent ${a.name} ${p.name}`} onSelect={() => run(() => actions.openAgent(a.id, p.id))}>
                <AgentAvatar agent={a} size="sm" /> {a.name}
                <span className="ml-auto text-xs text-muted-foreground">{p.name}</span>
              </CommandItem>
            )),
          )}
        </CommandGroup>
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
