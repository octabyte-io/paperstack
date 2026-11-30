import { formatSize } from './document-format';

/**
 * Where the browser downloads a document's current version, saved under its file name: the api's
 * download endpoint, reached through web's `/api` forwarder. The row icon and the details panel button both link here.
 */
export function downloadAddress(documentId: string): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/download`;
}

/**
 * Where the browser downloads version `number` of a document, byte for byte as it was saved: the
 * api's version download endpoint, reached through web's `/api` forwarder.
 */
export function versionDownloadAddress(documentId: string, number: number): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/versions/${String(number)}/download`;
}

/** The accessible name of a control that downloads the document titled `title`. */
export function downloadLabel(title: string): string {
  return `Download ${title}`;
}

/**
 * Where the browser downloads the file a document shows (its current version, or its older
 * `version`), and the accessible name of a control that does: "Download <title>", or "Download
 * version N".
 */
export function fileDownload(
  document: { id: string; title: string },
  version?: { number: number },
): { href: string; label: string } {
  return version
    ? {
        href: versionDownloadAddress(document.id, version.number),
        label: `Download version ${String(version.number)}`,
      }
    : { href: downloadAddress(document.id), label: downloadLabel(document.title) };
}

/** The details panel's download button text: "Download · 1.2 MB". */
export function downloadButtonText(sizeBytes: number): string {
  return `Download · ${formatSize(sizeBytes)}`;
}
