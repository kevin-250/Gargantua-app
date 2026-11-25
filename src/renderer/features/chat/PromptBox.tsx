import { ArrowUp, Square } from 'lucide-react';
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from '@/components/ai-elements/prompt-input';
import { cn } from '@/lib/utils';

// Same gap on every side: offsets count from inside the 1px border, so (48px - 32px button) / 2 = 8px; compact (40 - 28) / 2 = 6px.
const button =
  'flex size-8 items-center justify-center rounded-[10px] bg-foreground text-background transition-[background-color,transform] duration-150 ease-smooth hover:bg-foreground/80 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none motion-safe:active:scale-[0.94] motion-reduce:transition-none';

/**
 * Message box: text and one button. The button sends, or stops the current turn while the agent works
 * (like Esc in the terminal).
 */
export function PromptBox({
  onSend,
  onStop,
  busy,
  compact,
  placeholder = 'Message…',
}: {
  onSend: (text: string) => void;
  onStop?: () => void;
  busy?: boolean;
  compact?: boolean;
  placeholder?: string;
}) {
  return (
    <PromptInput
      onSubmit={(msg) => {
        if (msg.text.trim()) onSend(msg.text.trim());
      }}
      className={cn(
        'relative',
        '[&_[data-slot=input-group]]:rounded-2xl [&_[data-slot=input-group]]:border-input [&_[data-slot=input-group]]:bg-background [&_[data-slot=input-group]]:shadow-sm',
        'dark:[&_[data-slot=input-group]]:bg-secondary [&_[data-slot=input-group]]:has-[textarea:focus]:border-ring',
      )}
    >
      <PromptInputBody>
        <PromptInputTextarea
          placeholder={placeholder}
          className={cn(
            'min-h-12 px-4 pt-3.5 pr-14 text-[15px] text-foreground placeholder:text-muted-foreground',
            compact && 'min-h-10 pt-2.5 text-sm',
          )}
        />
      </PromptInputBody>
      <PromptInputFooter className={cn('absolute w-auto p-0', compact ? 'right-1.5 bottom-1.5' : 'right-2 bottom-2')}>
        {busy && onStop ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            title="Stop this turn (like Esc in the terminal)"
            className={cn(button, 'bg-destructive text-white hover:bg-destructive/85', compact && 'size-7')}
          >
            <Square className="size-3 fill-current" />
          </button>
        ) : (
          <PromptInputSubmit aria-label="Send" title="Send (Enter)" className={cn(button, compact && 'size-7')}>
            <ArrowUp className="size-4" strokeWidth={2.25} />
          </PromptInputSubmit>
        )}
      </PromptInputFooter>
    </PromptInput>
  );
}
