// When a day starts in a time zone lives with the other rules documents are read by, which the
// plugin SDK's test environment reads too; one day as a span of time is the api's own.
export { dayStartIn, nextDay } from '@paperstack/document-rules';

/** One hour, in milliseconds. */
export const hour = 3_600_000;

/** One day, in milliseconds (24 hours, as a span of time rather than a calendar day). */
export const day = 24 * hour;
