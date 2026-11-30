'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * A function that stays the same from render to render yet always calls the latest `fn`: for
 * actions handed out to children or listeners, which shouldn't change with every render.
 */
export function useLatestCallback<A extends unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
