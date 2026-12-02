import { useEffect, useState } from 'react';
import { Bot, Coins, Loader2, RefreshCw } from 'lucide-react';
import type { ProviderId } from '../shared/events';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useTheme } from '@/hooks/use-theme';
import { AgentTabs } from './features/agents/AgentTabs';
import { AgentViews, visibleAgents } from './features/agents/AgentViews';
import { CreateAgentsDialog } from './features/agents/CreateAgentsDialog';
import { EmptyState } from './features/home/EmptyState';
import { AppSidebar } from './features/shell/AppSidebar';
import { AddWorkspaceDialog } from './features/shell/AddWorkspaceDialog';
import { CommandPalette } from './features/shell/CommandPalette';
import { SettingsDialog } from './features/shell/SettingsDialog';
import { UsageDashboard } from './features/stats/UsageDashboard';
import { TasksDialog } from './features/tasks/TasksDialog';
import { Onboarding } from './features/onboarding/Onboarding';
import logo from '../../assets/icon.png';
import { formatTokens, ProviderLogo } from './features/agents/bits';
import type { Agent } from './model';
import { AppStateProvider, useApp, useProject } from './state';
import { modKey } from '@/lib/utils';

function AgentsScreen() {
  const { actions, bell } = useApp();
  const project = useProject();
  const collapsed = new Set(project.environments.filter((e) => e.collapsed).map((e) => e.id));
  const open = project.tabs.map((id) => project.agents.find((a) => a.id === id)).filter((a): a is Agent => !!a);
  const shown = visibleAgents(open, collapsed);

  // Ctrl+1…8 (⌘1…8 on macOS) focuses a pane.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (modKey(e) && n >= 1 && n <= 8 && shown[n - 1]) {
        e.preventDefault();
        actions.setActiveAgentId(shown[n - 1].id);
      }
      // Mod+Shift+U: the agent that most recently wanted you.
      const next = modKey(e) && e.shiftKey && e.key.toLowerCase() === 'u' && bell.find((b) => !b.read);
      if (next) {
        e.preventDefault();
        actions.openAgent(next.agentId);
        actions.markBellRead([next.id]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, actions, bell]);

  if (project.agents.length === 0) return <EmptyState />;
  return (
    <>
      <AgentTabs />
      {shown.length ? (
        <AgentViews agents={shown} />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">No open tabs. Pick an agent in the sidebar.</p>
      )}
    </>
  );
}

/**
 * Our own title bar: drags the window. Windows draws min/max/close over its right end (titleBarOverlay),
 * macOS its traffic lights at the left (hence the inset). Linux keeps the system frame, so none of ours.
 */
function TitleBar() {
  if (window.gargantua.platform === 'linux') return null;
  return (
    <header className="flex h-(--titlebar-h) shrink-0 items-center gap-2 bg-sidebar pr-3 pl-[calc(0.75rem+var(--titlebar-inset))] text-xs font-medium text-sidebar-foreground/80 select-none [app-region:drag]">
      <img src={logo} alt="" className="size-4" />
      Argus
    </header>
  );
}

/** 2h 48m, 4d 6h, 12m */
function untilReset(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

/** Bottom status bar: each provider's plan usage (short window bar, then % and time to reset per window), today's usage, agents working. */
function StatusBar() {
  const { limits, usage, projects, actions } = useApp();
  const [now, setNow] = useState(Date.now);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const agents = projects.flatMap((p) => p.agents);
  const working = agents.filter((a) => a.status === 'working' || a.status === 'starting').length;
  // A window whose reset time has passed starts again from 0.
  const live = (w: { used: number; resetsAt?: number }) => (w.resetsAt && w.resetsAt < now ? { used: 0 } : w);
  const item = 'flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-sidebar-accent hover:text-sidebar-foreground';
  return (
    // z-20: always above the fixed sidebar (z-10).
    <footer className="relative z-20 flex h-(--statusbar-h) shrink-0 items-center gap-3 border-t bg-sidebar px-2 text-xs tabular-nums text-sidebar-foreground/80 select-none">
      {(Object.entries(limits) as [ProviderId, NonNullable<(typeof limits)[ProviderId]>][]).map(([id, l]) => {
        const windows = l.windows.map(live);
        const first = windows[0]?.used ?? 0;
        const names = ['short window', 'weekly window'];
        return (
          <button
            key={id}
            className={item}
            onClick={() => actions.setStats('*')}
            title={windows.map((w, i) => `${names[i] ?? 'window'}: ${w.used}% used${w.resetsAt ? `, resets in ${untilReset(w.resetsAt - now)}` : ''}`).join('\n')}
          >
            <ProviderLogo provider={id} className="size-3.5" />
            <span className="h-1.5 w-10 overflow-hidden rounded-full bg-sidebar-foreground/15" aria-hidden>
              <span className={`block h-full rounded-full ${first >= 90 ? 'bg-red-500' : 'bg-sidebar-foreground/70'}`} style={{ width: `${Math.min(100, first)}%` }} />
            </span>
            {windows.map((w, i) => (
              <span key={i}>
                {i > 0 && '· '}
                {w.used}%{w.resetsAt ? ` ${untilReset(w.resetsAt - now)}` : ''}
              </span>
            ))}
          </button>
        );
      })}
      <button
        className={item}
        disabled={refreshing}
        onClick={() => {
          setRefreshing(true);
          void window.gargantua.refreshLimits().finally(() => setRefreshing(false));
        }}
        title="Refresh plan usage"
        aria-label="Refresh plan usage"
      >
        <RefreshCw className={`size-3 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      </button>
      <span className="ml-auto flex items-center gap-1">
        <button className={item} onClick={() => actions.setStats('*')} title="Tokens and cost today">
          <Coins className="size-3" /> {formatTokens(usage.tokens)} · ${usage.costUsd.toFixed(2)}
        </button>
        <span className={item} title="Agents working / all agents">
          {working ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <Bot className="size-3" />}
          {working}/{agents.length}
        </span>
      </span>
    </footer>
  );
}

function Shell() {
  const { project, loaded, showOnboarding } = useApp();
  const [theme, setTheme] = useTheme();
  return (
    <div className="flex h-screen flex-col bg-background">
      <TitleBar />
      <div className="relative min-h-0 flex-1">
        {/* Nothing of the app shows until it has loaded, and only the onboarding card shows until it is finished. */}
        {!loaded || showOnboarding ? (
          <>
            {showOnboarding && <Onboarding theme={theme} setTheme={setTheme} />}
            <Toaster position="bottom-right" theme={theme} />
          </>
        ) : (
          <SidebarProvider className="h-full">
            <AppSidebar theme={theme} setTheme={setTheme} />
            <SidebarInset className="min-w-0 overflow-hidden">
              <div className="flex min-h-0 flex-1">
                <div className="flex min-w-0 flex-1 flex-col">{project ? <AgentsScreen /> : <EmptyState />}</div>
              </div>
            </SidebarInset>
            <CreateAgentsDialog />
            <AddWorkspaceDialog />
            <CommandPalette />
            <SettingsDialog theme={theme} setTheme={setTheme} />
            <UsageDashboard />
            <TasksDialog />
            <Toaster position="bottom-right" theme={theme} />
          </SidebarProvider>
        )}
      </div>
      {loaded && !showOnboarding && <StatusBar />}
    </div>
  );
}

export default function App() {
  return (
    <TooltipProvider>
      <AppStateProvider>
        <Shell />
      </AppStateProvider>
    </TooltipProvider>
  );
}
