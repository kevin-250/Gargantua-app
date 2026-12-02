import { useEffect, useState } from 'react';
import { BookOpen, FilePen, Puzzle, Search, SquareTerminal, Wrench } from 'lucide-react';
import { cn } from '@/lib/utils';

/** This turn's and the session's working time, ticking each second during a turn; from timestamps so a throttled window can't drift. */
export function useWorkTime(agent: Pick<Agent, 'turnStartedAt' | 'workMs'>) {
  const [now, setNow] = useState(Date.now);
  const start = agent.turnStartedAt;
  useEffect(() => {
    if (!start) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [start]);
  const turn = start ? Math.max(0, now - start) : 0;
  return { turn, total: (agent.workMs ?? 0) + turn };
}
import type { AgentStatus } from '../../../shared/events';
import type { Agent, GroupColor, ToolKind } from '../../model';

/** Muted group colours: a tinted chip and a thin line. Everything else stays neutral. */
export const GROUP_COLORS: Record<GroupColor, { chip: string; line: string; dot: string }> = {
  grey: { chip: 'bg-zinc-500/12 text-zinc-700 dark:text-zinc-300', line: 'bg-zinc-400', dot: 'bg-zinc-400' },
  orange: { chip: 'bg-orange-500/12 text-orange-800 dark:text-orange-300', line: 'bg-orange-400/80', dot: 'bg-orange-400' },
  blue: { chip: 'bg-blue-500/12 text-blue-800 dark:text-blue-300', line: 'bg-blue-400/80', dot: 'bg-blue-400' },
  green: { chip: 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300', line: 'bg-emerald-400/80', dot: 'bg-emerald-400' },
  purple: { chip: 'bg-violet-500/12 text-violet-800 dark:text-violet-300', line: 'bg-violet-400/80', dot: 'bg-violet-400' },
  pink: { chip: 'bg-pink-500/12 text-pink-800 dark:text-pink-300', line: 'bg-pink-400/80', dot: 'bg-pink-400' },
  red: { chip: 'bg-red-500/12 text-red-800 dark:text-red-300', line: 'bg-red-400/80', dot: 'bg-red-400' },
  yellow: { chip: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300', line: 'bg-yellow-400/80', dot: 'bg-yellow-400' },
};

/** The one skills icon (pills, add-skill search, skills menu). Swap it here to change it everywhere. */
export const SkillIcon = Puzzle;

// Colours and animation live in index.css (.status-dot, --status-*).
const STATUS: Record<AgentStatus, { label: string; pulse?: true; ring?: true }> = {
  starting: { label: 'Starting', pulse: true },
  working: { label: 'Working', pulse: true },
  waiting: { label: 'Waiting for you', ring: true },
  done: { label: 'Done' },
  error: { label: 'Error', ring: true },
  stopped: { label: 'Stopped' },
};

export const statusLabel = (s: AgentStatus) => STATUS[s].label;

export function StatusDot({ status, className }: { status: AgentStatus; className?: string }) {
  const s = STATUS[status];
  return (
    <span
      className={cn('status-dot inline-flex shrink-0 rounded-full', className)}
      style={{ '--c': `var(--status-${status})` } as React.CSSProperties}
      data-pulse={s.pulse}
      data-ring={s.ring}
    >
      <span className="sr-only">{s.label}</span>
    </span>
  );
}

export function AgentAvatar({ agent, size = 'md' }: { agent: Pick<Agent, 'name' | 'provider'>; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md bg-muted font-medium text-muted-foreground',
        size === 'md' ? 'size-6 text-[10px]' : 'size-5 text-[9px]',
      )}
      title={agent.provider}
      aria-hidden
    >
      {agent.name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export const TOOL_ICON: Record<ToolKind, typeof BookOpen> = {
  read: BookOpen,
  edit: FilePen,
  bash: SquareTerminal,
  search: Search,
  other: Wrench,
};

import claudeLogo from '../../assets/providers/claude.svg';
import openaiLogo from '../../assets/providers/openai.svg';
import geminiLogo from '../../assets/providers/googlegemini.svg';
import cursorLogo from '../../assets/providers/cursor.svg';
import type { ProviderId } from '../../../shared/events';

const LOGOS: Partial<Record<ProviderId, { src: string; color: string }>> = {
  claude: { src: claudeLogo, color: 'bg-[#D97757]' },
  codex: { src: openaiLogo, color: 'bg-foreground' },
  gemini: { src: geminiLogo, color: 'bg-[#3186FF]' },
  cursor: { src: cursorLogo, color: 'bg-foreground' },
};

/** The provider's real logo, drawn as a mask so it follows the theme. */
export function ProviderLogo({ provider, className }: { provider?: ProviderId; className?: string }) {
  const logo = LOGOS[provider ?? 'claude'];
  if (!logo) return <span className={cn('inline-block size-4 rounded bg-muted', className)} />;
  return (
    <span
      role="img"
      aria-label={provider}
      className={cn('inline-block size-4 shrink-0', logo.color, className)}
      style={{ mask: `url("${logo.src}") center / contain no-repeat`, WebkitMask: `url("${logo.src}") center / contain no-repeat` }}
    />
  );
}

export const formatTokens = (n = 0) => (n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(1)}M`);
