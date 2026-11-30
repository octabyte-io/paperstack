import { inspect } from 'node:util';

/** One log line for an error and its chain of causes, e.g. "Failed query: select 1 ← connect ECONNREFUSED 127.0.0.1:5432". */
export function describeError(error: unknown): string {
  const messages: string[] = [];
  for (let current = error; current !== undefined;) {
    if (current instanceof Error) {
      messages.push(current.message.replace(/\s+/g, ' ').trim());
      current = current.cause;
    } else {
      messages.push(inspect(current));
      current = undefined;
    }
  }
  return messages.join(' ← ');
}
