import { useEffect, useState } from 'react';
import { Download, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import { Tabs, TabsContent, TabsContents, TabsList, TabsTrigger } from '@/components/animate-ui/components/radix/tabs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ProviderId } from '../../../shared/events';
import type { ThemeMode } from '../../../shared/ipc';
import type { PermissionMode, ProviderStatus } from '../../../shared/model';
import { useApp, type SettingsTab } from '../../state';
import { ProviderLogo } from '../agents/bits';

const SHORTCUTS: [string, string][] = [
  ['Ctrl+K', 'Search and commands'],
  ['Ctrl+B', 'Collapse sidebar'],
  ['Ctrl+1 … 8', 'Focus agent pane'],
  ['Enter', 'Send message'],
  ['Shift+Enter', 'New line'],
];

const MODES: { id: PermissionMode; label: string }[] = [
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

export function SettingsDialog({ theme, setTheme }: { theme: ThemeMode; setTheme: (t: ThemeMode) => void }) {
  const { settings, settingsData: s, providers, usage, version, actions } = useApp();
  const [name, setName] = useState(s?.userName ?? '');
  const [email, setEmail] = useState(s?.email ?? '');
  useEffect(() => {
    setName(s?.userName ?? '');
    setEmail(s?.email ?? '');
  }, [s?.userName, s?.email, settings]);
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
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="shortcuts">Shortcuts</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
          <TabsContents className="min-h-0 flex-1 overflow-y-auto pr-1">
            <TabsContent value="general">
              <Row title="Your name" hint="Shown in the sidebar.">
                <Input className="w-56" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => actions.saveSettings({ userName: name.trim() })} />
              </Row>
              <Row title="Email" hint="Optional. Stays on this PC.">
                <Input className="w-56" type="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => actions.saveSettings({ email: email.trim() })} />
              </Row>
              <Row title="Theme" hint="Follows Windows unless you pick one.">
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
              <Row title="Notifications" hint="Windows notification when an agent waits for you.">
                <Switch checked={s.notifications} onCheckedChange={(v) => actions.saveSettings({ notifications: v })} />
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
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {models.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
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

            <TabsContent value="about">
              <Row title="Gargantua" hint="Runs your installed coding agents. No AI of its own; never stores your logins.">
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
