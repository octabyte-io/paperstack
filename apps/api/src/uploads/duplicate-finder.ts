import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ne, or, sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';
import { inTrash, inUse } from '../documents/document-in-use.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import type { DuplicateMatch } from './uploads.schemas.js';

/** The most documents one answer names. */
const mostNamed = 10;

/** What a lookup leaves out, such as the document or version an upload has just made. */
interface LeaveOut {
  documentId?: string;
  versionId?: string;
}

/**
 * Finds the organization's **Duplicates** (see the ADR on checking duplicates in the browser before
 * sending): the duplicate check and the upload replies all ask here, so their answers agree.
 */
@Injectable()
export class DuplicateFinder {
  constructor(
    private readonly database: Database,
    private readonly sight: SightService,
  ) {}

  /**
   * The documents of the person's organization keeping a version whose bytes have the SHA-256
   * `sha256`, each named once by its newest such version. Every version counts, not only the
   * current one, and trashed documents count too: the one place the trash is not treated as gone.
   * Only documents the person sees count, those in the trash under the trash's rules, so a copy in
   * a hidden folder is never named. Those in use come first, then trashed ones, each newest first by
   * that version's creation time (ties by document id); at most 10.
   */
  async find(
    signedIn: SignedInContext,
    sha256: string,
    leaveOut: LeaveOut = {},
  ): Promise<DuplicateMatch[]> {
    const db = this.database.db;
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn);
    const newest = db
      .selectDistinctOn([documentVersions.documentId], {
        documentId: documentVersions.documentId,
        versionNumber: documentVersions.versionNumber,
        createdAt: documentVersions.createdAt,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.organizationId, organizationId),
          eq(documentVersions.sha256, sha256),
          leaveOut.documentId === undefined
            ? undefined
            : ne(documentVersions.documentId, leaveOut.documentId),
          leaveOut.versionId === undefined
            ? undefined
            : ne(documentVersions.id, leaveOut.versionId),
        ),
      )
      .orderBy(documentVersions.documentId, desc(documentVersions.versionNumber))
      .as('newest');
    const trashed = sql<boolean>`${documents.deletedAt} is not null`;

    return db
      .select({
        documentId: documents.id,
        title: documents.title,
        versionNumber: newest.versionNumber,
        isCurrentVersion: sql<boolean>`not exists (
          select 1 from ${documentVersions}
          where ${documentVersions.documentId} = ${newest.documentId}
            and ${documentVersions.versionNumber} > ${newest.versionNumber})`,
        inTrash: trashed,
      })
      .from(newest)
      .innerJoin(documents, eq(documents.id, newest.documentId))
      .where(or(inUse(sight), inTrash(sight)))
      .orderBy(asc(trashed), desc(newest.createdAt), desc(documents.id))
      .limit(mostNamed);
  }
}
