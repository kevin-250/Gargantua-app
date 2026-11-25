import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Clock, Coins, Cpu, Info, Layers, RefreshCw, Users } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { AgentProcess } from '../../../shared/ipc';
import type { UsageEntry } from '../../../shared/model';
import { useApp } from '../../state';
import { formatTokens, ProviderLogo } from '../agents/bits';

const DAY = 86_400_000;
// 60-30-10: series use the one accent (brand) first, then neutrals.
const SERIES = ['var(--chart-1)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-2)', 'var(--chart-5)'];

const dayKey = (t: number) => new Date(t).toLocaleDateString('sv');
const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
const hours = (ms: number) => (ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
const sum = (list: UsageEntry[], f: (u: UsageEntry) => number) => list.reduce((n, u) => n + f(u), 0);

/** % change of the last 7 days against the 7 before. */
function change(list: UsageEntry[], f: (u: UsageEntry) => number) {
  const now = Date.now();
  const last = sum(list.filter((u) => u.ts > now - 7 * DAY), f);
  const prev = sum(list.filter((u) => u.ts <= now - 7 * DAY && u.ts > now - 14 * DAY), f);
  return prev ? Math.round(((last - prev) / prev) * 100) : null;
}

function Delta({ value, label = 'vs previous 7 days' }: { value: number | null; label?: string }) {
  if (value === null) return <span className="text-xs text-muted-foreground">No earlier week to compare</span>;
  const up = value >= 0;
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className={cn('flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 font-medium', up ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400' : 'border-red-500/40 text-red-600 dark:text-red-400')}>
        {up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
        {Math.abs(value)}%
      </span>
      {label}
    </span>
  );
}

function Card({ icon, title, info, action, className, children }: { icon: ReactNode; title: string; info: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn('flex min-h-0 flex-col rounded-xl border bg-card p-5 shadow-xs', className)}>
      <header className="mb-4 flex items-center gap-2">
        <span className="text-brand [&_svg]:size-4">{icon}</span>
        <h3 className="text-sm font-semibold">{title}</h3>
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="size-3.5 text-muted-foreground" aria-label={info} />
          </TooltipTrigger>
          <TooltipContent className="max-w-60">{info}</TooltipContent>
        </Tooltip>
        {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
      </header>
      {children}
    </section>
  );
}

const SOURCE: Record<AgentProcess['source'], string> = { gargantua: 'Gargantua', terminal: 'Terminal', desktop: 'Claude desktop session', orphan: 'Orphan', other: 'Other' };
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(t: number) {
  const s = (t - Date.now()) / 1000;
  for (const [unit, n] of [['day', 86400], ['hour', 3600], ['minute', 60]] as const) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit);
  return rtf.format(Math.round(s), 'second');
}

/** Every coding-agent process on this PC, refreshed every 5 s while the Usage window is open. */
function RunningAgents() {
  const [list, setList] = useState<AgentProcess[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<AgentProcess[] | null>(null);
  const seq = useRef(0);
  const stopped = useRef(new Set<number>());

  const pending = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++seq.current; // a slower, older reply must not overwrite a newer one
    pending.current++;
    setBusy(true);
    window.gargantua
      .processes()
      // A killed process can still show in Windows' list for a moment.
      .then((l) => mine === seq.current && setList(l.filter((a) => !stopped.current.has(a.pid))))
      .catch((e) => toast.error(`Could not list processes: ${e instanceof Error ? e.message : e}`))
      .finally(() => --pending.current || setBusy(false));
  }, []);
  useEffect(() => {
    refresh();
    // A list can take several seconds on a busy PC: skip the tick instead of piling up queries.
    const t = setInterval(() => !pending.current && refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const stop = async (rows: AgentProcess[]) => {
    setBusy(true); // a stop takes a few seconds (re-check + taskkill of the whole tree)
    for (const a of rows) {
      const r = await window.gargantua.killProcess(a.pid).catch((e: unknown) => ({ ok: false as const, reason: 'error' as const, message: e instanceof Error ? e.message : String(e) }));
      if (r.ok || r.reason === 'gone') stopped.current.add(a.pid);
      if (r.ok) continue;
      if (r.reason === 'admin') toast.error(`${a.name} (PID ${a.pid}) runs as administrator. Close it in Task Manager.`);
      else if (r.reason !== 'gone') toast.error(`Could not stop ${a.name}: ${r.message}`);
    }
    refresh();
  };

  const orphans = list?.filter((a) => a.source === 'orphan') ?? [];
  const desktop = confirm?.some((a) => a.source === 'desktop');

  return (
    <Card
      icon={<Cpu />}
      title="Running agents"
      info="Coding-agent processes on this PC, including ones started in a terminal or before Gargantua opened."
      action={
        <>
        {orphans.length > 0 && (
          <Button size="sm" variant="destructive" onClick={() => setConfirm(orphans)}>
            Stop all orphans ({orphans.length})
          </Button>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Refresh" onClick={refresh} disabled={busy}>
          <RefreshCw className={cn(busy && 'animate-spin')} />
        </Button>
        </>
      }
    >
      {!list?.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{list ? 'No agents running' : 'Looking for agents…'}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 font-medium">Agent</th>
              <th className="py-2 font-medium">From</th>
              <th className="py-2 font-medium">Started</th>
              <th className="py-2 text-right font-medium">Memory</th>
              <th className="py-2 text-right font-medium">PID</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {list?.map((a) => (
              <tr key={a.pid} className={cn('border-b last:border-0', a.source === 'desktop' && 'text-muted-foreground')}>
                <td className="py-2">
                  <span className="flex items-center gap-2 font-medium">
                    <ProviderLogo provider={a.provider} className={cn('size-3.5', a.source === 'desktop' && 'opacity-50')} /> {a.name}
                  </span>
                </td>
                <td className="py-2">
                  <Badge variant={a.source === 'orphan' ? 'secondary' : 'outline'} title={a.parentName ? `Started by ${a.parentName}` : 'Its parent process is gone'}>
                    {a.source === 'other' ? (a.parentName ?? SOURCE.other) : SOURCE[a.source]}
                  </Badge>
                </td>
                <td className="py-2">{ago(a.started)}</td>
                <td className="py-2 text-right tabular-nums">{a.memory ? `${Math.round(a.memory / 1048576)} MB` : '—'}</td>
                <td className="py-2 text-right tabular-nums">{a.pid}</td>
                <td className="py-2 text-right">
                  <Button size="xs" variant="destructive" onClick={() => setConfirm([a])}>
                    Stop
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.length === 1 ? `Stop ${confirm[0].name} (PID ${confirm[0].pid})?` : `Stop ${confirm?.length} orphan agents?`}
        description={
          desktop
            ? 'This is a live Claude Code session of the Claude desktop app, maybe the one you are talking to right now. Stopping it ends that session mid-work and its unsaved progress is lost.'
            : 'The process and everything it started are closed right away. Work it has not saved is lost.'
        }
        action={desktop ? 'Stop the session anyway' : 'Stop'}
        onConfirm={() => confirm && void stop(confirm)}
        onClose={() => setConfirm(null)}
      />
    </Card>
  );
}

export function UsageDashboard() {
  const { stats, projects, actions } = useApp();
  const [log, setLog] = useState<UsageEntry[]>([]);
  const open = stats !== null;
  const scope = stats ?? '*';

  useEffect(() => {
    if (open) window.gargantua.usageLog(scope).then(setLog).catch(() => setLog([]));
  }, [open, scope]);

  const d = useMemo(() => {
    const now = Date.now();
    const month = log.filter((u) => u.ts > now - 30 * DAY);
    const days = Array.from({ length: 30 }, (_, i) => dayKey(now - (29 - i) * DAY));
    const label = (k: string) => new Date(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

    const byModel = [...month.reduce((m, u) => m.set(u.model, (m.get(u.model) ?? 0) + u.tokens), new Map<string, number>())]
      .map(([name, tokens]) => ({ name, tokens }))
      .sort((a, b) => b.tokens - a.tokens);
    const tokens = sum(month, (u) => u.tokens);

    // Agents (or workspaces in the general view) ranked by tokens; the top 3 get their own line.
    const who = (u: UsageEntry) => (scope === '*' ? (projects.find((p) => p.id === u.projectId)?.name ?? 'Removed workspace') : u.agentName);
    const byWho = [...month.reduce((m, u) => m.set(who(u), (m.get(who(u)) ?? 0) + u.tokens), new Map<string, number>())]
      .map(([name, t]) => ({ name, tokens: t, cost: sum(month.filter((u) => who(u) === name), (u) => u.costUsd), time: sum(month.filter((u) => who(u) === name), (u) => u.durationMs) }))
      .sort((a, b) => b.tokens - a.tokens);
    const top = byWho.slice(0, 3).map((w) => w.name);

    const perDay = days.map((k) => {
      const list = month.filter((u) => dayKey(u.ts) === k);
      return {
        day: label(k),
        cost: Number(sum(list, (u) => u.costUsd).toFixed(4)),
        turns: list.length,
        ...Object.fromEntries(top.map((n, i) => [`s${i}`, sum(list.filter((u) => who(u) === n), (u) => u.tokens)])),
      };
    });
    const costs = perDay.map((p) => p.cost);
    return {
      tokens,
      cost: sum(month, (u) => u.costUsd),
      time: sum(month, (u) => u.durationMs),
      turns: month.length,
      byModel,
      byWho,
      top,
      perDay,
      costMin: Math.min(...costs),
      costMax: Math.max(...costs),
      tokensChange: change(log, (u) => u.tokens),
      costChange: change(log, (u) => u.costUsd),
      turnsChange: change(log, () => 1),
    };
  }, [log, scope, projects]);

  const lineConfig = Object.fromEntries(d.top.map((n, i) => [`s${i}`, { label: n, color: SERIES[i] }])) satisfies ChartConfig;
  const modelShare = d.tokens && d.byModel[0] ? Math.round((d.byModel[0].tokens / d.tokens) * 100) : 0;
  const scopeName = scope === '*' ? 'All workspaces' : (projects.find((p) => p.id === scope)?.name ?? 'Workspace');

  return (
    <Dialog open={open} onOpenChange={(o) => !o && actions.setStats(null)}>
      <DialogContent className="flex h-[85vh] w-[80vw] max-w-none flex-col gap-0 overflow-hidden bg-secondary p-0 sm:max-w-none">
        <DialogHeader className="flex-row items-center justify-between gap-4 border-b bg-background px-6 py-4 pr-12">
          <div>
            <DialogTitle>Usage</DialogTitle>
            <DialogDescription>Last 30 days · {scopeName}. Cost is API-equivalent: your subscription covers it.</DialogDescription>
          </div>
          <Select value={scope} onValueChange={(v) => actions.setStats(v)}>
            <SelectTrigger className="w-56 bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="*">
                <Layers className="size-3.5" /> All workspaces
              </SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <ProviderLogo provider={p.provider} className="size-3.5" /> {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-6 pt-6">{open && <RunningAgents />}</div>
          {!log.length ? (
            <p className="p-10 text-center text-sm text-muted-foreground">No usage yet{scope === '*' ? '' : ' in this workspace'}. It appears here after agents finish a turn.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 p-6 lg:grid-cols-3">
              {/* Tokens: donut of model share, like the Income card */}
              <Card icon={<Coins />} title="Tokens" info="Input, output and cache tokens of every finished turn.">
                <div className="relative mx-auto aspect-square w-full max-w-56">
                  <ChartContainer config={{ tokens: { label: 'Tokens' } }} className="aspect-square w-full">
                    <PieChart>
                      <ChartTooltip content={<ChartTooltipContent nameKey="name" hideLabel />} />
                      <Pie isAnimationActive={false} data={d.byModel} dataKey="tokens" nameKey="name" innerRadius="72%" outerRadius="92%" strokeWidth={2} stroke="var(--card)">
                        {d.byModel.map((m, i) => (
                          <Cell key={m.name} fill={SERIES[i % SERIES.length]} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-xs text-muted-foreground">Total</span>
                    <span className="text-2xl font-semibold tabular-nums">{formatTokens(d.tokens)}</span>
                  </div>
                </div>
                <div className="mt-3 space-y-1 text-center">
                  <Delta value={d.tokensChange} />
                  <p className="text-xs text-muted-foreground">
                    {d.byModel[0] ? `${modelShare}% on ${d.byModel[0].name}` : ''}
                  </p>
                </div>
              </Card>

              {/* Cost: big number + line, like the Investment card */}
              <Card icon={<Coins />} title="API-equivalent cost" info="What the same tokens would cost on the Anthropic API.">
                <div className="text-4xl font-semibold tracking-tight tabular-nums">{money(d.cost)}</div>
                <div className="mt-2">
                  <Delta value={d.costChange} />
                </div>
                <div className="mt-auto flex items-center gap-3 pt-6">
                  <span className="w-14 shrink-0 text-right text-xs text-muted-foreground">
                    low
                    <br />
                    {money(d.costMin)}
                  </span>
                  <ChartContainer config={{ cost: { label: 'Cost', color: 'var(--chart-1)' } }} className="h-32 min-w-0 flex-1">
                    <LineChart data={d.perDay} margin={{ top: 8, bottom: 8, left: 4, right: 4 }}>
                      <CartesianGrid vertical horizontal={false} strokeDasharray="0" />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <XAxis dataKey="day" hide />
                      <Line isAnimationActive={false} dataKey="cost" type="stepAfter" stroke="var(--color-cost)" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ChartContainer>
                  <span className="w-14 shrink-0 text-xs text-muted-foreground">
                    high
                    <br />
                    {money(d.costMax)}
                  </span>
                </div>
              </Card>

              {/* Activity: turns per day + time */}
              <Card icon={<Clock />} title="Activity" info="Finished turns per day and total time agents spent working.">
                <div className="flex items-baseline gap-2">
                  <span className="text-4xl font-semibold tracking-tight tabular-nums">{d.turns}</span>
                  <span className="text-sm text-muted-foreground">turns · {hours(d.time)} working</span>
                </div>
                <div className="mt-2">
                  <Delta value={d.turnsChange} />
                </div>
                <ChartContainer config={{ turns: { label: 'Turns', color: 'var(--chart-1)' } }} className="mt-auto h-32 w-full pt-4">
                  <BarChart data={d.perDay} margin={{ left: 0, right: 0 }}>
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <XAxis dataKey="day" hide />
                    <Bar isAnimationActive={false} dataKey="turns" fill="var(--color-turns)" radius={2} />
                  </BarChart>
                </ChartContainer>
              </Card>

              {/* Tokens over time per agent/workspace, like the Organic Traffic card */}
              <Card
                icon={<Users />}
                title={scope === '*' ? 'Tokens by workspace' : 'Tokens by agent'}
                info="Daily tokens of the three biggest users in this view."
                className="lg:col-span-2"
              >
                <div className="flex items-baseline gap-1">
                  <span className="text-4xl font-semibold tracking-tight tabular-nums">{d.tokens.toLocaleString()}</span>
                  <span className="text-muted-foreground">tokens / 30 days</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
                  {d.top.map((n, i) => (
                    <span key={n} className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full" style={{ background: SERIES[i] }} /> {n}
                    </span>
                  ))}
                </div>
                <ChartContainer config={lineConfig} className="mt-4 h-60 w-full">
                  <LineChart data={d.perDay} margin={{ left: 0, right: 8 }}>
                    <CartesianGrid vertical={false} strokeDasharray="4 4" />
                    <XAxis dataKey="day" tickLine={false} axisLine={false} interval={6} fontSize={11} />
                    <YAxis orientation="right" tickLine={false} axisLine={false} fontSize={11} width={44} tickFormatter={(v: number) => formatTokens(v)} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    {d.top.map((_, i) => (
                      <Line isAnimationActive={false} key={i} dataKey={`s${i}`} type="monotone" stroke={`var(--color-s${i})`} strokeWidth={2.5} dot={false} />
                    ))}
                  </LineChart>
                </ChartContainer>
              </Card>

              {/* Ranked list */}
              <Card icon={<Layers />} title={scope === '*' ? 'Workspaces' : 'Agents'} info="Tokens, cost and working time in the last 30 days.">
                <ul className="space-y-3">
                  {d.byWho.slice(0, 8).map((w) => (
                    <li key={w.name} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate font-medium">{w.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {formatTokens(w.tokens)} · {money(w.cost)} · {hours(w.time)}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, (w.tokens / (d.byWho[0]?.tokens || 1)) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
