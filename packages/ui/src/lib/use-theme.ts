'use client';

import { readTheme, saveTheme, type ThemeChoice } from '@paperstack/ui/lib/theme';
import { type LucideIcon, Monitor, Moon, Sun } from 'lucide-react';
import { useCallback, useSyncExternalStore } from 'react';

/** The theme choices in the order every theme control shows them. */
export const themeChoices: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

// Every theme control on the page re-reads the stored theme when one of them changes it.
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

// The server can't know the stored choice; the first client render switches to it without a hydration mismatch.
const serverSnapshot = (): ThemeChoice => 'system';

/**
 * This browser's theme and a way to change it. The inline theme script already applied it before
 * the page painted, and follows the system while the choice is `system`; this keeps the controls
 * in step.
 */
export function useTheme(): [ThemeChoice, (theme: ThemeChoice) => void] {
  const theme = useSyncExternalStore(subscribe, readTheme, serverSnapshot);

  const update = useCallback((choice: ThemeChoice) => {
    saveTheme(choice);
    for (const listener of listeners) listener();
  }, []);

  return [theme, update];
}
