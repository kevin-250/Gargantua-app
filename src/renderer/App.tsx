import { useEffect } from 'react';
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
import { Onboarding } from './features/onboarding/Onboarding';
import logo from '../../assets/icon.svg';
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
      Gargantua
    </header>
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
            <Toaster position="bottom-right" theme={theme} />
          </SidebarProvider>
        )}
      </div>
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
