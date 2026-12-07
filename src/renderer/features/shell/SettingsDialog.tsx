import { useEffect, useState } from 'react';
import { ChevronRight, Download, ExternalLink, FolderOpen, Loader2, RefreshCw, Send } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsContents, TabsList, TabsTrigger } from '@/components/animate-ui/components/radix/tabs';
import { Button } from '@/components/ui/button';
import { cn, MOD } from '@/lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ProviderId } from '../../../shared/events';
import type { ThemeMode } from '../../../shared/ipc';
import type { PermissionMode, ProviderStatus, RecommendedPlugin, SkillInfo } from '../../../shared/model';
import { errMsg, useApp, useModelName, type SettingsTab } from '../../state';
import { ProviderLogo } from '../agents/bits';
import { toast } from 'sonner';

const SHORTCUTS: [string, string][] = [
  [`${MOD}+K`, 'Search and commands'],
  [`${MOD}+B`, 'Collapse sidebar'],
  [`${MOD}+1 … 8`, 'Focus agent pane'],
  [`${MOD}+Shift+U`, 'Jump to the newest unread notification'],
  ['Enter', 'Send message'],
  ['Shift+Enter', 'New line'],
];

export const MODES: { id: PermissionMode; label: string }[] = [
  { id: 'auto', label: 'Auto (asks only when needed)' },
  { id: 'default', label: 'Ask before edits' },
  { id: 'acceptEdits', label: 'Auto-accept edits' },
  { id: 'plan', label: 'Plan only' },
];

export function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b py-3 last:border-0">
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** Shared by Settings and onboarding: shows a provider, finds it, or installs it in the background on click. */
export function ProviderRow({ p }: { p: ProviderStatus }) {
  const { installs, actions } = useApp();
  const inst = installs[p.id];
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="space-y-2 border-b py-3 last:border-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProviderLogo provider={p.id} className="size-5" />
          <div className="min-w-0">
            <div className="text-sm font-medium">{p.label}</div>
            <div className="truncate text-xs text-muted-foreground" title={p.path}>
              {p.installed ? `${p.version ?? ''} · ${p.path ?? ''}` : 'Not found on this PC'}
              {p.installed && !p.supported && ' · support coming soon'}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
        {p.repo && (
          <Button size="sm" variant="ghost" asChild>
            <a href={p.repo} target="_blank" rel="noreferrer" title={p.repo}>
              <ExternalLink /> {p.repo.includes('github.com') ? 'GitHub' : 'Website'}
            </a>
          </Button>
        )}
        {!p.installed &&
          (inst?.state === 'running' ? (
            <Button size="sm" variant="outline" disabled>
              <Loader2 className="animate-spin" /> Installing…
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
              <Download /> Install
            </Button>
          ))}
        </div>
      </div>
      {confirm && !p.installed && inst?.state !== 'running' && (
        <div className="space-y-2 rounded-md bg-muted/50 p-2 text-xs">
          <p>This runs the official installer in the background:</p>
          <code className="block rounded bg-background px-2 py-1 font-mono">{p.installCommand}</code>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              size="sm"
              onClick={() => {
                setConfirm(false);
                void actions.installProvider(p.id);
              }}
            >
              Install now
            </Button>
          </div>
        </div>
      )}
      {inst && inst.state !== 'done' && !!inst.log.length && (
        <pre className="max-h-28 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">{inst.log.join('\n')}</pre>
      )}
    </div>
  );
}

