import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useRef, useState, type ReactNode } from 'react';
import { ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from '@/components/ai-elements/prompt-input';
import { mentionAt, rankFiles } from '@/lib/mention';
import { cn } from '@/lib/utils';
import type { ImageInput } from '../../../shared/events';

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

// Same gap on every side: offsets count from inside the 1px border, so (48px - 32px button) / 2 = 8px; compact (40 - 28) / 2 = 6px.
const button =
  'flex size-8 items-center justify-center rounded-[10px] bg-foreground text-background transition-[background-color,transform] duration-150 ease-smooth hover:bg-foreground/80 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none motion-safe:active:scale-[0.94] motion-reduce:transition-none';

/**
 * Message box: text and one button. The button sends, or stops the current turn while the agent works
 * (like Esc in the terminal). Pasted images go along (Claude only); @ opens a picker of the agent's files.
 */
export function PromptBox({
  onSend,
  onStop,
  busy,
  compact,
  placeholder = 'Message…',
  listFiles,
  images = false,
  tools,
  attach = false,
  onTyping,
}: {
  onSend: (text: string, images: ImageInput[]) => void;
  /** Shows the attach button: picked files go into the message as paths, and the agent reads them. */
  attach?: boolean;
  /** Called when the box goes from empty to having text (to warm the agent up). */
  onTyping?: () => void;
  /** Files for @ mentions; omit to turn the picker off. */
  listFiles?: () => Promise<string[]>;
  images?: boolean;
  /** Extra buttons left of Send (e.g. the agent's skills menu). */
  tools?: ReactNode;
  onStop?: () => void;
  busy?: boolean;
  compact?: boolean;
  placeholder?: string;
}) {
  const files = useRef<string[] | null>(null);
  const [mention, setMention] = useState<{ start: number; hits: string[]; index: number } | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);

  const typed = useRef(false);
  // Attached files show as pills and go into the message as paths when it is sent.
  const [attached, setAttached] = useState<string[]>([]);
  const attachFiles = async (form: HTMLFormElement | null) => {
    const paths = await window.gargantua.pickFiles().catch(() => [] as string[]);
    if (!paths.length) return;
    setAttached((a) => [...new Set([...a, ...paths])]);
    onTyping?.();
    form?.querySelector('textarea')?.focus();
  };

  const onInput = async (el: HTMLTextAreaElement) => {
    box.current = el;
    if (el.value && !typed.current) onTyping?.();
    typed.current = !!el.value;
    const m = listFiles && mentionAt(el.value, el.selectionStart);
    if (!m) return setMention(null);
    // Fresh list each time the picker opens: agents create files as they work.
    if (!mention || !files.current) files.current = await listFiles!().catch(() => []);
    const hits = rankFiles(files.current, m.query);
    setMention(hits.length ? { start: m.start, hits, index: 0 } : null);
  };
  const pick = (path: string) => {
    const el = box.current;
    if (!el || !mention) return;
    el.setRangeText(`@${path} `, mention.start, el.selectionStart, 'end');
    setMention(null);
    el.focus();
  };
  // Runs before the textarea's own keys (Enter sends), only while the picker is open.
  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (!mention) return;
    const move = (d: number) => setMention({ ...mention, index: (mention.index + d + mention.hits.length) % mention.hits.length });
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter' || e.key === 'Tab') pick(mention.hits[mention.index]);
    else if (e.key === 'Escape') setMention(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <PromptInput
      accept={IMAGE_TYPES}
      maxFiles={images ? 5 : 0}
      maxFileSize={5 * 1024 * 1024}
      onError={(err) => toast.error(images ? err.message : 'Images work with Claude agents only.')}
      onSubmit={(msg) => {
        const imgs = msg.files.flatMap((f) => {
          const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(f.url ?? '');
          return m ? [{ mediaType: m[1] as ImageInput['mediaType'], data: m[2] }] : [];
        });
        typed.current = false; // the box is cleared on send
        const files = attached.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join('\n');
        const text = [files, msg.text.trim()].filter(Boolean).join('\n\n');
        if (text || imgs.length) onSend(text, imgs);
        setAttached([]);
      }}
      className={cn(
        'relative',
        '[&_[data-slot=input-group]]:rounded-2xl [&_[data-slot=input-group]]:border-input [&_[data-slot=input-group]]:bg-background [&_[data-slot=input-group]]:shadow-sm',
        'dark:[&_[data-slot=input-group]]:bg-secondary [&_[data-slot=input-group]]:has-[textarea:focus]:border-ring',
      )}
    >
      {mention && (
        <ul role="listbox" aria-label="Files" className="absolute bottom-full left-2 z-20 mb-1 w-96 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg border bg-popover py-1 text-sm shadow-md">
          {mention.hits.map((p, i) => (
            <li
              key={p}
              role="option"
              aria-selected={i === mention.index}
              onMouseDown={(e) => (e.preventDefault(), pick(p))}
              className={cn('flex cursor-pointer items-center gap-2 px-2.5 py-1', i === mention.index && 'bg-muted')}
            >
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-mono text-xs">{p}</span>
            </li>
          ))}
        </ul>
      )}
      <PromptInputAttachments>{(f) => <PromptInputAttachment data={f} />}</PromptInputAttachments>
      {attached.length > 0 && (
        <div className="flex w-full flex-wrap gap-1.5 px-3 pt-2.5">
          {attached.map((p) => {
            const name = p.split(/[\\/]/).pop() ?? p;
            return (
              <Tooltip key={p}>
                <TooltipTrigger asChild>
                  <span className="inline-flex h-6 max-w-56 items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 pr-1 pl-2 text-xs font-medium text-sky-700 dark:text-sky-300">
                    <FileText className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      onClick={() => setAttached((a) => a.filter((x) => x !== p))}
                      className="rounded-full p-0.5 hover:bg-sky-500/20"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-md break-all">{p}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      )}
      <PromptInputBody onKeyDownCapture={onKeyDownCapture} onInput={(e) => void onInput(e.target as HTMLTextAreaElement)}>
        <PromptInputTextarea
          placeholder={placeholder}
          className={cn(
            'min-h-12 px-4 pt-3.5 pr-14 text-[15px] text-foreground placeholder:text-muted-foreground',
            compact && 'min-h-10 pt-2.5 text-sm',
            tools && 'pr-24',
          )}
        />
      </PromptInputBody>
      <PromptInputFooter className={cn('absolute w-auto gap-1 p-0', compact ? 'right-1.5 bottom-1.5' : 'right-2 bottom-2')}>
        {attach && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Attach files"
                onClick={(e) => void attachFiles(e.currentTarget.closest('form'))}
                className={cn('flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground', compact && 'size-7')}
              >
                <Paperclip className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">Attach files (the agent reads them from their path)</TooltipContent>
          </Tooltip>
        )}
        {tools}
        {busy && onStop ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop"
                className={cn(button, 'bg-destructive text-white hover:bg-destructive/85', compact && 'size-7')}
              >
                <Square className="size-3 fill-current" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">Stop this turn (like Esc in the terminal)</TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <PromptInputSubmit aria-label="Send" className={cn(button, compact && 'size-7')}>
                <ArrowUp className="size-4" strokeWidth={2.25} />
              </PromptInputSubmit>
            </TooltipTrigger>
            <TooltipContent side="top">Send (Enter)</TooltipContent>
          </Tooltip>
        )}
      </PromptInputFooter>
    </PromptInput>
  );
}
