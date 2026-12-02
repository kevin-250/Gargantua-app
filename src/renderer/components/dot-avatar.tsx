import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

// The 12 "Dots" characters from shadcnspace.com/components/dots, drawn static in one SVG.
// shortcut: no blink/look-around animation (12 timers per avatar in the sidebar), add it back for the picker if wanted.
type Eyes = 'dot' | 'dotSmall' | 'chevron' | 'up' | 'star' | 'plus' | 'smile' | 'line';
const ring = (n: number, d: number, r: number, start = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = start + (i * 2 * Math.PI) / n;
    return <circle key={i} cx={50 + d * Math.cos(a)} cy={50 + d * Math.sin(a)} r={r} />;
  });

export const AVATARS: { name: string; color: string; eyes: Eyes; gap: number; body: ReactNode }[] = [
  { name: 'Flower', color: 'fill-orange-400 stroke-orange-400', eyes: 'chevron', gap: 8, body: <><circle cx="50" cy="50" r="26" />{ring(6, 24, 16)}</> },
  { name: 'Eared blob', color: 'fill-amber-300 stroke-amber-300', eyes: 'dot', gap: 10, body: <><rect x="18" y="30" width="64" height="52" rx="24" /><circle cx="31" cy="30" r="12" /><circle cx="69" cy="30" r="12" /></> },
  { name: 'Scalloped', color: 'fill-teal-400 stroke-teal-400', eyes: 'up', gap: 8, body: <><circle cx="50" cy="50" r="32" />{ring(12, 30, 11)}</> },
  { name: 'Teardrop', color: 'fill-blue-500 stroke-blue-500', eyes: 'dot', gap: 10, body: <path d="M50 14 C50 14 22 44 22 64 a28 28 0 0 0 56 0 C78 44 50 14 50 14Z" strokeWidth="6" strokeLinejoin="round" transform="rotate(-25 50 50)" /> },
  { name: 'Diamond', color: 'fill-sky-400 stroke-sky-400', eyes: 'star', gap: 8, body: <polygon points="50,20 80,50 50,80 20,50" strokeWidth="18" strokeLinejoin="round" /> },
  { name: 'Triangle', color: 'fill-amber-300 stroke-amber-300', eyes: 'plus', gap: 8, body: <polygon points="50,24 80,74 20,74" strokeWidth="14" strokeLinejoin="round" /> },
  { name: 'Clover', color: 'fill-blue-500 stroke-blue-500', eyes: 'smile', gap: 8, body: <><circle cx="50" cy="50" r="22" />{ring(4, 20, 20, Math.PI / 4)}</> },
  { name: 'Squircle', color: 'fill-orange-400 stroke-orange-400', eyes: 'dotSmall', gap: 14, body: <rect x="14" y="14" width="72" height="72" rx="20" /> },
  { name: 'Hexagon', color: 'fill-teal-400 stroke-teal-400', eyes: 'chevron', gap: 8, body: <polygon points="50,16 78,32 78,68 50,84 22,68 22,32" strokeWidth="12" strokeLinejoin="round" /> },
  { name: 'Circle', color: 'fill-amber-300 stroke-amber-300', eyes: 'line', gap: 8, body: <circle cx="50" cy="50" r="38" /> },
  { name: 'Cloud', color: 'fill-sky-400 stroke-sky-400', eyes: 'dot', gap: 10, body: <><circle cx="50" cy="50" r="26" />{ring(5, 22, 17, -Math.PI / 2)}</> },
  { name: 'Pebble', color: 'fill-blue-500 stroke-blue-500', eyes: 'dot', gap: 10, body: <path d="M40 14 C56 10 64 28 76 44 C90 62 86 84 64 86 L36 86 C14 86 10 66 22 46 C30 32 28 18 40 14Z" strokeWidth="6" strokeLinejoin="round" /> },
];

// Eye glyphs on a 10×10 grid (left eye, right eye), as in the originals.
const GLYPH: Partial<Record<Eyes, [string, string]>> = {
  chevron: ['M3 2L7 5L3 8', 'M7 2L3 5L7 8'],
  up: ['M2 7L5 3L8 7', 'M2 7L5 3L8 7'],
  star: ['M5 1.5V8.5M1.9 3.25L8.1 6.75M1.9 6.75L8.1 3.25', 'M5 1.5V8.5M1.9 3.25L8.1 6.75M1.9 6.75L8.1 3.25'],
  plus: ['M5 2V8M2 5H8', 'M5 2V8M2 5H8'],
  smile: ['M2 4Q5 8 8 4', 'M2 4Q5 8 8 4'],
  line: ['M2 5H8', 'M2 5H8'],
};

/** Agent avatar. `index` is 0–11; anything else renders nothing so callers can fall back. */
export function DotAvatar({ index, className }: { index: number | undefined; className?: string }) {
  const a = index === undefined ? undefined : AVATARS[index];
  if (!a) return null;
  // Originals: 96px box, 12px eye glyphs (≈12.5 units), dot eyes 10px / 8px.
  const w = a.eyes === 'dot' ? 10.4 : a.eyes === 'dotSmall' ? 8.3 : 12.5;
  const half = (w + a.gap) / 2;
  const glyph = GLYPH[a.eyes];
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={cn('size-4 shrink-0', className)}>
      <g className={a.color}>{a.body}</g>
      {[50 - half, 50 + half].map((cx, i) =>
        glyph ? (
          // A <g>, not a nested <svg>: Button/Sidebar force `[&_svg]:size-4` on every descendant svg.
          <g key={i} transform={`translate(${cx - w / 2} ${50 - w / 2}) scale(${w / 10})`} className="fill-none stroke-gray-950" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d={glyph[i]} />
          </g>
        ) : (
          <circle key={i} cx={cx} cy={50} r={w / 2} className="fill-gray-950" />
        ),
      )}
    </svg>
  );
}
