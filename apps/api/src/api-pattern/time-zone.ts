import { isKnownTimeZone, unknownTimeZoneMessage } from '@paperstack/document-rules';
import { z } from 'zod';

/**
 * The viewer's IANA time zone (`tz`), which a list judges its days in: date-and-time conditions,
 * date search words, the audit log's From and To.
 */
export const TimeZone = z
  .string()
  .refine(isKnownTimeZone, unknownTimeZoneMessage)
  .meta({ description: 'An IANA time zone name, such as `Europe/Berlin`; UTC when left out.' });
