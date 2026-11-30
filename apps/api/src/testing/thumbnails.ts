import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { addDocuments } from './documents.js';
import { queryTestDatabase } from './postgres.js';

/** Where a test api keeps its data: its database and its local storage folder. */
interface TestInstall {
  databaseUrl: string;
  storageFolder: string;
}

/**
 * Puts a thumbnail in place for version `versionNumber` of a document, as the worker would: a
 * small WebP stored beside the version's file under `<storageKey>-thumbnail`, and that key on the
 * version row. Answers the WebP's bytes, a page in `background` colour.
 */
export async function putThumbnail(
  install: TestInstall,
  documentId: string,
  versionNumber = 1,
  background = '#2a6',
): Promise<Buffer> {
  const webp = await sharp({
    create: { width: 141, height: 200, channels: 3, background },
  })
    .webp({ quality: 80 })
    .toBuffer();
  const [row] = await queryTestDatabase(
    install.databaseUrl,
    `update document_versions set thumbnail_key = storage_key || '-thumbnail'
     where document_id = $1 and version_number = $2 returning thumbnail_key`,
    [documentId, versionNumber],
  );
  const path = join(install.storageFolder, String(row?.thumbnail_key));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, webp);
  return webp;
}

/** A version put straight into the database by {@link addStoredVersion}. */
export interface StoredVersion {
  documentId: string;
  versionId: string;
  /** Where the version's file is (or goes) in the storage folder. */
  filePath: string;
  /** The storage key its thumbnail gets. */
  thumbnailKey: string;
}

/**
 * Puts a document straight into the database whose version 1 has the stored type `mimeType`, with
 * `file` as its stored file (none if left out) under the key an upload gives it, and no job queued.
 */
export async function addStoredVersion(
  install: TestInstall & { owner: { organizationId: string; userId: string } },
  mimeType: string,
  file?: Buffer,
): Promise<StoredVersion> {
  const [documentId = ''] = await addDocuments(install.databaseUrl, install.owner, 1);
  const [version] = await queryTestDatabase(
    install.databaseUrl,
    `update document_versions
     set mime_type = $2, storage_key = organization_id || '/' || document_id || '/' || id
     where document_id = $1
     returning id::text, storage_key as "storageKey"`,
    [documentId, mimeType],
  );
  const filePath = join(install.storageFolder, String(version?.storageKey));
  await mkdir(dirname(filePath), { recursive: true });
  if (file) await writeFile(filePath, file);
  const versionId = String(version?.id);
  return {
    documentId,
    versionId,
    filePath,
    thumbnailKey: `${install.owner.organizationId}/${documentId}/${versionId}-thumbnail`,
  };
}

/**
 * Marks making the thumbnail of version `versionNumber` of a document as failed for good, at
 * `failedAt`.
 */
export async function failThumbnail(
  install: TestInstall,
  documentId: string,
  versionNumber = 1,
  failedAt = new Date('2026-10-01T12:00:00Z'),
): Promise<void> {
  await queryTestDatabase(
    install.databaseUrl,
    `update document_versions set thumbnail_failed_at = $3
     where document_id = $1 and version_number = $2`,
    [documentId, versionNumber, failedAt],
  );
}

/**
 * Makes the version 1 of document `donorId` (an upload of its own) the next version of document
 * `documentId`, stored file and all, and drops the emptied donor document.
 */
export async function moveAsNextVersion(
  install: TestInstall,
  documentId: string,
  donorId: string,
): Promise<void> {
  await queryTestDatabase(
    install.databaseUrl,
    `update document_versions
     set document_id = $1,
         version_number = (select max(version_number) + 1 from document_versions where document_id = $1)
     where document_id = $2`,
    [documentId, donorId],
  );
  await queryTestDatabase(install.databaseUrl, 'delete from documents where id = $1', [donorId]);
}
