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

/** The agent's skills as pills: × removes one, + adds from every installed skill. Changes apply on the next session start. */
export function SkillPills({ agent }: { agent: Agent }) {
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
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-1.5 [scrollbar-width:none]" aria-label={`Skills of ${agent.name}`}>
      {active.map((s) => {
        const opts = s.name === 'ponytail' && hasPonytail;
        const body = (
          <>
            <SkillIcon className="size-3 shrink-0" aria-hidden />
            <span>{s.name}</span>
            {opts && <span className="text-muted-foreground">· {level}</span>}
          </>
        );
        return (
          <span
            key={s.id}
            className={cn('group/pill flex h-6 shrink-0 items-center rounded-full border bg-muted/40 pr-1 pl-2 text-xs', pending && 'border-dashed opacity-70')}
          >
            {opts ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="flex items-center gap-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{body}</DropdownMenuTrigger>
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
            ) : (
              <span className="flex items-center gap-1">{body}</span>
            )}
            <button
              onClick={() => remove(s)}
              aria-label={`Stop using ${s.name}`}
              className="ml-0.5 flex size-4 items-center justify-center rounded-full text-muted-foreground opacity-0 group-hover/pill:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
            >
              <X className="size-3" />
            </button>
          </span>
        );
      })}
      <Popover open={adding} onOpenChange={setAdding}>
        <PopoverTrigger asChild>
          <button className="flex h-6 shrink-0 items-center gap-1 rounded-full border border-dashed px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
            <Plus className="size-3" /> Add skill
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="end" side="top">
          <Command>
            <CommandInput placeholder="Search skills…" />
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
        </PopoverContent>
      </Popover>
    </div>
  );
}
