/**
 * Starts timing a piece of work for its ending line and metrics (ADR 0130, 0144): the function it
 * answers gives the whole milliseconds since, each time it is called.
 */
export function stopwatch(): () => number {
  const startedAt = performance.now();
  return () => Math.round(performance.now() - startedAt);
}

/** A request's path without the part after `?`: what lines and metrics may say of its address. */
export const pathOf = (url: string | undefined): string => (url ?? '').split('?')[0] ?? '';
