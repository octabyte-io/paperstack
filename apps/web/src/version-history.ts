import type { Page } from './all-pages';
import { createApiClient } from './lib/api/client';
import type { components } from './lib/api/schema.gen';
import { formatDate, type ViewerPlace } from './time-format';
import { rateLimitedText } from './form-problem';

/** One version of a document, as its history lists it. */
export type Version = components['schemas']['Version'];

/** The versions saved in one month, newest first, under the month's name ("October 2026"). */
interface VersionMonth {
  month: string;
  versions: Version[];
}

/**
 * The page of `documentId`'s history after `cursor` (the first page without one), newest first;
 * the flood limit's wait when it refused the call; or `undefined` when the api couldn't answer.
 */
export async function loadVersions(
  documentId: string,
  cursor?: string,
  client = createApiClient(),
): Promise<Page<Version> | string | undefined> {
  try {
    const { data, error } = await client.GET('/api/v1/documents/{id}/versions', {
      params: { path: { id: documentId }, query: cursor === undefined ? {} : { cursor } },
    });
    return data ?? rateLimitedText(error);
  } catch {
    return undefined;
  }
}

/**
 * `versions` (newest first) grouped by the month each was saved in, in the viewer's locale and
 * time zone (the browser's own when left out), keeping their order.
 */
export function byMonth(
  versions: Version[],
  { locale, timeZone }: ViewerPlace = {},
): VersionMonth[] {
  const format = new Intl.DateTimeFormat(locale, { timeZone, month: 'long', year: 'numeric' });
  const months: VersionMonth[] = [];
  for (const version of versions) {
    const month = format.format(new Date(version.createdAt));
    const last = months.at(-1);
    if (last?.month === month) last.versions.push(version);
    else months.push({ month, versions: [version] });
  }
  return months;
}

/** How many leading characters of a checksum a history entry shows. */
const shortChecksumLength = 8;

/** The start of a SHA-256 checksum, short enough for a history entry ("3f9a1c2b"). */
export function shortChecksum(sha256: string): string {
  return sha256.slice(0, shortChecksumLength);
}

/**
 * Version `number` (as an address writes it) of `documentId`, looked up page by page through its
 * history: `'missing'` when the history has no such version (or the text names none), or
 * `undefined` when the api couldn't answer.
 */
export async function findVersion(
  documentId: string,
  number: string,
  client = createApiClient(),
): Promise<Version | 'missing' | undefined> {
  let cursor: string | undefined;
  for (;;) {
    const page = await loadVersions(documentId, cursor, client);
    if (typeof page !== 'object') return undefined;
    const found = page.items.find((version) => String(version.number) === number);
    if (found) return found;
    if (page.nextCursor === null) return 'missing';
    cursor = page.nextCursor;
  }
}

/**
 * The viewer's tag on an older version: "Version 1 · Mar 12, 2026 · Older version", its day in
 * the viewer's locale and time zone (the browser's own when left out).
 */
export function olderVersionTag(version: Version, place: ViewerPlace = {}): string {
  const day = formatDate(version.createdAt, place);
  return `Version ${String(version.number)} · ${day} · Older version`;
}
