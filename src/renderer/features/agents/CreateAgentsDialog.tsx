import { useEffect, useState } from 'react';
import { PonytailSelect, useHasPonytail } from '@/components/PonytailSelect';
import type { PonytailLevel } from '../../../shared/model';
import { GitCommitHorizontal, TriangleAlert } from 'lucide-react';
import { ProviderLogo } from './bits';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { WizardSteps } from '@/components/wizard-steps';
import { AGENT_TOOLS, agentFile } from '../../../shared/agentFile';
import type { AgentRecord, ProjectScan, SetupInfo } from '../../../shared/model';
import type { ProviderId } from '../../../shared/events';
import { errMsg, isSupervisor, newId, supervisorFor, uiLog, useApp, useModelName } from '../../state';

type Draft = { name: string; role: string; instructions: string; model: string; tools: string[]; provider: ProviderId };
const STEPS = ['Agents', 'Roles', 'Options', 'Review'];
const blank = (i: number, provider: ProviderId): Draft => ({ name: i ? `Agent ${i + 1}` : 'Agent', role: '', instructions: '', model: 'default', tools: [], provider });
// Same slug rule as main (git.slugify); main picks the final free name when it writes the file.
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';

type Fields = Pick<Draft, 'role' | 'instructions' | 'model' | 'tools'>;

