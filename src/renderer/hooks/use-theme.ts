import { useEffect, useState } from 'react';
import type { ThemeMode } from '../../shared/ipc';

const KEY = 'gargantua.theme';
const dark = window.matchMedia('(prefers-color-scheme: dark)');

function readSaved(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable: fall back to system */
  }
  return 'system';
}

// Main sets nativeTheme.themeSource, which drives prefers-color-scheme; we only mirror it into the .dark class.
export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(readSaved);

  useEffect(() => {
    const apply = () => document.documentElement.classList.toggle('dark', dark.matches);
    dark.addEventListener('change', apply);
    window.gargantua.setTheme(mode).then(apply);
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* ignore */
    }
    return () => dark.removeEventListener('change', apply);
  }, [mode]);

  return [mode, setMode] as const;
}
