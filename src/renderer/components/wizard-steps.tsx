import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Step indicator for the Next/Back dialogs (Add workspace, Create agents). */
export function WizardSteps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Steps">
      {steps.map((s, i) => (
        <li key={s} aria-current={i === current ? 'step' : undefined} className={cn('flex items-center gap-2', i === current && 'font-medium text-foreground')}>
          <span
            className={cn(
              'flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums',
              i < current && 'border-transparent bg-muted text-foreground',
              i === current && 'border-primary bg-primary text-primary-foreground',
            )}
          >
            {i < current ? <Check className="size-3" /> : i + 1}
          </span>
          {s}
          {i < steps.length - 1 && <span className="h-px w-4 bg-border" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}
