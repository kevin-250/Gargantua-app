import { diffLines, diffWordsWithSpace, parsePatch } from 'diff';

/** One file change as old and new text (an Edit's snippet, or a whole new file). */
export type FileEdit = { path: string; oldText: string; newText: string };
export type Word = { text: string; changed?: boolean };
export type Row =
  | { type: 'ctx' | 'add' | 'del'; oldNo?: number; newNo?: number; text: string; words?: Word[] }
  | { type: 'fold'; count: number; rows: Row[] };

const split = (s: string) => {
  const lines = s.replace(/\r\n?/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
};

/** Pairs the i-th removed line with the i-th added line of one change and marks the words that differ. */
function markWords(dels: Row[], adds: Row[]) {
  const n = Math.min(dels.length, adds.length);
  for (let i = 0; i < n; i++) {
    const d = dels[i] as Extract<Row, { text: string }>, a = adds[i] as Extract<Row, { text: string }>;
    const parts = diffWordsWithSpace(d.text, a.text);
    // A line that changed almost everywhere reads better without word marks.
    const same = parts.filter((p) => !p.added && !p.removed).reduce((s, p) => s + p.value.length, 0);
    if (same < Math.min(d.text.length, a.text.length) * 0.3) continue;
    d.words = parts.filter((p) => !p.added).map((p) => ({ text: p.value, changed: p.removed }));
    a.words = parts.filter((p) => !p.removed).map((p) => ({ text: p.value, changed: p.added }));
  }
}

/** Rows for old → new, numbered from start (1 for an edit snippet, whose real offset we don't know). */
export function diffRows(oldText: string, newText: string, start = 1): Row[] {
  const rows: Row[] = [];
  let o = start, n = start;
  let dels: Row[] = [], adds: Row[] = [];
  const flush = () => (markWords(dels, adds), (dels = []), (adds = []));
  for (const part of diffLines(oldText.replace(/\r\n?/g, '\n'), newText.replace(/\r\n?/g, '\n'))) {
    for (const text of split(part.value)) {
      if (part.removed) rows.push(dels[dels.push({ type: 'del', oldNo: o++, text }) - 1]);
      else if (part.added) rows.push(adds[adds.push({ type: 'add', newNo: n++, text }) - 1]);
      else (flush(), rows.push({ type: 'ctx', oldNo: o++, newNo: n++, text }));
    }
  }
  flush();
  return rows;
}

/** A unified diff (git diff output) split per file. */
export function patchFiles(patch: string): { path: string; binary: boolean; rows: Row[] }[] {
  return parsePatch(patch).map((f) => {
    const path = (f.newFileName && f.newFileName !== '/dev/null' ? f.newFileName : f.oldFileName ?? '').replace(/^[ab]\//, '');
    const rows: Row[] = [];
    for (const h of f.hunks) {
      let o = h.oldStart, n = h.newStart;
      let dels: Row[] = [], adds: Row[] = [];
      const flush = () => (markWords(dels, adds), (dels = []), (adds = []));
      if (rows.length) rows.push({ type: 'fold', count: 0, rows: [] }); // gap between hunks
      for (const l of h.lines) {
        const text = l.slice(1);
        if (l[0] === '-') rows.push(dels[dels.push({ type: 'del', oldNo: o++, text }) - 1]);
        else if (l[0] === '+') rows.push(adds[adds.push({ type: 'add', newNo: n++, text }) - 1]);
        else if (l[0] === ' ') (flush(), rows.push({ type: 'ctx', oldNo: o++, newNo: n++, text }));
      }
      flush();
    }
    return { path, binary: !f.hunks.length, rows };
  });
}

/** Keeps `context` unchanged lines around each change; longer unchanged stretches fold into one row. */
export function foldContext(rows: Row[], context = 3): Row[] {
  const out: Row[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].type !== 'ctx') {
      out.push(rows[i++]);
      continue;
    }
    let j = i;
    while (j < rows.length && rows[j].type === 'ctx') j++;
    const run = rows.slice(i, j);
    const keepHead = i === 0 ? 0 : context, keepTail = j === rows.length ? 0 : context;
    if (run.length > keepHead + keepTail + 1) {
      out.push(...run.slice(0, keepHead), { type: 'fold', count: run.length - keepHead - keepTail, rows: run.slice(keepHead, run.length - keepTail) }, ...run.slice(run.length - keepTail));
    } else out.push(...run);
    i = j;
  }
  return out;
}

export const counts = (rows: Row[]) => ({ add: rows.filter((r) => r.type === 'add').length, del: rows.filter((r) => r.type === 'del').length });

/** The file changes an edit tool's input describes (Claude's Edit, MultiEdit, Write). */
export function toolEdits(name: string, input: Record<string, unknown>): FileEdit[] | undefined {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const path = s(input.file_path);
  // Codex and Gemini report some edits without the text (only a path): no diff then, the output shows what changed.
  if (name === 'Edit') return typeof input.old_string === 'string' || typeof input.new_string === 'string' ? [{ path, oldText: s(input.old_string), newText: s(input.new_string) }] : undefined;
  if (name === 'Write') return typeof input.content === 'string' ? [{ path, oldText: '', newText: input.content }] : undefined;
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.map((e: Record<string, unknown>) => ({ path, oldText: s(e.old_string), newText: s(e.new_string) }));
  return undefined;
}
