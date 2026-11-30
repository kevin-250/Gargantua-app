/** The @query being typed at the caret ("see @src/ap|" → { start, query: 'src/ap' }), or null. */
export function mentionAt(value: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

/** Best matches first: file name starts with the query, then name contains it, then the path does. */
export function rankFiles(files: string[], query: string, limit = 8): string[] {
  const q = query.toLowerCase();
  const scored: [number, string][] = [];
  for (const f of files) {
    const p = f.toLowerCase(), name = p.slice(p.lastIndexOf('/') + 1);
    const s = !q ? 3 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : p.includes(q) ? 2 : -1;
    if (s >= 0) scored.push([s * 1000 + Math.min(f.length, 999), f]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, f]) => f);
}
