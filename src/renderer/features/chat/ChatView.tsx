import { EditDiffs } from '@/components/DiffView';
import { EmptyHero } from '@/components/empty-hero';
import { toolEdits } from '@/lib/diff';
import { Bot, Check, ChevronRight, ClipboardList, Copy, Loader2, MessageCircleQuestion, RotateCcw, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRejected,
  ConfirmationRequest,
  ConfirmationTitle,
} from '@/components/ai-elements/confirmation';
import { Conversation, ConversationContent, ConversationScrollButton } from '@/components/ai-elements/conversation';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { useEffect, useState } from 'react';
import { useStickToBottomContext } from 'use-stick-to-bottom';
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from '@/components/ai-elements/message';
import { Reasoning, ReasoningContent, ReasoningTrigger } from '@/components/ai-elements/reasoning';
import { cn } from '@/lib/utils';
import { isLive, type Agent, type ChatItem } from '../../model';
import { useApp } from '../../state';
import { TOOL_ICON } from '../agents/bits';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

const VERBS: Record<ToolItem['tool'], [string, string, string]> = {
  bash: ['Ran', 'command', 'commands'],
  read: ['Read', 'file', 'files'],
  edit: ['Edited', 'file', 'files'],
  search: ['Searched', 'time', 'times'],
  other: ['Used', 'tool', 'tools'],
};

/** "Ran 3 commands, read 2 files" */
function summary(items: ToolItem[]) {
  const parts = (Object.keys(VERBS) as ToolItem['tool'][]).flatMap((k) => {
    const n = items.filter((t) => t.tool === k).length;
    if (!n) return [];
    const [verb, one, many] = VERBS[k];
    return [`${verb.toLowerCase()} ${n} ${n === 1 ? one : many}`];
  });
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const stateIcon = (t: ToolItem) =>
  t.state === 'running' ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
  ) : t.state === 'error' ? (
    <X className="size-3.5 shrink-0 text-destructive" />
  ) : (
    <Check className="size-3.5 shrink-0 text-muted-foreground/70" />
  );

