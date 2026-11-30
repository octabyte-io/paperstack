/** How a previewable file is drawn: a picture, text, or PDF pages. */
export type PreviewKind = 'image' | 'text' | 'pdf';

/**
 * The stored types PaperStack can preview (ADR 0023): PDF, JPG, PNG, WebP and plain text, each
 * with how it is drawn. Judged by the type stored on the version, found from the file's first
 * bytes (ADR 0014): lowercase and without parameters.
 */
const previewKinds: ReadonlyMap<string, PreviewKind> = new Map([
  ['application/pdf', 'pdf'],
  ['image/jpeg', 'image'],
  ['image/png', 'image'],
  ['image/webp', 'image'],
  ['text/plain', 'text'],
]);

/** Every previewable stored type, such as for documenting what a preview sends. */
export const previewTypes: readonly string[] = [...previewKinds.keys()];

/**
 * Whether a version of this stored type can be previewed. The api answers every other type's
 * preview with `409 document_has_no_preview`; the web shows "No preview yet" without asking.
 */
export const canPreview = (mimeType: string): boolean => previewKinds.has(mimeType);

/** How a version of this stored type is drawn, or none when it can't be previewed. */
export const previewKind = (mimeType: string): PreviewKind | undefined =>
  previewKinds.get(mimeType);
