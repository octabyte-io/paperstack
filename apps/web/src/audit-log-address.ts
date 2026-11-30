/** The Audit log page's query that names the entry whose details panel is open. */
const entryQuery = 'entry';

// Stands in for the page's own origin when an address is only a path and query.
const here = 'http://paperstack.invalid';

/** The entry an Audit log address opens (`?entry=<id>`, the first one if repeated), or none. */
export function linkedEntryId(
  query: Record<string, string | string[] | undefined>,
): string | undefined {
  const value = query[entryQuery];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The address (path and query) of `current` with the details panel of entry `id` open, or with
 * none open for `undefined`. The rest of the query is kept.
 */
export function entryAddress(current: string, id: string | undefined): string {
  const url = new URL(current, here);
  if (id === undefined) url.searchParams.delete(entryQuery);
  else url.searchParams.set(entryQuery, id);
  return url.pathname + url.search;
}

/**
 * Puts the details panel of entry `id` (or none, for `undefined`) in the address bar, in place:
 * opening and switching entries add no Back steps.
 */
export function showEntryAddress(id: string | undefined): void {
  window.history.replaceState(null, '', entryAddress(window.location.href, id));
}