/** One step: icon + what it did, on one quiet line. Click to see the command, its output or the diff. */
function ToolRow({ item }: { item: ToolItem }) {
  const Icon = TOOL_ICON[item.tool];
  const [name, ...rest] = item.title.split(' ');
  // The row shows the first 80 characters; the full command only when it was cut off.
  const detail = typeof item.input.command === 'string' && item.input.command.length > 80 ? item.input.command : undefined;
  // An edit being written opens by itself so the diff can be watched; it folds back when the step ends.
  const live = item.state === 'running' && !!item.edits;
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={live || open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group/row flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted/60">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-muted-foreground">{name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{rest.join(' ')}</span>
        {stateIcon(item)}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 py-1.5 pl-7 pr-2">
        {detail && <pre className="overflow-x-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap">{detail}</pre>}
        {item.edits && <EditDiffs edits={item.edits} failed={item.state === 'error'} live={live} />}
        {item.output && (
          <pre className={cn('max-h-60 overflow-auto rounded-md border px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap', item.state === 'error' && 'border-destructive/30 text-destructive')}>
            {item.output}
          </pre>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Tool calls in a row fold into one line ("Ran 3 commands, read 2 files"), the current step shown while it works.
 * Open it for one row per step.
 */
function ToolGroup({ items }: { items: ToolItem[] }) {
  const running = items.find((t) => t.state === 'running');
  const failed = items.some((t) => t.state === 'error');
  if (items.length === 1) return <div className="-mx-2"><ToolRow item={items[0]} /></div>;
  return (
    <Collapsible className="-mx-2">
      <CollapsibleTrigger className="group/g flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground">
        <ChevronRight className="size-3.5 shrink-0 transition-transform duration-150 group-data-[state=open]/g:rotate-90 motion-reduce:transition-none" />
        <span className="shrink-0">{summary(items)}</span>
        {running ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
            <span className="truncate font-mono text-xs">{running.title}</span>
          </span>
        ) : failed ? (
          <span className="text-xs text-destructive">· a step failed</span>
        ) : null}
      </CollapsibleTrigger>
      <CollapsibleContent className="border-l ml-3.5 pl-1">
        {items.map((t) => <ToolRow key={t.id} item={t} />)}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** ExitPlanMode: Claude's plan, to approve (it leaves plan mode by itself) or send back. */
function PlanCard({ agentId, item }: { agentId: string; item: Extract<ChatItem, { kind: 'permission' }> }) {
  const { actions } = useApp();
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <ClipboardList className="size-4 text-amber-500" /> {item.answer ? (item.answer === 'deny' ? 'Plan sent back' : 'Plan approved') : 'Plan ready for your review'}
      </p>
      <div className="max-h-96 overflow-auto rounded-md bg-muted/40 px-3 py-2 text-sm">
        <MessageResponse>{String(item.input.plan ?? '')}</MessageResponse>
      </div>
      {!item.answer && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => actions.answerPermission(agentId, item.id, 'deny')}>
            Keep planning
          </Button>
          <Button size="sm" onClick={() => actions.answerPermission(agentId, item.id, 'allow')}>
            Approve plan
          </Button>
        </div>
      )}
    </div>
  );
}

function PermissionCard({ agentId, item }: { agentId: string; item: Extract<ChatItem, { kind: 'permission' }> }) {
  const { actions } = useApp();
  if (item.toolName === 'ExitPlanMode') return <PlanCard agentId={agentId} item={item} />;
  // Show an edit as the diff being approved, not its raw input.
  const edits = toolEdits(item.toolName, item.input);
  const approval = item.answer
    ? { id: item.id, approved: item.answer !== 'deny', reason: item.answer === 'always' ? 'Always allowed' : undefined }
    : { id: item.id };
  return (
    <Confirmation
      approval={approval}
      state={item.answer ? 'approval-responded' : 'approval-requested'}
      className="rounded-lg"
    >
      <ConfirmationTitle>
        <ConfirmationRequest>
          <span className="flex items-center gap-2 font-medium">
            <ShieldCheck className="size-4 text-amber-500" /> {item.title}
          </span>
          {edits ? <div className="mt-2"><EditDiffs edits={edits} /></div> : <code className="mt-1 block rounded-md bg-muted px-2 py-1 font-mono text-xs">{item.detail}</code>}
        </ConfirmationRequest>
        <ConfirmationAccepted>
          Allowed{item.answer === 'always' ? ' (always)' : ''}: <code className="font-mono text-xs">{item.detail}</code>
        </ConfirmationAccepted>
        <ConfirmationRejected>
          Denied: <code className="font-mono text-xs">{item.detail}</code>
        </ConfirmationRejected>
      </ConfirmationTitle>
      <ConfirmationActions>
        <ConfirmationAction variant="outline" onClick={() => actions.answerPermission(agentId, item.id, 'deny')}>
          Deny
        </ConfirmationAction>
        <ConfirmationAction variant="outline" onClick={() => actions.answerPermission(agentId, item.id, 'always')}>
          Always allow
        </ConfirmationAction>
        <ConfirmationAction onClick={() => actions.answerPermission(agentId, item.id, 'allow')}>Allow</ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  );
}

type TextItem = { id: string; text: string; ts?: number };
type Question = { question: string; header?: string; multiSelect?: boolean; options?: { label: string; description?: string }[] };

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Under a message, shown on hover: when it was sent, copy, and retry for the last thing the user asked. */
function MessageBar({ item, onRetry }: { item: TextItem; onRetry?: () => void }) {
  const copy = () => navigator.clipboard.writeText(item.text).then(() => toast.success('Copied'), () => toast.error('Could not copy'));
  return (
    <MessageActions className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none">
      {item.ts ? (
        <time dateTime={new Date(item.ts).toISOString()} title={new Date(item.ts).toLocaleString()} className="px-1 text-xs text-muted-foreground">
          {time(item.ts)}
        </time>
      ) : null}
      <MessageAction tooltip="Copy" onClick={copy}>
        <Copy className="size-3.5" />
      </MessageAction>
      {onRetry && (
        <MessageAction tooltip="Send again" onClick={onRetry}>
          <RotateCcw className="size-3.5" />
        </MessageAction>
      )}
    </MessageActions>
  );
}

/**
 * Claude's AskUserQuestion: pick one option (or several when it allows), or type your own answer.
 * The answers go back as the tool's updatedInput.answers, exactly like the terminal's picker.
 */
function QuestionCard({ agentId, item }: { agentId: string; item: Extract<ChatItem, { kind: 'permission' }> }) {
  const { actions } = useApp();
  const questions = (Array.isArray(item.input.questions) ? item.input.questions : []) as Question[];
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  // Typed text wins over a single choice; with multiSelect it is added to the picks.
  const answerOf = (q: Question) => {
    const typed = other[q.question]?.trim();
    if (typed && !q.multiSelect) return typed;
    return [...(picked[q.question] ?? []), ...(typed ? [typed] : [])].join(', ');
  };
  const toggle = (q: Question, label: string) => {
    setPicked((p) => {
      const cur = p[q.question] ?? [];
      return { ...p, [q.question]: q.multiSelect ? (cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label]) : cur[0] === label ? [] : [label] };
    });
    if (!q.multiSelect) setOther((o) => ({ ...o, [q.question]: '' }));
  };
  const ready = questions.length > 0 && questions.every((q) => answerOf(q));
  const submit = () => ready && actions.answerPermission(agentId, item.id, 'allow', Object.fromEntries(questions.map((q) => [q.question, answerOf(q)])));

  if (item.answer)
    return (
      <div className="space-y-1 rounded-lg border px-4 py-3 text-sm">
        {questions.map((q) => (
          <p key={q.question}>
            <span className="text-muted-foreground">{q.question}</span>{' '}
            <span className="font-medium">{item.answer === 'deny' ? 'Skipped' : (item.answers?.[q.question] ?? '')}</span>
          </p>
        ))}
      </div>
    );

  return (
    <form
      className="space-y-4 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="flex items-center gap-2 text-sm font-medium">
        <MessageCircleQuestion className="size-4 text-amber-500" /> {questions.length > 1 ? `${questions.length} questions for you` : 'A question for you'}
      </p>
      {questions.map((q) => {
        const sel = picked[q.question] ?? [];
        return (
          <fieldset key={q.question} className="space-y-2">
            <legend className="flex flex-wrap items-center gap-2 text-sm">
              {q.header && <Badge variant="secondary">{q.header}</Badge>}
              <span className="font-medium">{q.question}</span>
              {q.multiSelect && <span className="text-xs text-muted-foreground">Pick any</span>}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(q.options ?? []).map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={sel.includes(o.label)}
                  onClick={() => toggle(q, o.label)}
                  className={cn(
                    'rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none',
                    sel.includes(o.label) && 'border-primary bg-primary/5',
                  )}
                >
                  <span className="font-medium">{o.label}</span>
                  {o.description && <span className="mt-0.5 block text-xs text-muted-foreground">{o.description}</span>}
                </button>
              ))}
            </div>
            <Input
              aria-label={`Your own answer to: ${q.question}`}
              placeholder="Or type your own answer…"
              value={other[q.question] ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setOther((o) => ({ ...o, [q.question]: v }));
                if (v && !q.multiSelect) setPicked((p) => ({ ...p, [q.question]: [] }));
              }}
            />
          </fieldset>
        );
      })}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => actions.answerPermission(agentId, item.id, 'deny')}>
          Skip
        </Button>
        <Button type="submit" size="sm" disabled={!ready}>
          Send answer{questions.length > 1 ? 's' : ''}
        </Button>
      </div>
    </form>
  );
}

