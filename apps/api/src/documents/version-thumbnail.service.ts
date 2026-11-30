import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { StorageNotFoundError, type StorageProvider } from '@paperstack/storage';
import { and, eq, isNotNull } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import { STORAGE } from '../storage/storage.module.js';
import { documentInUse } from './document-in-use.js';
import { isDocumentId } from './document-not-found.js';
import { isVersionNumber } from './version-not-found.js';
import { thumbnailNotFound } from './version-thumbnail.js';

/** A stored thumbnail being read back. */
export interface ThumbnailFile {
  stream: Readable;
  size: number;
}

/** Versions' thumbnails, as the worker made them. */
@Injectable()
export class VersionThumbnailService {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly database: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly sight: SightService,
  ) {}

  /**
   * Opens the thumbnail of version `number` of one of the organization's documents in use. Anything
   * that can't be served answers `404 thumbnail_not_found`: a malformed or unknown id or number,
   * another organization's, a trashed or a hidden document, a thumbnail not made (yet) or failed,
   * and a stored file gone missing, which is also logged with its key.
   */
  async open(signedIn: SignedInContext, id: string, number: string): Promise<ThumbnailFile> {
    if (!isDocumentId(id) || !isVersionNumber(number)) throw thumbnailNotFound();
    const sight = await this.sight.of(signedIn);
    const [version] = await this.database.db
      .select({ thumbnailKey: documentVersions.thumbnailKey })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          documentInUse(sight, signedIn.membership.organizationId, id),
          eq(documentVersions.versionNumber, Number(number)),
          isNotNull(documentVersions.thumbnailKey),
        ),
      );
    if (!version?.thumbnailKey) throw thumbnailNotFound();
    return this.storage.download(version.thumbnailKey).catch((error: unknown) => {
      if (!(error instanceof StorageNotFoundError)) throw error;
      this.logger.error(
        `The stored thumbnail of version ${number} of document ${id} is missing (key ${error.key}).`,
      );
      throw thumbnailNotFound();
    });
  }
}
