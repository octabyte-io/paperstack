'use client';

import { useState, useTransition } from 'react';

/**
 * Whether a dialog is open, what it acts on (kept while it closes, so its words don't change as it
 * fades), and how many times it has opened.
 */
interface Asking<Target> {
  open: boolean;
  target: Target;
  round: number;
}

/**
 * The state of a dialog acting on one target: `start(target)` opens it afresh and `close()` closes
 * it; `error` is what it says went wrong, and `busy` holds while `startTransition` work runs.
 * `asking` is nothing before it first opens.
 */
export function useAsking<Target>() {
  const [asking, setAsking] = useState<Asking<Target>>();
  const [error, setError] = useState<string>();
  const [busy, startTransition] = useTransition();
  return {
    asking,
    error,
    setError,
    busy,
    startTransition,
    start: (target: Target) => {
      setError(undefined);
      setAsking((last) => ({ open: true, target, round: (last?.round ?? 0) + 1 }));
    },
    close: () => {
      setAsking((last) => last && { ...last, open: false });
    },
  };
}
