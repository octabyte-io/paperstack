import type { components } from '@/lib/api/schema.gen';

/** One document as the api answers it: a list row, the upload answer or the one-document answer. */
export type Document = components['schemas']['Document'];

/** One page of the organization's documents, newest first, as `GET /api/v1/documents` gives it. */
export type DocumentPage = components['schemas']['DocumentPage'];

/** The list after `document` was uploaded: it shows first, above the rows already shown. */
export function withUploaded(shown: DocumentPage, document: Document): DocumentPage {
  return { ...shown, items: [document, ...shown.items] };
}

/** The list after `document` was edited: its row is replaced in place, never moved. */
export function withEdited(shown: DocumentPage, document: Document): DocumentPage {
  return withRefreshed(shown, [document]);
}

/**
 * The list after a page of it was loaded again as `loaded`: each row shown that came back is
 * replaced in place; rows that didn't are kept, and new ones are not added.
 */
export function withRefreshed(shown: DocumentPage, loaded: readonly Document[]): DocumentPage {
  const fresh = new Map(loaded.map((document) => [document.id, document]));
  return { ...shown, items: shown.items.map((item) => fresh.get(item.id) ?? item) };
}

/**
 * The document the details panel shows once a save of `saved` comes back: the saved one when it is
 * still the one `open`, else the one opened since (a late save never switches the panel back).
 */
export function detailsAfterSave(
  open: Document | undefined,
  saved: Document,
): Document | undefined {
  return open?.id === saved.id ? saved : open;
}