/** Gargantua's built-in token savers: one click (after a confirm) installs them through Claude Code's plugin commands. */
function RecommendedPlugins() {
  const [list, setList] = useState<RecommendedPlugin[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => window.gargantua.recommendedPlugins().then(setList, () => setList([]));
  useEffect(() => void load(), []);
  const install = async (r: RecommendedPlugin) => {
    setConfirm(null);
    setBusy(r.id);
    const res = await window.gargantua.installPlugin(r.id).catch((e) => ({ ok: false, message: errMsg(e) }));
    setBusy(null);
    (res.ok ? toast.success : toast.error)(res.message);
    void load();
  };
  return (
    <section>
      <h3 className="text-sm font-medium">Token savers</h3>
      <p className="text-xs text-muted-foreground">Free, open-source plugins for Claude Code agents. Nothing is installed until you confirm.</p>
      {list?.map((r) => (
        <div key={r.id} className="space-y-2 border-b py-3 last:border-0">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">{r.name}{r.installed && <span className="ml-2 text-xs font-normal text-muted-foreground">Installed</span>}</div>
              <div className="text-xs text-muted-foreground">{r.what}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="sm" variant="ghost" asChild>
                <a href={r.repo} target="_blank" rel="noreferrer" title={r.repo}><ExternalLink /> GitHub</a>
              </Button>
              {r.plugin && !r.installed && (
                <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => setConfirm(r.id)}>
                  {busy === r.id ? <><Loader2 className="animate-spin" /> Installing…</> : <><Download /> Install</>}
                </Button>
              )}
            </div>
          </div>
          {confirm === r.id && (
            <div className="space-y-2 rounded-md bg-muted/50 p-2 text-xs">
              <p>This runs Claude Code's own plugin commands:</p>
              <code className="block rounded bg-background px-2 py-1 font-mono whitespace-pre-wrap">{`claude plugin marketplace add ${r.marketplace}
claude plugin install ${r.plugin} --scope user`}</code>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button size="sm" onClick={() => void install(r)}>Install now</Button>
              </div>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

/** Every skill the user has, grouped by where it comes from. Agents pick from these in their own Skills dialog. */
function InstalledSkills() {
  const [list, setList] = useState<SkillInfo[] | null>(null);
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<Set<string>>(new Set()); // collapsed by default: sources and counts at a glance
  const load = () => window.gargantua.allSkills().then(setList, () => setList([]));
  useEffect(() => void load(), []);
  const q = query.trim().toLowerCase();
  const groups = new Map<string, SkillInfo[]>();
  for (const s of list ?? []) if (!q || `${s.name} ${s.description} ${s.source}`.toLowerCase().includes(q)) groups.set(s.source, [...(groups.get(s.source) ?? []), s]);
  const toggle = (g: string) => setOpened((c) => { const n = new Set(c); if (!n.delete(g)) n.add(g); return n; });
  const addToClaude = async (s: SkillInfo) => {
    try {
      await window.gargantua.addCodexSkill(s.name);
      toast.success(`${s.name} is now a Claude skill too`);
      void load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <section className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">Installed skills{list ? ` · ${list.length}` : ''}</h3>
          <p className="text-xs text-muted-foreground">Yours, from plugins, and from Codex. Choose which ones an agent may use in that agent's ⋯ menu → Skills.</p>
        </div>
        <Input placeholder="Search skills…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 w-48" aria-label="Search skills" />
      </div>
      {!list && <p className="py-3 text-sm text-muted-foreground">Looking for skills…</p>}
      {list && !groups.size && <p className="py-3 text-sm text-muted-foreground">{q ? `No skills match “${query}”.` : 'No skills installed yet.'}</p>}
      {[...groups].map(([source, skills]) => {
        const open = !!q || opened.has(source);
        return (
          <div key={source} className="mt-2 rounded-md border">
            <button onClick={() => toggle(source)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-muted/50">
              <ChevronRight className={cn('size-4 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
              {source}
              <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{skills.length}</span>
            </button>
            {open && (
              <ul className="border-t">
                {skills.map((s) => (
                  <li key={s.id} className="flex items-start gap-3 px-3 py-2 not-last:border-b">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs font-medium">{s.name}</div>
                      <div className="line-clamp-2 text-xs text-muted-foreground">{s.description}</div>
                    </div>
                    {s.codex && <Button size="sm" variant="outline" onClick={() => void addToClaude(s)}>Add to Claude</Button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

const REPORT_TYPES = [
  { id: 'bug', label: 'Something is broken' },
  { id: 'idea', label: 'An idea' },
  { id: 'question', label: 'A question' },
  { id: 'other', label: 'Other' },
] as const;

/** Sends a problem report, idea or question to the developer. */
function ReportProblem({ email }: { email: string }) {
  const [type, setType] = useState<(typeof REPORT_TYPES)[number]['id']>('bug');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      await window.gargantua.reportProblem({ type, message: message.trim() });
      setMessage(''); // cleared only once it is sent, so a failed send keeps the text
      toast.success('Thanks! Your report was sent.');
    } catch (e) {
      toast.error(`Could not send: ${errMsg(e)}`);
    } finally {
      setSending(false);
    }
  };
  return (
    <section className="space-y-3 py-3">
      <Row title="What is it about?">
        <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
          <SelectTrigger className="w-48" aria-label="Report type"><SelectValue /></SelectTrigger>
          <SelectContent>
            {REPORT_TYPES.map((t) => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Row>
      <Textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={2000}
        rows={8}
        placeholder="What happened, and what did you expect? Steps to reproduce help a lot."
        aria-label="Report message"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Sent with the app version and system version{email ? `, and ${email} so we can reply` : ''}. No files or chats.
        </p>
        <Button size="sm" disabled={sending || !message.trim()} onClick={() => void send()}>
          {sending ? <><Loader2 className="animate-spin" /> Sending…</> : <><Send /> Send</>}
        </Button>
      </div>
    </section>
  );
}

export function SettingsDialog({ theme, setTheme }: { theme: ThemeMode; setTheme: (t: ThemeMode) => void }) {
  const { settings, settingsData: s, providers, usage, version, actions } = useApp();
  const modelName = useModelName();
  if (!s) return null;
  const usable = providers.filter((p) => p.installed && p.supported);
  const models = providers.find((p) => p.id === s.defaultProvider)?.models ?? ['default'];

  return (
    <Dialog open={settings !== null} onOpenChange={(o) => !o && actions.setSettings(null)}>
      <DialogContent className="flex h-[85vh] w-[80vw] max-w-none flex-col sm:max-w-none">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <Tabs className="min-h-0 flex-1" value={settings ?? 'general'} onValueChange={(v) => actions.setSettings(v as SettingsTab)}>
          <TabsList className="w-full">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="defaults">Agents</TabsTrigger>
            <TabsTrigger value="providers">Providers</TabsTrigger>
            <TabsTrigger value="skills">Skills</TabsTrigger>
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="shortcuts">Shortcuts</TabsTrigger>
            <TabsTrigger value="report">Report a problem</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
          <TabsContents className="min-h-0 flex-1 overflow-y-auto pr-1">
            <TabsContent value="general">
              {/* Both come from the GitHub sign-in in onboarding, so they are shown, not edited. */}
              <Row title="Your name" hint="From your GitHub account. Shown in the sidebar.">
                <span className="w-56 truncate text-right text-sm">{s.userName || '—'}</span>
              </Row>
              <Row title="Email" hint="From your GitHub account. Used for updates and replies to your reports.">
                <span className="w-56 truncate text-right text-sm">{s.email || '—'}</span>
              </Row>
              <Row title="Theme" hint="Follows your computer's setting unless you pick one.">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  value={theme}
                  onValueChange={(v) => {
                    if (!v) return;
                    setTheme(v as ThemeMode);
                    void actions.saveSettings({ theme: v as ThemeMode });
                  }}
                >
                  <ToggleGroupItem value="system">System</ToggleGroupItem>
                  <ToggleGroupItem value="light">Light</ToggleGroupItem>
                  <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
                </ToggleGroup>
              </Row>
              <Row
                title="Notifications"
                hint={`System notification when an agent finishes, needs you or hits an error while the window is not focused.${document.documentElement.dataset.platform === 'linux' ? ' Some Linux desktops show none; the in-app toast always shows.' : ''}`}
              >
                <Switch checked={s.notifications} onCheckedChange={(v) => actions.saveSettings({ notifications: v })} />
              </Row>
              <Row title="Sound" hint="A different short sound for finished, needs input and error.">
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={s.soundVolume}
                    disabled={!s.sound}
                    onChange={(e) => actions.saveSettings({ soundVolume: Number(e.target.value) })}
                    aria-label="Sound volume"
                    className="w-24 accent-foreground"
                  />
                  <Switch checked={s.sound} onCheckedChange={(v) => actions.saveSettings({ sound: v })} aria-label="Sound" />
                </div>
              </Row>
              <Row title="Message box on every pane" hint="In grid and columns. Off: only the focused pane shows it.">
                <Switch checked={s.paneInputs} onCheckedChange={(v) => actions.saveSettings({ paneInputs: v })} />
              </Row>
            </TabsContent>

            <TabsContent value="defaults">
              <Row title="Default provider" hint="Used by new workspaces. Each workspace can change it.">
                <Select value={s.defaultProvider} onValueChange={(v) => actions.saveSettings({ defaultProvider: v as ProviderId })}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {providers.map((p) => (
                      <SelectItem key={p.id} value={p.id} disabled={!usable.includes(p)}>
                        <ProviderLogo provider={p.id} className="size-3.5" /> {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row title="Default model">
                <Select value={s.defaultModel} onValueChange={(v) => actions.saveSettings({ defaultModel: v })}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {models.map((m) => <SelectItem key={m} value={m}>{modelName(m)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Row>
              <Row title="Separate copy per agent" hint="Each new agent works in its own git worktree.">
                <Switch checked={s.worktreesByDefault} onCheckedChange={(v) => actions.saveSettings({ worktreesByDefault: v })} />
              </Row>
              <Row title="Permissions" hint="How agents ask before acting. Never bypassed.">
                <Select value={s.permissionMode} onValueChange={(v) => actions.saveSettings({ permissionMode: v as PermissionMode })}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MODES.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Row>
            </TabsContent>

            <TabsContent value="providers">
              <div className="mb-1 flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => actions.refreshProviders()}>
                  <RefreshCw /> Check again
                </Button>
              </div>
              {providers.map((p) => <ProviderRow key={p.id} p={p} />)}
            </TabsContent>

            <TabsContent value="skills">
              <RecommendedPlugins />
              <InstalledSkills />
            </TabsContent>

            <TabsContent value="usage">
              <Row title="Tokens today"><span className="font-mono text-sm">{usage.tokens.toLocaleString()}</span></Row>
              <Row title="API-equivalent cost today" hint="What the same tokens would cost on the API. Your subscription covers it.">
                <span className="font-mono text-sm">${usage.costUsd.toFixed(2)}</span>
              </Row>
              <button className="pt-2 text-xs text-brand underline-offset-2 hover:underline" onClick={() => { actions.setSettings(null); actions.setStats('*'); }}>Open the usage dashboard</button>
            </TabsContent>

            <TabsContent value="shortcuts">
              {SHORTCUTS.map(([k, d]) => (
                <Row key={k} title={d}><kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{k}</kbd></Row>
              ))}
            </TabsContent>

            <TabsContent value="report">
              <ReportProblem email={s.email} />
            </TabsContent>

            <TabsContent value="about">
              <Row title="Argus" hint="Runs your installed coding agents. No AI of its own; never stores your logins.">
                <span className="font-mono text-xs text-muted-foreground">v{version}</span>
              </Row>
              <Row title="Data folder" hint="Workspaces, agents and usage totals.">
                <Button size="sm" variant="outline" onClick={() => window.gargantua.openDataFolder()}>
                  <FolderOpen /> Open
                </Button>
              </Row>
              <Row title="Onboarding" hint="Show the first-run setup again.">
                <Button size="sm" variant="outline" onClick={() => { actions.setSettings(null); void actions.resetOnboarding(); }}>
                  Reset onboarding
                </Button>
              </Row>
            </TabsContent>
          </TabsContents>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
