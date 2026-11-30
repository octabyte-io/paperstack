'use client';

import { useSyncExternalStore } from 'react';
import type { PageTheme } from '@/plugin-bridge';

/** Calls `changed` whenever the page's classes change (the theme puts `dark` there). */
function watch(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => {
    observer.disconnect();
  };
}

/**
 * The light or dark the page shows right now, as the theme applied it (a stored choice or the
 * system's), kept up to date; `light` on the server.
 */
export function usePageTheme(): PageTheme {
  return useSyncExternalStore(
    watch,
    () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
    () => 'light',
  );
}
