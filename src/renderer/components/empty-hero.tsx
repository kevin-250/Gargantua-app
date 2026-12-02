import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import mascot from '../assets/mascot.webp';

/** Mascot on a fading dot grid, for screens with nothing in them yet. */
export function EmptyHero({ title, description, children, className }: { title: ReactNode; description: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('relative isolate flex flex-col items-center justify-center gap-5 px-6 py-12 text-center', className)}>
      <div aria-hidden className="dot-pattern absolute inset-0 -z-10 mask-radial-from-50% mask-radial-to-100%" />
      {/* Soft clear patch so the dots never sit right behind the text. */}
      <div aria-hidden className="absolute -z-10 h-80 w-[min(36rem,100%)] rounded-full bg-background blur-3xl" />
      <img src={mascot} alt="" className="size-28 drop-shadow-md" draggable={false} />
      <div className="max-w-sm space-y-1.5">
        <h1 className="text-xl font-semibold tracking-tight text-balance">{title}</h1>
        <p className="text-sm text-muted-foreground text-pretty">{description}</p>
      </div>
      {children && <div className="flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
