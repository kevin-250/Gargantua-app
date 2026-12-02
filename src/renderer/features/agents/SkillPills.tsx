import { useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useHasPonytail } from '@/components/PonytailSelect';
import { cn } from '@/lib/utils';
import type { PonytailLevel, SkillInfo } from '../../../shared/model';
import type { Agent } from '../../model';
import { errMsg, useApp, useProject } from '../../state';
import { SkillIcon } from './bits';

/** Skills with settings, keyed by skill name. Only ponytail has any today; it reaches the agent as PONYTAIL_DEFAULT_MODE. */
const PONYTAIL_LEVELS: PonytailLevel[] = ['lite', 'full', 'ultra', 'off'];

/** The agent's skills behind one button: a drop-up lists those in use (× removes), Add skill searches every installed one. Changes apply on the next session start. */
export function SkillsMenu({ agent }: { agent: Agent }) {
  const { actions } = useApp();
  const project = useProject();
  const hasPonytail = useHasPonytail();
  const [list, setList] = useState<SkillInfo[]>([]);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => void window.gargantua.listSkills(agent.id).then(setList, () => setList([])), [agent.id]);

  // Skills are read when a session starts: restart an idle agent now, a busy one once its turn is done.
  const busy = agent.status === 'working' || agent.status === 'waiting' || agent.status === 'starting';
  useEffect(() => {
    if (!pending || busy) return;
    setPending(false);
    if (agent.status === 'done') void actions.useSession(agent.id, agent.claudeSessionId ?? null);
  }, [pending, busy]);

  const installed = list.filter((s) => !s.codex);
  const active = agent.skills ? list.filter((s) => agent.skills!.includes(s.id)) : installed;
  const activeIds = new Set(active.map((s) => s.id));

  const save = (skills: string[] | undefined, note: string) => {
    actions.setSkills(agent.id, skills);
    setPending(true);
    toast(note, { description: busy ? 'Applies when this turn ends.' : 'Applies from the next message.' });
  };
  const remove = (s: SkillInfo) =>
    // undefined = all installed: the first removal turns it into an explicit list of the rest.
    save([...activeIds].filter((id) => id !== s.id), `${agent.name} stops using ${s.name}`);
  const add = async (s: SkillInfo) => {
    setAdding(false);
    try {
      const id = s.codex ? await window.gargantua.addCodexSkill(s.name) : s.id;
      save([...activeIds, id], `${agent.name} can use ${s.name}`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const level = agent.ponytail ?? project.ponytail ?? 'full';

  return (
    <Popover onOpenChange={(o) => !o && setAdding(false)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Skills of ${agent.name}: ${active.length} in use`}
          title="Skills"
          className={cn('flex h-8 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground', pending && 'text-foreground')}
        >
          <SkillIcon className="size-3.5" />
          <span className="tabular-nums">{active.length}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end" side="top">
        {adding ? (
          <Command>
            <CommandInput placeholder="Search skills…" autoFocus />
            <CommandList>
              <CommandEmpty>No skills found.</CommandEmpty>
              {list.map((s) => (
                <CommandItem key={s.id} value={`${s.name} ${s.description}`} disabled={activeIds.has(s.id)} onSelect={() => add(s)} className="items-start">
                  {activeIds.has(s.id) ? <Check className="mt-0.5" /> : <SkillIcon className="mt-0.5" />}
                  <span className="min-w-0">
                    <span className="block text-sm">{s.name}{s.codex && <span className="text-muted-foreground"> · Codex</span>}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{s.description}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        ) : (
          <div className="flex flex-col p-1">
            <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              Skills in use{pending && ' · applies on the next message'}
            </p>
            <div className="max-h-64 overflow-y-auto">
              {!active.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">None</p>}
              {active.map((s) => (
                <div key={s.id} className="flex h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                  <SkillIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{s.name}</span>
                  {s.name === 'ponytail' && hasPonytail && (
                    <DropdownMenu>
                      <DropdownMenuTrigger className="rounded px-1 text-xs text-muted-foreground capitalize hover:text-foreground">{level}</DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuLabel>Ponytail level</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={level}
                          onValueChange={(v) => {
                            actions.setPonytail(agent.id, v as PonytailLevel);
                            setPending(true);
                          }}
                        >
                          {PONYTAIL_LEVELS.map((l) => (
                            <DropdownMenuRadioItem key={l} value={l} className="capitalize">{l}</DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  <button
                    onClick={() => remove(s)}
                    aria-label={`Stop using ${s.name}`}
                    title="Remove"
                    className="ml-auto flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <button
              onClick={() => setAdding(true)}
              className="mt-1 flex h-8 items-center gap-2 rounded-md border-t px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5" /> Add skill
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
