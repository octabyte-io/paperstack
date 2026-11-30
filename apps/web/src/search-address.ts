/**
 * The address of the results for the search words `words`, exactly as typed: `/search?q=<words>`,
 * or `/search` (which asks for words) without any.
 */
export function searchAddress(words?: string): string {
  return words === undefined ? '/search' : `/search?q=${encodeURIComponent(words)}`;
}
