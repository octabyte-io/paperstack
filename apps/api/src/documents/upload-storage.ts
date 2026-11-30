import type { Readable } from 'node:stream';
import { Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { sql } from 'drizzle-orm';
import { createValidationPipe, validationFailed } from '../api-pattern/validation.js';
import type { Database } from '../database/database.js';
import { signedInOf } from '../sessions/signed-in.js';
import { versionStorageKey } from '../storage/storage-keys.js';
import { checkFileType } from '../uploads/file-type-check.js';
import type { AllowedTypes } from '../uploads/known-types.js';
import { VersionFields } from './documents.schemas.js';
import { fileNameFrom } from './upload-names.js';

/** A file part as multer hands it to a storage engine (its claimed `mimetype` is never used). */
interface IncomingFile {
  originalname: string;
  stream: Readable;
}

/** What the engine adds to the file once it is stored; the controller reads it as `@UploadedFile()`. */
export interface StoredFile {
  documentId: string;
  versionId: string;
  key: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  /**
   * An added version's Change note, trimmed (empty means none), when it was sent before the file;
   * left out otherwise, and for a new document's file.
   */
  changeNote?: string;
}

/**
 * The documents whose upload adds a version to them, by request. Multer hands its storage engine
 * nothing but the request, and Nest builds one engine for both upload routes, so the version route's
 * interceptor leaves the checked document here for {@link UploadStorage} to read.
 */
const versionUploads = new WeakMap<object, string>();

/**
 * Makes `request`'s file a new version of document `documentId` (checked by the caller) rather than
 * a new document: stored under that document's id, with the form fields before it checked.
 */
export function uploadAsVersionOf(request: object, documentId: string): void {
  versionUploads.set(request, documentId);
}

/** The form fields sent after an added version's file, which come too late to be read. */
export function fieldsAfterFile(request: { body?: object }, file: StoredFile): string[] {
  const sent = Object.keys(request.body ?? {});
  return file.changeNote === undefined ? sent : sent.filter((field) => field !== 'changeNote');
}

/**
 * Deletes a stored file whose rows could not be saved, so storage and database agree; one that
 * can't be deleted is logged with its key, to be removed by hand.
 */
export async function deleteLeftover(
  storage: StorageProvider,
  key: string,
  logger: Logger,
): Promise<void> {
  await storage.delete(key).catch((error: unknown) => {
    logger.error(
      `Left a stored file behind under key ${key} after its upload failed; delete it by hand. ${String(error)}`,
    );
  });
}

type Done = (error: unknown, stored?: StoredFile) => void;

/**
 * A multer storage engine that pipes the uploaded file straight into storage, with no memory
 * buffer or temp copy. The document and version ids, and so the key
 * `<organizationId>/<documentId>/<versionId>`, are chosen before the first byte is read: a new
 * document's id, or for an added version the document's own (see {@link uploadAsVersionOf}), whose
 * form fields are checked first.
 */
export class UploadStorage {
  private readonly logger = new Logger('Upload');
  private readonly pipe = createValidationPipe();

  constructor(
    private readonly storage: StorageProvider,
    private readonly database: Database,
    private readonly allowedTypes: AllowedTypes,
  ) {}

  _handleFile(request: object, file: IncomingFile, done: Done): void {
    this.store(request, file).then(
      (stored) => {
        done(null, stored);
      },
      (error: unknown) => {
        file.stream.resume();
        done(error);
      },
    );
  }

  /** Called by multer when a stored file must go again (say, the form had more after it). */
  _removeFile(_: object, file: StoredFile, done: (error: unknown) => void): void {
    this.storage.delete(file.key).then(
      () => {
        done(null);
      },
      (error: unknown) => {
        this.logger.error(
          `Couldn't delete the stored file under key ${file.key}: ${String(error)}`,
        );
        done(error);
      },
    );
  }

  private async store(request: object, file: IncomingFile): Promise<StoredFile> {
    const fileName = fileNameFrom(file.originalname);
    if (fileName === undefined) {
      throw validationFailed([{ field: 'file', message: 'Must have a file name.' }]);
    }
    const versionOf = versionUploads.get(request);
    const fields = versionOf === undefined ? undefined : await this.fieldsOf(request);
    const { mimeType, stream } = await checkFileType(file.stream, fileName, this.allowedTypes);
    const { organizationId } = signedInOf(request).membership;
    // A version's minted document id goes unused: one round trip makes both ids either way.
    const ids = await this.newIds();
    const documentId = versionOf ?? ids.documentId;
    const { versionId } = ids;
    const key = versionStorageKey(organizationId, documentId, versionId);
    const { sizeBytes, sha256 } = await this.storage.upload(key, stream);
    return {
      documentId,
      versionId,
      key,
      fileName,
      mimeType,
      sizeBytes,
      sha256,
      ...(fields?.changeNote !== undefined && { changeNote: fields.changeNote }),
    };
  }

  /** An added version's form fields so far, those sent before its file; refused when bad. */
  private async fieldsOf(request: object): Promise<VersionFields> {
    const { body } = request as { body?: object };
    return this.pipe.transform({ ...body }, { type: 'body', schema: VersionFields });
  }

  /** Two UUID v7s from Postgres, made the same way as the tables' own ids. */
  private async newIds(): Promise<{ documentId: string; versionId: string }> {
    const { rows } = await this.database.db.execute<{ documentId: string; versionId: string }>(
      sql`select uuidv7()::text as "documentId", uuidv7()::text as "versionId"`,
    );
    const [ids] = rows;
    if (!ids) throw new Error('Postgres made no ids');
    return ids;
  }
}
