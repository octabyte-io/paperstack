import { desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PgSelect } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';

/**
 * Narrows `query` (a dynamic select from `document_versions`) to the current version (the highest
 * version number) of the document in `documents`, for a subquery joined laterally onto
 * `documents`: `onlyCurrentVersion(db.select(fields).from(documentVersions).$dynamic()).as(name)`.
 * The one place the current version is picked.
 */
export const onlyCurrentVersion = <Query extends PgSelect>(query: Query) =>
  query
    .where(eq(documentVersions.documentId, documents.id))
    .orderBy(desc(documentVersions.versionNumber))
    .limit(1);

/**
 * A document's current version's type, size, number, id and thumbnail state, as a subquery to join
 * laterally onto `documents` (`.innerJoinLateral(currentVersion(db), sql\`true\`)`).
 */
export const currentVersion = (db: Transaction | NodePgDatabase) =>
  onlyCurrentVersion(
    db
      .select({
        mimeType: documentVersions.mimeType,
        sizeBytes: documentVersions.sizeBytes,
        versionNumber: documentVersions.versionNumber,
        versionId: documentVersions.id,
        thumbnailKey: documentVersions.thumbnailKey,
        thumbnailFailed: sql<boolean>`${documentVersions.thumbnailFailedAt} is not null`.as(
          'thumbnail_failed',
        ),
      })
      .from(documentVersions)
      .$dynamic(),
  ).as('current');
