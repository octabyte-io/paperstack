/** The Documents list's query that names the document whose details panel is open. */
const documentQuery = 'document';

/**
 * The query, stacked on the details link, that opens the viewer on that document's file: bare for
 * the current version, or carrying an older version's number.
 */
const previewQuery = 'preview';

// Stands in for the page's own origin when an address is only a path and query.
const here = 'http://paperstack.invalid';

/** The id a Documents address links to (`?document=<id>`, the first one if repeated), or none. */
export function linkedDocumentId(
  query: Record<string, string | string[] | undefined>,
): string | undefined {
  const value = query[documentQuery];
  return Array.isArray(value) ? value[0] : value;
}

/** Whether a Documents address opens the viewer (`?document=<id>&preview`). */
export function linksPreview(query: Record<string, string | string[] | undefined>): boolean {
  return query[previewQuery] !== undefined;
}

/**
 * The older version a preview address shows (`?document=<id>&preview=<number>`, the first value
 * if repeated) as written, or none for a bare `preview` (the current version) or no preview.
 */
export function linkedVersion(
  query: Record<string, string | string[] | undefined>,
): string | undefined {
  const value = query[previewQuery];
  const first = Array.isArray(value) ? value[0] : value;
  return first === '' ? undefined : first;
}

/**
 * What a page's address links to (`?document=<id>`, with `&preview` or `&preview=<number>`): the
 * document whose details panel opens, whether its viewer opens too, and the older version it shows.
 */
export interface AddressLink {
  id: string | undefined;
  preview: boolean;
  version: string | undefined;
}

/** What the address with the query `params` links to. */
export function readAddressLink(
  params: Record<string, string | string[] | undefined>,
): AddressLink {
  const id = linkedDocumentId(params);
  return { id, preview: id !== undefined && linksPreview(params), version: linkedVersion(params) };
}

/**
 * The address of `current` with `link` open: its viewer over its details panel, its details panel
 * alone, or neither when it links to no document. Where sign-in brings the visitor back to.
 */
export function linkAddress(current: string, { id, preview, version }: AddressLink): string {
  return preview && id !== undefined
    ? viewerAddress(current, id, version)
    : panelAddress(current, id);
}

/** Whether the full address `href` (the address bar's) has the viewer open. */
export function showsPreview(href: string): boolean {
  return new URL(href).searchParams.has(previewQuery);
}

/**
 * The address (path, query and fragment) of `current` with the details panel of document `id`
 * open, or with no panel open for `undefined`; never with the viewer open. The rest of the query
 * is kept.
 */
export function panelAddress(current: string, id: string | undefined): string {
  const url = new URL(current, here);
  url.searchParams.delete(previewQuery);
  if (id === undefined) url.searchParams.delete(documentQuery);
  else url.searchParams.set(documentQuery, id);
  return url.pathname + url.search + url.hash;
}

/**
 * The address of `current` with the viewer open on document `id`, over its details panel:
 * `?document=<id>&preview`, a bare `preview` last, or `&preview=<version>` for an older version.
 * The rest of the query is kept.
 */
export function viewerAddress(current: string, id: string, version?: number | string): string {
  const url = new URL(panelAddress(current, id), here);
  const value = version === undefined ? '' : `=${encodeURIComponent(String(version))}`;
  url.search = `${url.search}&${previewQuery}${value}`;
  return url.pathname + url.search + url.hash;
}

/** The document page of document `id`: its own address, the file beside all its details. */
export function documentPageAddress(id: string): string {
  return `/documents/${encodeURIComponent(id)}`;
}

/** The full address of the document page of document `id`, on the site of `href`: what Copy link copies. */
export function documentPageLink(href: string, id: string): string {
  return new URL(documentPageAddress(id), href).href;
}

/** The full address of `href` with the details panel of document `id` open: what Copy link copies. */
export function panelLink(href: string, id: string): string {
  return new URL(panelAddress(href, id), href).href;
}

/** The browser's address bar, as far as the details panel's address cares. */
interface AddressBar {
  location: { href: string };
  history: {
    pushState: (state: null, unused: string, url: string) => void;
    replaceState: (state: null, unused: string, url: string) => void;
  };
}

/**
 * Puts the details panel of document `id` (or no panel, for `undefined`) in the address bar.
 * It replaces the address in place, so opening and switching panels add no Back steps and Back
 * leaves Documents.
 */
export function showPanelAddress(bar: AddressBar, id: string | undefined): void {
  bar.history.replaceState(null, '', panelAddress(bar.location.href, id));
}

/**
 * Puts the viewer on document `id` (at its older `version`, if given) in the address bar. It adds
 * a history step, so the browser's Back closes the viewer and leaves that document's details link.
 */
export function showViewerAddress(bar: AddressBar, id: string, version?: number): void {
  bar.history.pushState(null, '', viewerAddress(bar.location.href, id, version));
}

/**
 * Moves the open viewer to document `id` (at its older `version`, if given) in the address bar, in
 * place: stepping to another document or version adds no history step, so one Back still leaves
 * the viewer.
 */
export function stepViewerAddress(bar: AddressBar, id: string, version?: number): void {
  bar.history.replaceState(null, '', viewerAddress(bar.location.href, id, version));
}
