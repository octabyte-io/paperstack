import { inspect } from 'node:util';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { and, desc, eq, lt, max, sql } from 'drizzle-orm';
import { toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { documents, documentVersions, type FolderLevel, users } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import { versionStorageKey } from '../storage/storage-keys.js';
import { isOutOfSpace, storageFull } from '../storage/storage-full.js';
import { STORAGE } from '../storage/storage.module.js';
import { documentAccessOf, documentInUse } from './document-in-use.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';
import {
  versionCursor,
  type VersionListQuery,
  type VersionPage,
} from './document-versions.schemas.js';
import { DuplicateFinder } from '../uploads/duplicate-finder.js';
import type { Document, UploadedDocument } from './documents.schemas.js';
import { DocumentsService } from './documents.service.js';
import { lockDocumentInUse } from './lock-document.js';
import { type DocumentDownload, openStoredFile, recordedDownload } from './stored-download.js';
import { previewOf, requirePreviewable } from './stored-preview.js';
import { withExtensionOf } from './upload-names.js';
import { deleteLeftover, type StoredFile } from './upload-storage.js';
import { toUserRef, userRefOf } from './user-ref.js';
import { isVersionNumber, versionIsCurrent, versionNotFound } from './version-not-found.js';

/**
 * A version looked up by its number, with its document's current file name and its newest
 * version's number.
 */
interface FoundVersion {
  title: string;
  fileName: string;
  newest: number;
  version: {
    id: string;
    number: number;
    fileName: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  };
}

/** The versions of the organization's documents (see the ADR on addressing versions by number). */
@Injectable()
export class DocumentVersionsService {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly documents: DocumentsService,
    private readonly duplicates: DuplicateFinder,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Records an uploaded file, already in storage under its document's id, as a new version of
   * that document (one of the organization's in use) and answers the document, as
   * {@link addStored} does, with the documents already keeping the same bytes (`duplicateOf`,
   * leaving out the version just added; an older version of this document may be named). A
   * Duplicate is never refused. Form fields sent after the file (`sentAfterFile`) answer
   * `400 validation_failed`, and the stored file is deleted again.
   */
  async add(
    signedIn: SignedInContext,
    file: StoredFile,
    sentAfterFile: readonly string[],
  ): Promise<UploadedDocument> {
    if (sentAfterFile.length > 0) {
      await deleteLeftover(this.storage, file.key, this.logger);
      throw validationFailed(
        sentAfterFile.map((field) => ({ field, message: 'Must come before the file.' })),
      );
    }
    const document = await this.addStored(signedIn, file, null);
    const duplicateOf = await this.duplicates.find(signedIn, file.sha256, {
      versionId: file.versionId,
    });
    return { ...document, duplicateOf };
  }

  /**
   * Restores version `number` of one of the organization's documents in use: copies its file under
   * a new key and adds that as a new version on top (see {@link addStored}), with the old version's
   * type, size, SHA-256 and file name, no Change note, and `restoredFrom` set to `number`. The
   * upload limits don't apply: the file was accepted once. A malformed id, an unknown one, another
   * organization's, a trashed and a hidden document answer `404 document_not_found`; then a
   * malformed number or one the document never had `404 version_not_found`, and the newest version
   * `409 version_is_current`. A file missing from storage answers `500 document_file_missing`, a
   * full storage `507 storage_full`, and storage that can't be reached, a damaged copy (its size or
   * SHA-256 not the old version's) or a copy that breaks off `500 internal_error`; each is logged
   * naming the document and the version. A failed restore adds no version and leaves no copy.
   */
  async restore(signedIn: SignedInContext, id: string, number: string): Promise<Document> {
    const { organizationId } = signedIn.membership;
    const { newest, version } = await this.findVersion(signedIn, id, number, 'edit');
    if (version.number === newest) throw versionIsCurrent();
    const versionId = await this.newVersionId();
    const key = versionStorageKey(organizationId, id, versionId);
    const versionName = `version ${number} of document ${id}`;
    try {
      await this.copy(version, key, versionName);
    } catch (error) {
      if (error instanceof ProblemException) throw error;
      if (isOutOfSpace(error)) throw storageFull();
      throw new Error(`Couldn't copy ${versionName}`, { cause: error });
    }
    return this.addStored(
      signedIn,
      {
        documentId: id,
        versionId,
        key,
        fileName: version.fileName,
        mimeType: version.mimeType,
        sizeBytes: version.sizeBytes,
        sha256: version.sha256,
      },
      { id: version.id, number: version.number },
    );
  }

  /**
   * Copies a version's stored file under `key`, then checks the copy has the version's size and
   * SHA-256; a damaged copy is deleted again and throws. `versionName` names the version for the log.
   */
  private async copy(
    version: { storageKey: string; sizeBytes: number; sha256: string },
    key: string,
    versionName: string,
  ): Promise<void> {
    const { stream } = await openStoredFile(
      this.storage,
      this.logger,
      version.storageKey,
      versionName,
    );
    // Released at once if the copy stops early, rather than holding storage's connection open.
    const copied = await this.storage.upload(key, stream).finally(() => stream.destroy());
    if (copied.sizeBytes === version.sizeBytes && copied.sha256 === version.sha256) return;
    await deleteLeftover(this.storage, key, this.logger);
    throw new Error(
      `The copy of ${versionName} is damaged: ${inspect(copied)} instead of ${inspect({ sizeBytes: version.sizeBytes, sha256: version.sha256 })}`,
    );
  }

  /**
   * Adds a file already in storage under its document's id as the document's new version: with
   * the document (one of the organization's in use) locked, it takes the highest version number
   * plus one, and gives the document the file's extension and a new updated time and person; the
   * rest of the document stays. A document gone meanwhile (say, moved to the trash) answers
   * `404 document_not_found`. Whatever fails, the stored file is deleted again; a file that can't
   * be deleted is logged with its key. Once saved, the version's thumbnail is queued. Records
   * `version.added` with the new number, or for a restore `version.restored` with the new number
   * and the one it came from (`restoredFrom`); either sends `version.created` with the new version's
   * id and, for a restore, the id of the version it came from (and no `document.updated` for the
   * new file name: one change, one event).
   */
  private async addStored(
    signedIn: SignedInContext,
    file: StoredFile,
    restoredFrom: { id: string; number: number } | null,
  ): Promise<Document> {
    const { user, membership } = signedIn;
    const now = this.clock.now();
    let document: Document;
    try {
      document = await this.database.db.transaction(async (tx) => {
        const sight = await this.sight.of(signedIn, tx);
        await lockDocumentInUse(tx, sight, membership.organizationId, file.documentId, 'edit');
        const [current] = await tx
          .select({ fileName: documents.fileName, number: max(documentVersions.versionNumber) })
          .from(documents)
          .innerJoin(documentVersions, eq(documentVersions.documentId, documents.id))
          .where(eq(documents.id, file.documentId))
          .groupBy(documents.id);
        if (!current?.number) throw new Error(`Document ${file.documentId} has no version`);
        await tx.insert(documentVersions).values({
          id: file.versionId,
          documentId: file.documentId,
          organizationId: membership.organizationId,
          versionNumber: current.number + 1,
          fileName: file.fileName,
          changeNote: file.changeNote ?? '',
          storageKey: file.key,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          createdBy: user.id,
          createdAt: now,
          restoredFrom: restoredFrom?.number ?? null,
        });
        await tx
          .update(documents)
          .set({
            fileName: withExtensionOf(current.fileName, file.fileName),
            updatedAt: now,
            updatedBy: user.id,
          })
          .where(eq(documents.id, file.documentId));
        const [saved] = await this.documents.getMany(
          sight,
          membership.organizationId,
          [file.documentId],
          tx,
        );
        if (!saved) throw documentNotFound();
        const number = current.number + 1;
        await this.audit.record(tx, signedIn, {
          subject: { kind: 'document', id: file.documentId, name: saved.title },
          ...(restoredFrom === null
            ? { activity: 'version.added', details: { version: number } }
            : {
                activity: 'version.restored',
                details: { version: number, restoredFrom: restoredFrom.number },
              }),
          event: { versionId: file.versionId, restoredFromVersionId: restoredFrom?.id ?? null },
        });
        return saved;
      });
    } catch (error) {
      await deleteLeftover(this.storage, file.key, this.logger);
      throw error;
    }
    return document;
  }

  /** A new version's id from Postgres, a UUID v7 made the same way as the table's own ids. */
  private async newVersionId(): Promise<string> {
    const { rows } = await this.database.db.execute<{ id: string }>(
      sql`select uuidv7()::text as id`,
    );
    const [row] = rows;
    if (!row) throw new Error('Postgres made no id');
    return row.id;
  }

  /**
   * One page of the history of one of the organization's documents in use, newest first (by
   * number). A malformed id, an unknown one, another organization's, a trashed and a hidden
   * document all answer `404 document_not_found`.
   */
  async list(signedIn: SignedInContext, id: string, query: VersionListQuery): Promise<VersionPage> {
    const { organizationId } = signedIn.membership;
    const { cursor, limit } = query;
    if (!isDocumentId(id)) throw documentNotFound();
    const sight = await this.sight.of(signedIn);
    const [document] = await this.database.db
      .select({ id: documents.id })
      .from(documents)
      .where(documentInUse(sight, organizationId, id));
    if (!document) throw documentNotFound();
    const rows = await this.database.db
      .select({
        number: documentVersions.versionNumber,
        fileName: documentVersions.fileName,
        mimeType: documentVersions.mimeType,
        sizeBytes: documentVersions.sizeBytes,
        sha256: documentVersions.sha256,
        changeNote: documentVersions.changeNote,
        restoredFrom: documentVersions.restoredFrom,
        createdAt: documentVersions.createdAt,
        createdBy: userRefOf(users),
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .innerJoin(users, eq(users.id, documentVersions.createdBy))
      .where(
        and(
          eq(documentVersions.documentId, id),
          cursor && lt(documentVersions.versionNumber, cursor.number),
        ),
      )
      .orderBy(desc(documentVersions.versionNumber))
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      (row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        createdBy: toUserRef(row.createdBy),
      }),
      (last) => versionCursor.encode({ number: last.number }),
    );
  }

  /**
   * Opens version `number` of one of the organization's documents in use for download, saved as
   * the document's current file name with that version's own extension. A malformed id, an unknown
   * one, another organization's, a trashed and a hidden document all answer
   * `404 document_not_found`; then a malformed number or one the document never had
   * `404 version_not_found`. Records
   * `version.downloaded` (with the number) before the file is opened, so no byte is sent without
   * its entry. A file missing from storage answers `500 document_file_missing` and is logged,
   * recording nothing.
   */
  async download(signedIn: SignedInContext, id: string, number: string): Promise<DocumentDownload> {
    const found = await this.findVersion(signedIn, id, number, 'download');
    return recordedDownload(
      this.database,
      this.audit,
      signedIn,
      {
        activity: 'version.downloaded',
        subject: { kind: 'document', id, name: found.title },
        details: { version: found.version.number },
      },
      () => this.openVersion(id, number, found),
    );
  }

  /**
   * Opens version `number` of one of the organization's documents in use for preview (ADR 0023):
   * like {@link download}, but only when that version's own stored type is previewable (else `409
   * document_has_no_preview`, before storage is read), and a TXT only up to its first 1 MB.
   */
  async preview(signedIn: SignedInContext, id: string, number: string): Promise<DocumentDownload> {
    const found = await this.findVersion(signedIn, id, number, 'view');
    requirePreviewable(found.version.mimeType);
    return previewOf(await this.openVersion(id, number, found));
  }

  /** Opens a found version's file, named as the document's file name with its own extension. */
  private async openVersion(
    id: string,
    number: string,
    found: FoundVersion,
  ): Promise<DocumentDownload> {
    const { version } = found;
    const { stream, size } = await openStoredFile(
      this.storage,
      this.logger,
      version.storageKey,
      `version ${number} of document ${id}`,
    );
    return {
      fileName: withExtensionOf(found.fileName, version.fileName),
      mimeType: version.mimeType,
      stream,
      size,
    };
  }

  /**
   * Version `number` of one of the organization's documents in use, with the document's current
   * file name and its newest version's number. A malformed id, an unknown one, another
   * organization's, a trashed and a hidden document answer `404 document_not_found`; then a level
   * on it not including `needed` `403 level_too_low`; then a malformed number or one the
   * document never had `404 version_not_found`.
   */
  private async findVersion(
    signedIn: SignedInContext,
    id: string,
    number: string,
    needed: FolderLevel,
  ): Promise<FoundVersion> {
    if (!isDocumentId(id)) throw documentNotFound();
    const sight = await this.sight.of(signedIn);
    const wanted = isVersionNumber(number)
      ? eq(documentVersions.versionNumber, Number(number))
      : sql`false`;
    const newest = this.database.db
      .select({ number: max(documentVersions.versionNumber) })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, id));
    const [found] = await this.database.db
      .select({
        title: documents.title,
        fileName: documents.fileName,
        ...documentAccessOf(sight),
        newest: sql<number>`(${newest})`.mapWith(Number),
        version: {
          id: documentVersions.id,
          number: documentVersions.versionNumber,
          fileName: documentVersions.fileName,
          storageKey: documentVersions.storageKey,
          mimeType: documentVersions.mimeType,
          sizeBytes: documentVersions.sizeBytes,
          sha256: documentVersions.sha256,
        },
      })
      .from(documents)
      .leftJoin(documentVersions, and(eq(documentVersions.documentId, documents.id), wanted))
      .where(documentInUse(sight, signedIn.membership.organizationId, id));
    if (!found) throw documentNotFound();
    sight.requireOn(found, needed);
    const { version } = found;
    if (!version) throw versionNotFound();
    return { ...found, version };
  }
}
