import { Fragment, useMemo, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { counts, diffRows, foldContext, type FileEdit, type Row } from '@/lib/diff';

const MAX_ROWS = 400;
const SIGN = { add: '+', del: '-', ctx: ' ' } as const;
const LABEL = { add: 'added line', del: 'removed line', ctx: 'unchanged line' } as const;

/**
 * GitHub-style diff of one file: line numbers, +/- signs, green/red rows, stronger marks on changed words,
 * and long unchanged stretches folded. Colours come from the --diff-* tokens in index.css.
 */
export function DiffView({
  path,
  rows,
  copyText,
  snippet,
  failed,
  binary,
  live,
  className,
}: {
  path: string;
  rows: Row[];
  copyText?: string;
  /** An edit's old/new snippet: line numbers count from 1, not the file's real lines. */
  snippet?: boolean;
  failed?: boolean;
  binary?: boolean;
  /** Still being written: cap the height and follow the newest line. */
  live?: boolean;
  className?: string;
}) {
  const stick = useStickToBottom({ initial: 'instant', resize: 'instant' });
  const folded = useMemo(() => foldContext(rows), [rows]);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const { add, del } = counts(rows);

  const shown: { row: Row; key: string }[] = [];
  folded.forEach((r, i) => {
    if (r.type === 'fold' && open.has(i)) r.rows.forEach((x, j) => shown.push({ row: x, key: `${i}.${j}` }));
    else shown.push({ row: r, key: String(i) });
  });
  const cut = !all && shown.length > MAX_ROWS;

  return (
    <div className={cn('overflow-hidden rounded-md border bg-background text-xs', className)}>
      <div className="flex items-center gap-2 border-b bg-muted/40 px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono" title={path}>{path.split(/[\\/]/).pop() || path}</span>
        {snippet && <span className="text-muted-foreground">snippet</span>}
        {failed && <span className="rounded bg-destructive/15 px-1.5 py-0.5 font-medium text-destructive">not applied</span>}
        <span className="font-mono tabular-nums text-[var(--diff-add-fg)]">+{add}</span>
        <span className="font-mono tabular-nums text-[var(--diff-del-fg)]">-{del}</span>
        {copyText !== undefined && (
          <button
            onClick={() => void navigator.clipboard.writeText(copyText).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Copy"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
        )}
      </div>
      {binary ? (
        <p className="px-3 py-2 text-muted-foreground">No text changes to show (binary file or mode change).</p>
      ) : (
        <div ref={live ? stick.scrollRef : undefined} className={cn('overflow-x-auto font-mono leading-5', live && 'max-h-80 overflow-y-auto')}>
          <div ref={live ? stick.contentRef : undefined} className="diff-rows grid min-w-max grid-cols-[auto_auto_auto_1fr]">
            {(cut ? shown.slice(0, MAX_ROWS) : shown).map(({ row: r, key }) =>
              r.type === 'fold' ? (
                r.count ? (
                  <button
                    key={key}
                    onClick={() => setOpen((s) => new Set(s).add(Number(key)))}
                    className="col-span-4 bg-muted/50 px-3 py-0.5 text-left text-muted-foreground hover:bg-muted"
                  >
                    {r.count} unchanged line{r.count > 1 ? 's' : ''}
                  </button>
                ) : (
                  <div key={key} className="col-span-4 h-2 bg-muted/50" aria-hidden />
                )
              ) : (
                <Fragment key={key}>
                  <span className={cn('px-1.5 text-right text-muted-foreground select-none', BG[r.type])}>{r.oldNo ?? ''}</span>
                  <span className={cn('px-1.5 text-right text-muted-foreground select-none', BG[r.type])}>{r.newNo ?? ''}</span>
                  <span className={cn('pl-1 select-none', BG[r.type], FG[r.type])} aria-hidden>{SIGN[r.type]}</span>
                  <span className={cn('pr-3 pl-1 whitespace-pre [tab-size:4]', BG[r.type])}>
                    <span className="sr-only">{LABEL[r.type]}: </span>
                    {r.words
                      ? r.words.map((w, k) => (w.changed ? <mark key={k} className={cn('rounded-sm text-inherit', WORD[r.type])}>{w.text}</mark> : w.text))
                      : r.text || ' '}
                  </span>
                </Fragment>
              ),
            )}
          </div>
          {cut && (
            <button onClick={() => setAll(true)} className="w-full border-t px-3 py-1 text-left text-muted-foreground hover:bg-muted">
              Show all {shown.length} lines
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const BG = { add: 'bg-[var(--diff-add-bg)]', del: 'bg-[var(--diff-del-bg)]', ctx: '' } as const;
const FG = { add: 'text-[var(--diff-add-fg)]', del: 'text-[var(--diff-del-fg)]', ctx: '' } as const;
const WORD = { add: 'bg-[var(--diff-add-word)]', del: 'bg-[var(--diff-del-word)]', ctx: '' } as const;

/** An edit tool's file changes (see toolEdits), one DiffView each. */
export function EditDiffs({ edits, failed, live }: { edits: FileEdit[]; failed?: boolean; live?: boolean }) {
  return (
    <div className="space-y-2">
      {edits.map((e, i) =>
        e.oldText.length + e.newText.length > 1_000_000 ? (
          <p key={i} className="rounded-md border px-3 py-2 text-xs text-muted-foreground">{e.path}: too large to show ({Math.round(e.newText.length / 1024)} KB)</p>
        ) : (
          <EditDiff key={i} edit={e} failed={failed} live={live} />
        ),
      )}
    </div>
  );
}

function EditDiff({ edit, failed, live }: { edit: FileEdit; failed?: boolean; live?: boolean }) {
  const rows = useMemo(() => diffRows(edit.oldText, edit.newText), [edit.oldText, edit.newText]);
  return <DiffView path={edit.path} rows={rows} copyText={edit.newText} snippet={!!edit.oldText} failed={failed} live={live} />;
}
