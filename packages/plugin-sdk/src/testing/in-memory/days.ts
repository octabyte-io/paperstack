// The zone a list judges its days in (`tz`), checked as the real api checks it: one the platform's
// time zone data knows, so it is always one days can be judged in.
import { isKnownTimeZone, unknownTimeZoneMessage } from '@paperstack/document-rules';

import { validationFailed } from './refusal.js';

/** The zone `tz` sent in `query` (UTC when left out); `400 validation_failed` on `tz` for an unknown one. */
export function timeZoneOf(query: Readonly<Record<string, unknown>>): string {
  const zone = typeof query.tz === 'string' ? query.tz : 'UTC';
  if (!isKnownTimeZone(zone)) {
    throw validationFailed([{ field: 'tz', message: unknownTimeZoneMessage }]);
  }
  return zone;
}