/** Jumps to the newest message whenever the user sends one, even if they had scrolled up. */
function ScrollOnSend({ sent }: { sent: number }) {
  const { scrollToBottom } = useStickToBottomContext();
  useEffect(() => {
    if (sent) void scrollToBottom();
  }, [sent]);
  return null;
}

/** Consecutive tool calls become one group. */
function groupTools(chat: ChatItem[]): (ChatItem | ToolItem[])[] {
  const out: (ChatItem | ToolItem[])[] = [];
  for (const c of chat) {
    const last = out.at(-1);
    if (c.kind === 'tool') Array.isArray(last) ? last.push(c) : out.push([c]);
    else out.push(c);
  }
  return out;
}

export function ChatView({ agent, compact }: { agent: Agent; compact?: boolean }) {
  const { actions } = useApp();
  const last = agent.chat.at(-1);
  const busy = agent.status === 'working' || agent.status === 'starting' || agent.status === 'waiting';
  const lastUser = agent.chat.findLast((c) => c.kind === 'user') as { id: string; text: string } | undefined;
  const lastUserId = lastUser?.id;
  // Something visible while the agent works: a running tool card already says so, everything else gets this line.
  const thinking = (agent.status === 'working' || agent.status === 'starting') && !(last?.kind === 'tool' && last.state === 'running') && !(last && isLive(last));
  return (
    <Conversation className="min-h-0">
      {/* Outside the message column so the dots cover the whole pane. */}
      {agent.chat.length === 0 && !agent.setup && (
        <EmptyHero
          className="absolute inset-0"
          title={`Hi, I'm ${agent.name}`}
          description="Tell me what to build, fix or explain in this workspace. Type below to start."
        />
      )}
      <ConversationContent className={cn('mx-auto w-full gap-4', compact ? 'p-3' : 'max-w-3xl p-6')}>
        {agent.setup && <SetupCard agent={agent} />}
        {groupTools(agent.chat).map((item) => {
          if (Array.isArray(item)) return <ToolGroup key={item[0].id} items={item} />;
          switch (item.kind) {
            case 'user':
              return (
                <Message key={item.id} from="user" className="group flex-col items-end">
                  <MessageContent>{item.text}{item.images ? <span className="block text-xs opacity-70">{item.images} image{item.images > 1 ? 's' : ''} attached</span> : null}</MessageContent>
                  {item.queued && <span className="text-xs text-muted-foreground">Queued: starts when the current turn ends</span>}
                  <MessageBar item={item} onRetry={item.id === lastUserId && !busy ? () => actions.sendMessage(agent.id, item.text) : undefined} />
                </Message>
              );
            case 'assistant':
              return (
                <Message key={item.id} from="assistant" className="group flex-col items-start">
                  <MessageContent>
                    <MessageResponse>{item.text}</MessageResponse>
                  </MessageContent>
                  {!isLive(item) && <MessageBar item={item} />}
                </Message>
              );
            case 'error':
              return (
                <p key={item.id} className="flex items-start gap-2 rounded-md border border-destructive/30 px-3 py-2 text-sm text-destructive">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" /> <span className="flex-1">{item.text}</span>
                  {item === last && lastUser && !busy && (
                    <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => actions.sendMessage(agent.id, lastUser.text)}>
                      <RotateCcw className="size-3.5" /> Retry
                    </Button>
                  )}
                </p>
              );
            case 'reasoning':
              return (
                <Reasoning key={item.id} isStreaming={isLive(item)} defaultOpen={isLive(item)}>
                  <ReasoningTrigger />
                  <ReasoningContent>{item.text}</ReasoningContent>
                </Reasoning>
              );
            case 'permission':
              return item.toolName === 'AskUserQuestion' ? (
                <QuestionCard key={item.id} agentId={agent.id} item={item} />
              ) : (
                <PermissionCard key={item.id} agentId={agent.id} item={item} />
              );
            case 'delegation':
              return <DelegationCard key={item.id} agent={agent} item={item} />;
          }
        })}
        {thinking && (
          <div role="status" className="text-sm">
            <Shimmer duration={1.5}>{agent.status === 'starting' ? 'Starting…' : 'Thinking…'}</Shimmer>
          </div>
        )}
      </ConversationContent>
      <ScrollOnSend sent={agent.chat.filter((c) => c.kind === 'user').length} />
      <ConversationScrollButton />
    </Conversation>
  );
}

