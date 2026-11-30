/**
 * Reads a JSON object that is still being streamed ({"file_path":"a.ts","old_string":"line 1\nli…),
 * by closing the open string, arrays and objects. Returns null when nothing usable can be read yet.
 */
export function parsePartialJson(s: string): Record<string, unknown> | null {
  const closers: string[] = [];
  let inStr = false, esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') closers.push('}');
    else if (ch === '[') closers.push(']');
    else if (ch === '}' || ch === ']') closers.pop();
  }
  let t = s;
  // A cut escape (\ or \u12) can't be closed: drop it.
  if (inStr) t = t.replace(/\\(u[0-9a-fA-F]{0,3})?$/, '') + '"';
  const end = closers.reverse().join('');
  const tries = [
    t,
    t.replace(/[,:]\s*$/, ''), // {"a":1,  or  {"a":
    t.replace(/,?\s*"(?:[^"\\]|\\.)*"\s*:?\s*$/, ''), // a key without its value yet
  ];
  for (const c of tries) {
    try {
      const v = JSON.parse(c + end);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // try the next repair
    }
  }
  return null;
}
