'use client';

import { useEffect, useRef } from 'react';

/** The first checks, in seconds after the window opened; then one every {@link EVERY_S}. */
const FIRST_CHECKS_S = [5, 10, 20, 40];
const EVERY_S = 60;
/** How long the window stays open, in seconds: an idle tab stops asking after this. */
const WINDOW_S = 600;

/** When the next check is due, in ms after the window opened, once `elapsedMs` passed; none when it closed. */
function nextCheckAt(elapsedMs: number): number | undefined {
  const elapsed = elapsedMs / 1000;
  const last = FIRST_CHECKS_S.at(-1) ?? 0;
  const next =
    FIRST_CHECKS_S.find((at) => at > elapsed) ??
    last + (Math.floor((elapsed - last) / EVERY_S) + 1) * EVERY_S;
  return next <= WINDOW_S ? next * 1000 : undefined;
}

/**
 * Calls `check` while `pending` (a row on screen has a thumbnail being made): 5, 10, 20 and 40 s
 * after the window opened, then every 60 s, until about 10 minutes have passed; and at once when
 * the person comes back to the tab. The window opens when the page does and again each time
 * `freshVersions` changes (an upload, or a new version added or restored). Nothing is checked while the tab is hidden.
 */
export function useThumbnailRecheck(
  pending: boolean,
  check: () => void,
  freshVersions: number,
): void {
  const latestCheck = useRef(check);
  useEffect(() => {
    latestCheck.current = check;
  });
  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = Date.now();
  }, [freshVersions]);

  useEffect(() => {
    if (!pending) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const elapsed = Date.now() - openedAt.current;
      const due = nextCheckAt(elapsed);
      if (due === undefined) return;
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') latestCheck.current();
        schedule();
      }, due - elapsed);
    };
    schedule();
    return () => {
      clearTimeout(timer);
    };
  }, [pending, freshVersions]);

  useEffect(() => {
    if (!pending) return;
    const returned = () => {
      if (document.visibilityState === 'visible') latestCheck.current();
    };
    document.addEventListener('visibilitychange', returned);
    return () => {
      document.removeEventListener('visibilitychange', returned);
    };
  }, [pending]);
}