/** Role and model; with `more` (Edit agent) also what it should do and tool limits. */
export function AgentFields({ id, value: d, models, onChange, more }: { id: string; value: Fields; models: string[]; onChange: (p: Partial<Fields>) => void; more?: boolean }) {
  const modelName = useModelName();
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`role-${id}`}>Role <span className="font-normal text-muted-foreground">· one sentence, says when to use it</span></Label>
        <Input id={`role-${id}`} placeholder="e.g. Builds and fixes the React UI." value={d.role} onChange={(e) => onChange({ role: e.target.value })} />
      </div>
      {more && <div className="space-y-1.5">
        <Label htmlFor={`how-${id}`}>What it should do <span className="font-normal text-muted-foreground">· optional</span></Label>
        <Textarea id={`how-${id}`} rows={3} placeholder="- Use the existing components&#10;- Run the tests before reporting" value={d.instructions} onChange={(e) => onChange({ instructions: e.target.value })} />
      </div>}
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={`model-${id}`}>Model</Label>
          <Select value={d.model} onValueChange={(v) => onChange({ model: v })}>
            <SelectTrigger id={`model-${id}`} className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              {models.map((m) => <SelectItem key={m} value={m}>{modelName(m)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {more && <div className="space-y-1.5">
          <Label>Tools <span className="font-normal text-muted-foreground">· none picked = all</span></Label>
          <ToggleGroup type="multiple" variant="outline" size="sm" value={d.tools} onValueChange={(v) => onChange({ tools: v })} className="flex-wrap [&>[data-state=on]]:bg-primary [&>[data-state=on]]:text-primary-foreground">
            {AGENT_TOOLS.map((t) => <ToggleGroupItem key={t} value={t} className="px-2 text-xs">{t}</ToggleGroupItem>)}
          </ToggleGroup>
        </div>}
      </div>
    </>
  );
}

export function CreateAgentsDialog() {
  const { createOpen, project, providers, settingsData, actions } = useApp();
  const provider = project?.provider ?? settingsData?.defaultProvider ?? 'claude';
  const modelsOf = (id: ProviderId) => providers.find((p) => p.id === id)?.models ?? ['default'];
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Draft[]>([blank(0, provider)]);
  const [worktree, setWorktree] = useState(true);
  const [withSupervisor, setWithSupervisor] = useState(false);
  const ponytailInstalled = useHasPonytail();
  const [ponytail, setPonytail] = useState<PonytailLevel>('full');
  const hasSupervisor = !!project?.agents.some(isSupervisor);
  const [scan, setScan] = useState<ProjectScan | null>(null);
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** "Improve with Claude" suggestions, per agent, shown before they replace anything. */
  const [improved, setImproved] = useState<Record<number, string | 'loading'>>({});
  /** Folder the agents live in when the workspace is not a repository itself but has some inside (e.g. GENISYS → my-app). */
  const [home, setHome] = useState<string | undefined>();
  const where = home ?? project?.path ?? '';

  const refresh = () => {
    if (!project) return;
    window.gargantua.scanProject(project.path).then(setScan).catch(() => setScan(null));
  };
  useEffect(() => {
    if (createOpen && where) window.gargantua.setupInfo(where).then(setSetup).catch(() => setSetup(null));
  }, [createOpen, where, scan]);
  const subRepos = scan && !scan.repo.isRepo ? (scan.repos ?? []) : [];
  useEffect(() => {
    // Default: the repository the workspace's own agents live in, else the first one found.
    setHome(subRepos.find((r) => scan?.homes.some((h) => h.path === r.path))?.path ?? subRepos[0]?.path);
  }, [scan]);
  useEffect(() => {
    if (!createOpen) return;
    refresh();
    setStep(0);
    setDrafts([blank(0, provider)]);
    setImproved({});
    setReviewed(false);
    setWithSupervisor(false);
    setPonytail(project?.ponytail ?? 'full');
    setWorktree(settingsData?.worktreesByDefault ?? true);
  }, [createOpen, project?.path]);

  const update = (i: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setCount = (n: number) => setDrafts((ds) => Array.from({ length: n }, (_, i) => ds[i] ?? blank(i, ds[0]?.provider ?? provider)));
  // Ponytail is a Claude Code plugin: only offered when a Claude agent is in the batch.
  const hasPonytail = ponytailInstalled && drafts.some((d) => d.provider === 'claude');
  const sub = subRepos.find((r) => r.path === home);
  const repo = sub ? { isRepo: true, hasCommits: sub.hasCommits } : scan?.repo;
  const repoReady = !!repo?.isRepo && repo.hasCommits;
  const useCopies = worktree && repoReady;
  const needsReview = !!(useCopies && setup?.exists && !setup.approved);
  const copiesInProject = (project?.agents.filter((a) => a.worktree || a.wantsWorktree).length ?? 0) + (useCopies ? drafts.length : 0);

  // File names as main will pick them: first free of name, name-2, … (existing files are never touched).
  const taken = new Set((home ? scan?.homes.find((h) => h.path === home)?.roles : scan?.roles)?.map((r) => r.slug));
  const slugs = drafts.map((d) => {
    const base = slugify(d.name);
    let s = base;
    for (let n = 2; taken.has(s); n++) s = `${base}-${n}`;
    taken.add(s);
    return s;
  });

  const canNext = step === 0 ? drafts.every((d) => d.name.trim()) : step === 1 ? drafts.every((d) => d.role.trim()) : true;

  const improve = async (i: number) => {
    setImproved((m) => ({ ...m, [i]: 'loading' }));
    try {
      const d = drafts[i];
      const text = await window.gargantua.improveAgent({ name: d.name, role: d.role, instructions: d.instructions });
      setImproved((m) => ({ ...m, [i]: text }));
    } catch (e) {
      setImproved(({ [i]: _, ...m }) => m);
      toast.error('Could not improve with Claude', { description: errMsg(e) });
    }
  };
  const dropSuggestion = (i: number) => setImproved(({ [i]: _, ...m }) => m);

  const create = async () => {
    if (!project) return;
    setBusy(true);
    try {
      if (needsReview && reviewed) await window.gargantua.approveSetup(where);
      const agents: AgentRecord[] = drafts.map((d) => ({
        id: newId('a'),
        kind: 'worker',
        name: d.name.trim(),
        role: d.role.trim(),
        instructions: d.instructions.trim() || undefined,
        tools: d.tools.length ? d.tools : undefined,
        provider: d.provider,
        model: d.model,
        permissionMode: settingsData?.permissionMode ?? 'auto',
        cwd: where,
        home,
        wantsWorktree: useCopies,
        ...(hasPonytail && d.provider === 'claude' ? { ponytail } : {}),
      }));
      // Only when asked: a Supervisor you chat with that hands work to these agents.
      if (withSupervisor && !hasSupervisor) agents.unshift(supervisorFor(project, settingsData ?? undefined));
      uiLog('info', 'create agents', { count: agents.length, supervisor: withSupervisor && !hasSupervisor, copies: useCopies });
      await actions.addAgents(agents, drafts.length > 1 ? 'Team' : undefined);
      actions.setCreateOpen(false);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={createOpen} onOpenChange={actions.setCreateOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create agents</DialogTitle>
          <DialogDescription>{project ? `In ${project.name}. Each agent can run on its own CLI. Claude agents get a .claude/agents file, so they also run from the terminal.` : 'Add a workspace first.'}</DialogDescription>
        </DialogHeader>
        <WizardSteps steps={STEPS} current={step} />

        <ScrollArea className="max-h-[55vh]">
          <div className="space-y-4 pr-3">
            {step === 0 && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="agent-count">How many agents</Label>
                  <Select value={String(drafts.length)} onValueChange={(v) => setCount(Number(v))}>
                    <SelectTrigger id="agent-count" className="w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Names</Label>
                  {drafts.map((d, i) => (
                    <Input key={i} aria-label={`Name of agent ${i + 1}`} value={d.name} autoFocus={i === 0} onChange={(e) => update(i, { name: e.target.value })} />
                  ))}
                </div>
              </>
            )}

            {step === 1 &&
              drafts.map((d, i) => (
                <fieldset key={i} className="space-y-3 rounded-md border p-3">
                  <legend className="px-1 text-sm font-medium">{d.name}</legend>
                  {/* Each agent picks its own CLI, so one team can mix Claude, Codex and Gemini. */}
                  <div className="space-y-1.5">
                    <Label htmlFor={`provider-${i}`}>Runs on</Label>
                    <Select value={d.provider} onValueChange={(v) => update(i, { provider: v as ProviderId, model: 'default' })}>
                      <SelectTrigger id={`provider-${i}`} className="w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {providers.map((p) => (
                          <SelectItem key={p.id} value={p.id} disabled={!p.installed || !p.supported}>
                            <ProviderLogo provider={p.id} className="size-4" /> {p.label}
                            {!p.installed ? ' · not installed' : !p.supported ? ' · soon' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <AgentFields id={String(i)} value={d} models={modelsOf(d.provider)} onChange={(p) => update(i, p)} />
                </fieldset>
              ))}

            {step === 2 && (
              <div className="space-y-3">
                {subRepos.length > 0 && (
                  <div className="flex items-center gap-3 text-sm">
                    <Label htmlFor="agent-home" className="shrink-0">Agents work in</Label>
                    <Select value={home} onValueChange={setHome}>
                      <SelectTrigger id="agent-home" className="w-56"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {subRepos.map((r) => <SelectItem key={r.path} value={r.path}>{r.rel}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <span className="text-xs text-muted-foreground">git repository inside {project?.name}</span>
                  </div>
                )}
                {hasPonytail && <PonytailSelect id="create-ponytail" value={ponytail} onChange={setPonytail} />}
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={worktree} onCheckedChange={(v) => setWorktree(v === true)} />
                  Separate copy (git worktree) for each agent
                </label>

                {worktree && repo && !repoReady && (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">
                      {repo.isRepo ? 'This repository has no commits yet.' : 'This folder is not a git repository.'} Copies need at least one commit.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        if (!project) return;
                        const r = await window.gargantua.firstCommit(where);
                        if (r.ok) toast.success('First commit made');
                        else toast.error(r.message ?? 'Commit failed');
                        refresh();
                      }}
                    >
                      <GitCommitHorizontal /> Make first commit
                    </Button>
                  </div>
                )}

                {useCopies && setup && !setup.exists && setup.suggestion && (
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">No setup file. Each copy only has tracked files (no .env, no node_modules).</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          if (!project || !setup.suggestion) return;
                          await window.gargantua.writeSetup(where, setup.suggestion);
                          toast.success('Created .gargantua/config.json');
                          refresh();
                        }}
                      >
                        Create setup file
                      </Button>
                    </div>
                    <pre className="max-h-28 overflow-auto rounded bg-muted p-2 font-mono text-xs">{JSON.stringify(setup.suggestion, null, 2)}</pre>
                  </div>
                )}

                {needsReview && setup && (
                  <div className="space-y-2 text-sm">
                    <p className="flex items-center gap-1.5 font-medium">
                      <TriangleAlert className="size-4 text-amber-500" /> Review the setup commands before they run
                    </p>
                    <pre className="max-h-28 overflow-auto rounded bg-muted p-2 font-mono text-xs">
                      {[...setup.config.setup, ...setup.config.teardown.map((t) => `(teardown) ${t}`)].join('\n')}
                    </pre>
                    <label className="flex items-center gap-2">
                      <Checkbox checked={reviewed} onCheckedChange={(v) => setReviewed(v === true)} /> I have read these commands; run them in each copy
                    </label>
                  </div>
                )}

                {useCopies && copiesInProject > 2 && (
                  <p className="text-xs text-muted-foreground">
                    Tip: with several copies, pnpm shares one package store and saves disk space and install time.
                    {copiesInProject > 4 && ' More than 4 copies in one workspace uses a lot of disk.'}
                  </p>
                )}

                {!hasSupervisor && (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={withSupervisor} onCheckedChange={(v) => setWithSupervisor(v === true)} />
                    Add a Supervisor that hands work to these agents
                  </label>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {useCopies ? 'Each agent works in its own copy.' : 'Agents work in the workspace folder.'}
                  {withSupervisor && !hasSupervisor ? ' A Supervisor is added.' : ''}
                </p>
                {drafts.map((d, i) => {
                  const s = improved[i];
                  return (
                    <div key={i} className="space-y-2 rounded-md border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs text-muted-foreground">.claude/agents/{slugs[i]}.md</span>
                        <Button size="sm" variant="outline" disabled={s === 'loading'} onClick={() => improve(i)}>
                          <ProviderLogo provider="claude" className="size-4" /> {s === 'loading' ? 'Improving…' : 'Improve with Claude'}
                        </Button>
                      </div>
                      {s && s !== 'loading' && (
                        <div className="space-y-2 rounded bg-muted p-2">
                          <p className="text-xs font-medium">Suggested “How to work”</p>
                          <pre className="whitespace-pre-wrap font-mono text-xs">{s}</pre>
                          <div className="flex gap-2">
                            <Button size="sm" onClick={() => (update(i, { instructions: s }), dropSuggestion(i))}>Use this</Button>
                            <Button size="sm" variant="ghost" onClick={() => dropSuggestion(i)}>Discard</Button>
                          </div>
                        </div>
                      )}
                      <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border bg-background p-2 font-mono text-xs">{agentFile(slugs[i], d)}</pre>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </ScrollArea>

        <DialogFooter>
          {step === 0 ? (
            <Button variant="outline" onClick={() => actions.setCreateOpen(false)}>Cancel</Button>
          ) : (
            <Button variant="outline" onClick={() => setStep(step - 1)}>Back</Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep(step + 1)} disabled={!project || !canNext}>Next</Button>
          ) : (
            <Button onClick={create} disabled={!project || busy || (needsReview && !reviewed)}>
              Create {drafts.length} agent{drafts.length > 1 ? 's' : ''}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
