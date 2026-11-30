import { cleanMessage } from '@paperstack/error-reports';

/** How many causes of an error a log line follows. */
const mostCauses = 3;

/** `error` and up to three of its causes, the error itself first. */
function chainOf(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; depth <= mostCauses && current !== undefined; depth++) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

/** Whether `error` is a schema's refusal, whose message is its issues as JSON over many lines. */
const isZodError = (error: Error): error is Error & { issues: { message: string }[] } =>
  'issues' in error && Array.isArray(error.issues);

/**
 * One error as a line may show it: its type (left out for a plain `Error`, which says nothing more)
 * and its cleaned message, a schema's refusal by its issues' messages; a thrown non-error by its kind.
 */
function shown(error: unknown): string {
  if (!(error instanceof Error)) return `A ${error === null ? 'null' : typeof error} was thrown`;
  const message = isZodError(error)
    ? error.issues.map((issue) => cleanMessage(issue.message)).join('; ')
    : cleanMessage(error.message);
  return error.name === 'Error' ? message : `${error.name}: ${message}`;
}

/**
 * What a log line may say of `error` (ADR 0130): for it and its causes, the type and the message
 * cleaned as an error report's is (emails, IP addresses, file paths and quoted values removed, the
 * first line only, so a failed query's parameters never come along). Never `inspect()` of an
 * error, whose fields hold a database error's detail (`Key (email)=(…)`) and a query's values.
 */
export function errorText(error: unknown): string {
  return chainOf(error).map(shown).join(' ← ');
}

/** A V8 frame line of a stack: `at fn (file:line:column)` or `at file:line:column`. */
const frameLine = /^\s+at .+:\d+:\d+\)?$/;

/**
 * The stack frames of `error` and its causes, for a line's `stack`: each error named by its type
 * only (its message lines are left out). Undefined when there are none.
 */
export function errorFrames(error: unknown): string | undefined {
  const parts = chainOf(error).flatMap((current) => {
    if (!(current instanceof Error)) return [];
    const frames = (current.stack ?? '').split('\n').filter((line) => frameLine.test(line));
    return frames.length === 0 ? [] : [[current.name, ...frames].join('\n')];
  });
  return parts.length === 0 ? undefined : parts.join('\nCaused by ');
}
