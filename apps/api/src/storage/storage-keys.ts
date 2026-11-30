/**
 * The storage key of a version's file: `<organizationId>/<documentId>/<versionId>`, so every file
 * of a document sits in one folder of its organization's.
 */
export function versionStorageKey(
  organizationId: string,
  documentId: string,
  versionId: string,
): string {
  return `${organizationId}/${documentId}/${versionId}`;
}

/** The storage key of a version's thumbnail: beside its file, as `<storageKey>-thumbnail`. */
export function thumbnailStorageKey(versionStorageKey: string): string {
  return `${versionStorageKey}-thumbnail`;
}

/** Where a logo's PNG is stored, inside the organization's part of the key layout. */
export function logoKey(organizationId: string, logoId: string): string {
  return `${organizationId}/logos/${logoId}`;
}

/**
 * The storage key of an export's ZIP: `exports/<organizationId>/<exportId>`, in a place of its own
 * that no version names, so backup (which copies only what the database names) never takes it.
 */
export function exportStorageKey(organizationId: string, exportId: string): string {
  return `exports/${organizationId}/${exportId}`;
}
