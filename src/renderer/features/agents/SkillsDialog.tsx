import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PonytailSelect, useHasPonytail } from '@/components/PonytailSelect';
import type { PonytailLevel, SkillInfo } from '../../../shared/model';
import type { Agent } from '../../model';
import { errMsg, uiLog, useApp, useProject } from '../../state';

/**
 * Pick the skills an agent may use, from Claude (personal, project, plugins) and Codex.
 * None picked = every installed skill, like the terminal. Codex skills are copied into ~/.claude/skills on save.
 */
export function SkillsDialog({ agent, open, onClose }: { agent: Agent; open: boolean; onClose: () => void }) {
  const { actions } = useApp();
  const [list, setList] = useState<SkillInfo[] | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const hasPonytail = useHasPonytail();
  const project = useProject();
  const [ponytail, setPonytail] = useState<PonytailLevel>('full');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setPonytail(agent.ponytail ?? project.ponytail ?? 'full');
    setPicked(new Set(agent.skills ?? []));
    setList(null);
    window.gargantua.listSkills(agent.id).then(setList, (e) => (toast.error(errMsg(e)), setList([])));
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = (list ?? []).filter((s) => !q || `${s.name} ${s.description} ${s.source}`.toLowerCase().includes(q));
    const groups = new Map<string, SkillInfo[]>();
    for (const s of hits) groups.set(s.source, [...(groups.get(s.source) ?? []), s]);
    return [...groups];
  }, [list, query]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const save = async () => {
    setSaving(true);
    try {
      const ids: string[] = [];
      for (const id of picked) {
        const codex = list?.find((s) => s.id === id && s.codex);
        ids.push(codex ? await window.gargantua.addCodexSkill(codex.name) : id);
      }
      actions.setSkills(agent.id, ids.length ? ids : undefined);
      if (hasPonytail) actions.setPonytail(agent.id, ponytail);
      uiLog('info', 'agent skills', { agentId: agent.id, count: ids.length || 'all' });
      // A finished agent keeps its process (and old options) until it restarts. Reopening its own session restarts it
      // without the stop-and-clean-up that removes an unchanged copy.
      if (agent.status === 'done') await actions.useSession(agent.id, agent.claudeSessionId ?? null);
      toast.success(ids.length ? `${agent.name} uses ${ids.length} skill${ids.length > 1 ? 's' : ''}` : `${agent.name} uses all skills`, {
        description: agent.status === 'working' || agent.status === 'waiting' ? 'Applies when it next starts.' : undefined,
      });
      onClose();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Skills for {agent.name}</DialogTitle>
          <DialogDescription>
            Pick the skills this agent may use. With none picked it can use all {list?.length ?? ''} installed skills, like the terminal. Codex skills are copied
            into your Claude skills when you save.
          </DialogDescription>
        </DialogHeader>
        {hasPonytail && <PonytailSelect id="skills-ponytail" value={ponytail} onChange={setPonytail} />}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus placeholder="Search skills…" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-8" aria-label="Search skills" />
        </div>
        <ScrollArea className="h-80 rounded-md border">
          <div className="p-1">
            {!list && <p className="p-3 text-sm text-muted-foreground">Looking for skills…</p>}
            {list && !shown.length && <p className="p-3 text-sm text-muted-foreground">No skills match “{query}”.</p>}
            {shown.map(([source, skills]) => (
              <div key={source} className="mb-1">
                <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{source}</p>
                {skills.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60">
                    <Checkbox className="mt-0.5" checked={picked.has(s.id)} onCheckedChange={() => toggle(s.id)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {s.name}
                        {s.codex && <Badge variant="outline" className="h-4 px-1 text-[10px]">Codex</Badge>}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{s.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </ScrollArea>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">{picked.size ? `${picked.size} picked` : 'All skills'}</span>
          <div className="flex gap-2">
            {picked.size > 0 && (
              <Button variant="ghost" onClick={() => setPicked(new Set())}>
                Use all
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={saving}>Save</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
