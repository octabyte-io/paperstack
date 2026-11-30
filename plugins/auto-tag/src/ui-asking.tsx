// What auto-tag's screens share: asking one of its calls when they open (and again when `again`
// changes), checking its answer has the shape the screen draws, and the few styles they draw
// with, on the app's colour variables so light and dark follow. A plugin's own Tailwind classes
// would not exist in the page.
import type { CallOutcome, JsonValue } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useEffect, useState } from 'react';

/** What a screen shows of a call: nothing yet, its answer, or why there is none. */
export type Asked<T> =
  { kind: 'asking' } | { kind: 'answered'; answer: T } | { kind: 'failed'; message: string };

/** Whether `value` is text or `null`. */
export const textOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

/** Whether `value` is a plain object, read field by field. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the screen shows of `outcome`, an answer of an unexpected shape as a failure. */
function askedOf<T>(outcome: CallOutcome, isShape: (answer: unknown) => answer is T): Asked<T> {
  if (!outcome.ok) return { kind: 'failed', message: outcome.message };
  return isShape(outcome.answer)
    ? { kind: 'answered', answer: outcome.answer }
    : { kind: 'failed', message: 'Auto-tag’s answer couldn’t be read.' };
}

/**
 * Asks call `name` through `call` when the screen opens and whenever `again` changes, and checks
 * its answer with `isShape` (a module-level function, so it stays the same between renders); only
 * the newest answer is shown.
 */
export function useAsked<T>(
  call: (name: string, input: JsonValue) => Promise<CallOutcome>,
  name: string,
  again: unknown,
  isShape: (answer: unknown) => answer is T,
): Asked<T> {
  const [asked, setAsked] = useState<Asked<T>>({ kind: 'asking' });
  useEffect(() => {
    let gone = false;
    void call(name, null).then((outcome) => {
      if (!gone) setAsked(askedOf(outcome, isShape));
    });
    return () => {
      gone = true;
    };
  }, [call, name, again, isShape]);
  return asked;
}

export const line: CSSProperties = { padding: '0.5rem 0.75rem' };
export const quiet: CSSProperties = { ...line, color: 'var(--ink-3)' };
