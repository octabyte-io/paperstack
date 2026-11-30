import type { FailedItem } from './plugin-jobs.schemas.js';

// A job run's failed items as CSV (RFC 4180), for "Download all as CSV" on its details panel.

/** The characters a spreadsheet reads as the start of a formula. */
const formulaStart = /^[=+\-@\t\r]/u;

/**
 * One CSV field: always quoted, quotes doubled; text a spreadsheet would run as a formula is
 * started with `'` so it stays text (item ids and errors come from the plugin).
 */
function field(value: string | null): string {
  const text = value ?? '';
  const safe = formulaStart.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** The CSV text of `batches` of failed items, a header line first, then a line per item. */
export async function* failedItemsCsv(
  batches: AsyncIterable<FailedItem[]>,
): AsyncGenerator<string> {
  yield 'item,error\r\n';
  for await (const batch of batches) {
    yield batch.map(({ item, error }) => `${field(item)},${field(error)}\r\n`).join('');
  }
}