function SetupCard({ agent }: { agent: Agent }) {
  const { actions } = useApp();
  const st = agent.setup!;
  const label = st.state === 'running' ? 'Setting up…' : st.state === 'done' ? 'Setup finished' : 'Setup failed';
  return (
    <Collapsible defaultOpen={st.state !== 'done'} className="rounded-lg border">
      <div className="flex items-center gap-2 px-3 py-2 text-sm">
        {st.state === 'running' && <Loader2 className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />}
        {st.state === 'failed' && <TriangleAlert className="size-4 text-destructive" />}
        <CollapsibleTrigger className="flex-1 text-left font-medium">{label}</CollapsibleTrigger>
        {st.state === 'failed' && (
          <Button size="sm" variant="outline" onClick={() => actions.retrySetup(agent.id)}>
            <RotateCcw /> Retry setup
          </Button>
        )}
      </div>
      <CollapsibleContent>
        <pre className="max-h-56 overflow-auto border-t bg-muted/40 px-3 py-2 font-mono text-xs whitespace-pre-wrap">{st.log.join('\n') || '…'}</pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One line per subagent the session started; opens that run (its own steps), like switching to it in the terminal. */
function DelegationCard({ agent, item }: { agent: Agent; item: Extract<ChatItem, { kind: 'delegation' }> }) {
  const { actions } = useApp();
  const steps = agent.runs?.[item.id]?.chat.length ?? 0;
  return (
    <button
      onClick={() => actions.openRun(agent.id, item.id)}
      className="flex w-full items-center gap-2.5 rounded-lg border bg-secondary/50 px-3 py-2 text-left text-sm transition-[background-color] duration-150 ease-smooth hover:bg-secondary motion-reduce:transition-none"
    >
      <Bot className="size-4 shrink-0 text-brand" />
      <span className="shrink-0 font-medium">{item.agentType}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.description}</span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {item.state === 'running' ? <Loader2 className="inline size-3.5 animate-spin motion-reduce:animate-none" /> : item.state === 'error' ? 'failed' : item.state}
        {steps ? ` · ${steps} steps` : ''}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}
