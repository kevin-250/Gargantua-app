import { useEffect, useState } from 'react';
import { FolderOpen, SquarePen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { WizardSteps } from '@/components/wizard-steps';
import { AVATARS, DotAvatar } from '@/components/dot-avatar';
import { cn } from '@/lib/utils';
import { PonytailSelect, useHasPonytail } from '@/components/PonytailSelect';
import type { PonytailLevel, ProjectScan } from '../../../shared/model';
import { errMsg, useApp } from '../../state';

const STEPS = ['Folder', 'What was found', 'Done'];
const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** Add workspace: pick a folder → see what is in it (read-only) → add it. */
export function AddWorkspaceDialog() {
  const { addOpen, projects, actions } = useApp();
  const [step, setStep] = useState(0);
  const [path, setPath] = useState<string | null>(null);
  const [scan, setScan] = useState<ProjectScan | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const hasPonytail = useHasPonytail();
  const [ponytail, setPonytail] = useState<PonytailLevel>('full');
  const [avatar, setAvatar] = useState<number>();
  const holder = (n: number) => projects.find((p) => p.avatar === n)?.name;

  useEffect(() => {
    if (!addOpen) return;
    setStep(0);
    setPath(null);
    setScan(null);
    setPonytail('full');
    setAvatar(AVATARS.findIndex((_, n) => !holder(n)));
  }, [addOpen]);

  const roles = scan?.homes.flatMap((h) => h.roles.map((r) => ({ ...r, where: h.rel }))) ?? [];
  const existing = path && projects.find((p) => p.path.toLowerCase() === path.toLowerCase());

  const next = async () => {
    if (!path) return;
    setBusy(true);
    try {
      if (step === 0) {
        setScan(await window.gargantua.scanProject(path));
        setStep(1);
      } else {
        const before = projects.find((p) => p.path.toLowerCase() === path.toLowerCase())?.agents.length ?? 0;
        const id = await actions.addProject(path, avatar);
        if (hasPonytail) actions.setWorkspacePonytail(id, ponytail);
        setAdded(Math.max(0, (actions.agentCount(id) ?? 0) - before));
        setStep(2);
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={addOpen} onOpenChange={actions.setAddOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add workspace</DialogTitle>
          <DialogDescription>A project folder. Agents run in it on your own Claude Code login.</DialogDescription>
        </DialogHeader>
        <WizardSteps steps={STEPS} current={step} />

        {step === 0 && (
          <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Button variant="outline" onClick={async () => setPath((await window.gargantua.pickFolder()) ?? path)}>
              <FolderOpen /> Choose folder…
            </Button>
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={path ?? undefined}>{path ?? 'No folder chosen'}</span>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Pick an avatar</legend>
            <p className="text-xs text-muted-foreground">It marks this workspace in the sidebar. Each workspace gets its own.</p>
            <div role="radiogroup" aria-label="Workspace avatar" className="grid grid-cols-6 gap-1.5">
              {AVATARS.map((a, n) => {
                const by = holder(n);
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={avatar === n}
                    disabled={!!by}
                    aria-label={by ? `${a.name}, used by ${by}` : a.name}
                    title={by ? `Used by ${by}` : a.name}
                    onClick={() => setAvatar(n)}
                    className={cn(
                      'flex min-w-0 flex-col items-center gap-1 rounded-lg border p-2 outline-none transition-[background-color,border-color] duration-150 ease-smooth focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                      avatar === n ? 'border-foreground bg-secondary' : 'border-transparent hover:bg-secondary/60',
                      by && 'cursor-not-allowed hover:bg-transparent',
                    )}
                  >
                    <DotAvatar index={n} className={cn('size-12', by && 'opacity-25 grayscale')} />
                    <span className={cn('w-full truncate text-center text-[11px]', by ? 'text-foreground' : 'text-muted-foreground')}>{by ?? a.name}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          </div>
        )}

        {step === 1 && scan && (
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Folder</dt>
            <dd className="truncate font-mono text-xs leading-5" title={path ?? undefined}>{path}</dd>
            <dt className="text-muted-foreground">Git</dt>
            <dd>
              {scan.repo.isRepo
                ? scan.repo.hasCommits ? `Repository${scan.repo.branch ? ` on ${scan.repo.branch}` : ''}` : 'Repository, no commits yet'
                : scan.repos?.length
                  ? `Repository in ${scan.repos.map((r) => r.rel).join(', ')}`
                  : 'No repository'}
            </dd>
            <dt className="text-muted-foreground">Agents</dt>
            <dd>
              {roles.length ? (
                <ul className="space-y-0.5">
                  {roles.map((r) => (
                    <li key={`${r.where}|${r.slug}`}>
                      {r.name}
                      {r.where && <span className="text-muted-foreground"> · {r.where}</span>}
                      {r.lastSession && <span className="text-muted-foreground"> · continues its last session</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-muted-foreground">None in .claude/agents</span>
              )}
            </dd>
            <dt className="text-muted-foreground">Past sessions</dt>
            <dd>{scan.sessions.length >= 15 ? '15+' : scan.sessions.length}</dd>
            {existing && <dd className="col-span-2 text-muted-foreground">This folder is already a workspace; new agents in it are added.</dd>}
            <dd className="col-span-2 text-xs text-muted-foreground">Nothing starts until you message an agent.</dd>
            {hasPonytail && (
              <dd className="col-span-2 pt-1">
                <PonytailSelect id="ws-ponytail" label="Ponytail for new agents" value={ponytail} onChange={setPonytail} />
              </dd>
            )}
          </dl>
        )}

        {step === 2 && path && (
          <p className="text-sm">
            Added <span className="font-medium">{folderName(path)}</span>
            {added ? ` with ${added} agent${added > 1 ? 's' : ''} from .claude/agents.` : '. No agents yet.'}
          </p>
        )}

        <DialogFooter>
          {step === 2 ? (
            <>
              <Button variant="outline" onClick={() => actions.setAddOpen(false)}>Close</Button>
              {!added && (
                <Button onClick={() => (actions.setAddOpen(false), actions.setCreateOpen(true))}>
                  <SquarePen /> Create agents
                </Button>
              )}
            </>
          ) : (
            <>
              {step === 0 ? (
                <Button variant="outline" onClick={() => actions.setAddOpen(false)}>Cancel</Button>
              ) : (
                <Button variant="outline" onClick={() => setStep(0)}>Back</Button>
              )}
              <Button onClick={next} disabled={!path || busy}>{step === 0 ? 'Next' : 'Add workspace'}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
