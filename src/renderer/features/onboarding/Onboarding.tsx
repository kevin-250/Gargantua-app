import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, FolderPlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import logo from '../../../../assets/icon.svg';
import type { ProviderId } from '../../../shared/events';
import type { ThemeMode } from '../../../shared/ipc';
import { useApp } from '../../state';
import { ProviderLogo } from '../agents/bits';
import { ProviderRow } from '../shell/SettingsDialog';

const STEPS = 5; // email, theme, agents, first workspace, all set
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // same check as main (register.ts)
const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

/** First-run setup, shown until it is finished once (main decides from stored state). */
export function Onboarding({ theme, setTheme }: { theme: ThemeMode; setTheme: (t: ThemeMode) => void }) {
  const { settingsData, providers, actions } = useApp();
  const reduce = useReducedMotion();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [name, setName] = useState('');
  const [email, setEmail] = useState(settingsData?.email ?? '');
  const [emailError, setEmailError] = useState(false);
  const [nameError, setNameError] = useState(false);
  const [chosen, setChosen] = useState<ProviderId[]>(settingsData?.providers?.length ? settingsData.providers : ['claude']);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const stepRef = useRef<HTMLDivElement>(null);

  const validEmail = EMAIL.test(email.trim());
  const validName = name.trim().length > 0;
  const canNext = step === 0 ? validName && validEmail : step === 2 ? chosen.length > 0 : true;
  const last = step === STEPS - 1;
  const go = (d: 1 | -1) => {
    setDir(d);
    setStep((s) => s + d);
  };

  const next = async () => {
    if (busy) return;
    if (step === 0 && !(validName && validEmail)) {
      setNameError(!validName);
      setEmailError(!validEmail);
      (validName ? emailRef : nameRef).current?.focus();
      return;
    }
    if (!canNext) return;
    if (last) return actions.closeOnboarding();
    if (step === 3) {
      // Last question answered: save everything locally now; registration runs in the background.
      setBusy(true);
      try {
        const ready = providers.filter((p) => chosen.includes(p.id) && p.installed && p.supported);
        await actions.saveSettings({ userName: name.trim(), providers: chosen, defaultProvider: ready[0]?.id ?? chosen[0] });
        const added = folder ? !!(await actions.addProject(folder)) : false;
        await actions.finishOnboarding({ email: email.trim(), theme, extra: { providers: chosen, firstWorkspace: added } });
      } finally {
        setBusy(false);
      }
    }
    go(1);
  };

  // Enter = Next anywhere in the card, except on plain buttons (they do their own thing).
  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || (t.tagName === 'BUTTON' && !t.getAttribute('role'))) return;
    e.preventDefault();
    void next();
  };

  const pickTheme = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = THEMES.findIndex((x) => x.id === theme);
    const t = THEMES[(i + d + THEMES.length) % THEMES.length].id;
    setTheme(t);
    e.currentTarget.querySelector<HTMLElement>(`[data-theme-id="${t}"]`)?.focus();
  };

  const slide = {
    enter: (d: number) => ({ x: reduce ? 0 : d * 32, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit: (d: number) => ({ x: reduce ? 0 : d * -32, opacity: 0 }),
  };

  let body: ReactNode;
  if (step === 0)
    body = (
      <div className="space-y-5">
        <div className="space-y-3 text-center">
          <img src={logo} alt="" className="mx-auto size-14" />
          <h2 className="text-xl font-semibold tracking-tight">Welcome to Gargantua</h2>
          <p className="text-sm text-muted-foreground">Run teams of coding agents on your own computer, one workspace per project.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ob-name">Your name</Label>
          <Input
            id="ob-name"
            ref={nameRef}
            autoFocus
            autoComplete="name"
            maxLength={80}
            value={name}
            aria-invalid={nameError && !validName}
            aria-describedby={nameError && !validName ? 'ob-name-error' : undefined}
            onChange={(e) => {
              setName(e.target.value);
              if (e.target.value.trim()) setNameError(false);
            }}
          />
          {nameError && !validName && (
            <p id="ob-name-error" className="text-xs text-destructive">
              Enter your name.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ob-email">Email</Label>
          <Input
            id="ob-email"
            ref={emailRef}
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            aria-invalid={emailError && !validEmail}
            aria-describedby="ob-email-note"
            onChange={(e) => {
              setEmail(e.target.value);
              if (EMAIL.test(e.target.value.trim())) setEmailError(false);
            }}
          />
          <p id="ob-email-note" className={cn('text-xs', emailError && !validEmail ? 'text-destructive' : 'text-muted-foreground')}>
            {emailError && !validEmail ? 'Enter a valid email, like you@example.com.' : 'Sent once to register your copy of Gargantua.'}
          </p>
        </div>
      </div>
    );
  else if (step === 1)
    body = (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Pick your look</h2>
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3" onKeyDown={pickTheme}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              data-theme-id={t.id}
              aria-checked={theme === t.id}
              tabIndex={theme === t.id ? 0 : -1}
              onClick={() => setTheme(t.id)}
              className={cn(
                'space-y-2 rounded-lg border p-2 text-left text-sm outline-none transition-[border-color] duration-150 ease-smooth focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                theme === t.id ? 'border-foreground ring-1 ring-foreground' : 'hover:border-foreground/40',
              )}
            >
              <ThemePreview id={t.id} />
              <span className="flex items-center justify-between px-0.5 font-medium">
                {t.label} {theme === t.id && <Check className="size-3.5" />}
              </span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">System follows Windows. You can change it later in Settings.</p>
      </div>
    );
  else if (step === 2)
    body = (
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Which agents do you use?</h2>
          <p className="text-sm text-muted-foreground">Gargantua runs the coding agents you already have, with your own login.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {providers.map((p) => {
            const on = chosen.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => setChosen((c) => (on ? c.filter((x) => x !== p.id) : [...c, p.id]))}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-3 py-2 text-sm outline-none transition-[background-color,border-color] duration-150 ease-smooth focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  on ? 'border-foreground bg-secondary font-medium' : 'hover:bg-secondary/60',
                )}
              >
                <ProviderLogo provider={p.id} className="size-4" /> {p.label}
              </button>
            );
          })}
        </div>
        <div>{providers.filter((p) => chosen.includes(p.id)).map((p) => <ProviderRow key={p.id} p={p} />)}</div>
        {!chosen.length && <p className="text-xs text-muted-foreground">Pick at least one.</p>}
      </div>
    );
  else if (step === 3)
    body = (
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Your first project</h2>
          <p className="text-sm text-muted-foreground">Agents work inside a project folder. Agents it already has (like .claude/agents) are imported.</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-auto w-full justify-start gap-3 p-4 text-left"
          onClick={async () => setFolder((await window.gargantua.pickFolder()) ?? folder)}
        >
          <FolderPlus className="size-5 shrink-0" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{folder ? folder.split(/[\\/]/).pop() : 'Choose a folder…'}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{folder ?? 'Optional: you can add projects later.'}</span>
          </span>
        </Button>
      </div>
    );
  else
    body = (
      <div className="space-y-3 py-6 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-secondary">
          <Check className="size-6" />
        </span>
        <h2 className="text-xl font-semibold tracking-tight">You're all set</h2>
        <p className="text-sm text-muted-foreground">
          {folder ? 'Your project is in the sidebar. Create agents to start.' : 'Add a project from the sidebar, then create agents.'}
        </p>
      </div>
    );

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
        overlayClassName="top-(--titlebar-h) bg-secondary backdrop-blur-none supports-backdrop-filter:backdrop-blur-none"
        className="gap-0 overflow-hidden bg-background p-0 shadow-sm sm:max-w-md"
      >
        <DialogTitle className="sr-only">Set up Gargantua</DialogTitle>
        <DialogDescription className="sr-only">
          Step {step + 1} of {STEPS}
        </DialogDescription>
        <div className="flex gap-1.5 px-6 pt-6" aria-hidden>
          {Array.from({ length: STEPS }, (_, i) => (
            <span key={i} className={cn('h-1 flex-1 rounded-full transition-[background-color] duration-200 ease-smooth', i <= step ? 'bg-foreground' : 'bg-foreground/15')} />
          ))}
        </div>

        <div className="relative min-h-80 overflow-hidden px-6 py-6">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={step}
              custom={dir}
              variants={slide}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              // The old step's control is gone: move focus to the new step's first control (selected theme, first checkbox…).
              ref={stepRef}
              onAnimationComplete={(v) => {
                if (v !== 'center') return;
                const el = stepRef.current?.querySelector<HTMLElement>('input:not([aria-hidden]), [role=radio][tabindex="0"], button');
                if (el && !el.contains(document.activeElement)) el.focus();
              }}
            >
              {body}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between border-t bg-muted/40 px-6 py-3">
          <Button type="button" variant="ghost" className={cn((step === 0 || last) && 'invisible')} onClick={() => go(-1)} disabled={busy}>
            <ArrowLeft /> Back
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            Step {step + 1} of {STEPS}
          </span>
          <Button type="button" onClick={() => void next()} aria-disabled={!canNext} className={cn(!canNext && 'opacity-50')}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {last ? 'Start using Gargantua' : 'Next'} {!last && !busy && <ArrowRight />}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A tiny window drawn in that theme's colours (fixed, so it looks right whatever theme is active). */
function ThemePreview({ id }: { id: ThemeMode }) {
  const pane = (dark: boolean) => (
    <div className={cn('flex h-full flex-1 gap-1 p-1.5', dark ? 'bg-neutral-900' : 'bg-white')}>
      <div className={cn('w-1/4 rounded-sm', dark ? 'bg-neutral-700' : 'bg-neutral-200')} />
      <div className="flex flex-1 flex-col gap-1">
        <div className={cn('h-1.5 w-3/4 rounded-sm', dark ? 'bg-neutral-600' : 'bg-neutral-300')} />
        <div className={cn('h-1.5 w-1/2 rounded-sm', dark ? 'bg-neutral-700' : 'bg-neutral-200')} />
      </div>
    </div>
  );
  return (
    <div className="flex h-16 overflow-hidden rounded-md border">
      {id === 'light' ? pane(false) : id === 'dark' ? pane(true) : (
        <>
          {pane(false)}
          {pane(true)}
        </>
      )}
    </div>
  );
}
