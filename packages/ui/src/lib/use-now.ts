'use client';

import { useSyncExternalStore } from 'react';

// One clock for every component that shows relative times, ticking twice a minute.
let current = new Date();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(onTick: () => void): () => void {
  listeners.add(onTick);
  if (timer === undefined) {
    current = new Date();
    timer = setInterval(() => {
      current = new Date();
      for (const listener of listeners) listener();
    }, 30_000);
  }
  return () => {
    listeners.delete(onTick);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * The current time in the browser, kept fresh (every 30 seconds), or `undefined` on the server
 * and while hydrating: the server can't know the viewer's clock, locale or time zone, so anything
 * worded from them is filled in on the first client render.
 */
export function useNow(): Date | undefined {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => undefined,
  );
}
