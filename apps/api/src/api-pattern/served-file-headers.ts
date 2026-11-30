/**
 * The safety part of every answer that serves a stored file's bytes: never sniffed into another
 * type, never run as a page (a sandbox with no scripts or same-origin access), and never embedded
 * by another site.
 */
export const servedFileHeaders = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': 'sandbox',
  'cross-origin-resource-policy': 'same-origin',
} as const;

/**
 * The headers of a picture PaperStack made itself (a logo, a thumbnail), shown in place with the
 * served-file safety headers. Unlike downloads it may be cached for good (each picture's address
 * never changes what it serves), which overrides the sign-in guard's `no-store`; the accepted
 * cost is that a browser keeps cached pictures after signing out.
 */
export function cachedPictureHeaders(contentType: string, size: number): Record<string, string> {
  return {
    'content-type': contentType,
    'content-length': String(size),
    'content-disposition': 'inline',
    ...servedFileHeaders,
    'cache-control': 'private, max-age=31536000, immutable',
  };
}
