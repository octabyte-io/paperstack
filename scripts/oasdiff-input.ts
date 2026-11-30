// What `pnpm breaking-changes` hands oasdiff of each public API file (the last release's and this one's):
// only what `/api/v1` promises.
import { experimentalMark } from './json-schema.ts';

const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** Whether `value` is an operation marked experimental (`x-experimental: true`). */
const isExperimentalOperation = (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  experimentalMark in value &&
  value[experimentalMark] === true;

/**
 * The public API file `file` as oasdiff compares it, so it judges only what `/api/v1` promises:
 *
 * - without its `webhooks`: events are judged by the event catalogue checker alone (see the ADR on released
 *   event shapes), as oasdiff reads an event as a request body, so it would wrongly let a removed field through
 *   as a warning, or fail it at our levels;
 * - without the operations marked `x-experimental` (and a path left with none), on both sides: an experimental
 *   endpoint may change or go in a minor release (see the ADR on experimental parts), and when it graduates
 *   its path stays, so it shows as a new endpoint.
 */
export function comparedPart(file: string): string {
  const document = JSON.parse(file) as { webhooks?: unknown; paths?: Record<string, object> };
  delete document.webhooks;
  document.paths = Object.fromEntries(
    Object.entries(document.paths ?? {}).flatMap(([path, item]) => {
      const kept = Object.entries(item).filter(
        ([key, value]) => !(methods.includes(key) && isExperimentalOperation(value)),
      );
      return kept.some(([key]) => methods.includes(key)) ? [[path, Object.fromEntries(kept)]] : [];
    }),
  );
  return `${JSON.stringify(document, null, 2)}\n`;
}
