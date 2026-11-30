/**
 * The stored types that get a thumbnail: images, PDF and plain text files. Every other type keeps
 * its file-type icon. Judged by the type stored on the version, found from the file's first bytes
 * (ADR 0014), never by its name.
 */
export const thumbnailTypes: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/tiff',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
];

const thumbnailTypeSet: ReadonlySet<string> = new Set(thumbnailTypes);

/** Whether a version of this stored type gets a thumbnail. */
export function supportsThumbnail(mimeType: string): boolean {
  return thumbnailTypeSet.has(mimeType);
}

/** Text files are drawn from their first lines, so only their first 64 KB are read. */
const textTypes: ReadonlySet<string> = new Set(['text/plain', 'text/csv', 'text/markdown']);

/** How many bytes of a stored file of this type the thumbnail is drawn from (all for the rest). */
export function bytesToRead(mimeType: string): number {
  return textTypes.has(mimeType) ? 64 * 1024 : Number.POSITIVE_INFINITY;
}
