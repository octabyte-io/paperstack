// The checks AI's document calls share on what a call is sent: the document it runs on, and the
// plain JSON of its input, the time zone of the person looking among it.
import { type CallFacts, GiveUp } from '@octabyte-io/paperstack-plugin-sdk';

import { isTimeZone } from './moments.js';

/** Throws unless `call` runs on a document, as AI's document calls always do. */
export function documentIdOf(call: CallFacts): string {
  if (call.where === 'settings') throw new GiveUp('This runs on a document.');
  return call.documentId;
}

/** Whether `value` is a plain JSON object, as a call's input often is. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;

/** Whether `id` is a uuid, as each suggestion's id is. */
export const isId = (id: unknown): id is string => typeof id === 'string' && uuid.test(id);

/**
 * The time zone of the person looking that `input` sends (as `timeZone`, such as
 * `Europe/Berlin`), which a zone-less moment is compared in; undefined when it sends none.
 */
export function lookerZoneOf(input: unknown): string | undefined {
  const timeZone = isRecord(input) ? input['timeZone'] : undefined;
  if (timeZone === undefined) return undefined;
  if (!isTimeZone(timeZone)) {
    throw new GiveUp('Send the time zone of the person looking, such as Europe/Berlin.');
  }
  return timeZone;
}
