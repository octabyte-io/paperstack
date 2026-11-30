import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { createdOrder, positionOf, toPage } from '../api-pattern/list-page.js';
import { requireAll } from '../api-pattern/require-all.js';
import { and, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { changedValues } from '../audit/changed-values.js';
import { type NewAuditEntry, AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable } from '../database/database.js';
import {
  documents,
  documentTags,
  documentVersions,
  type FolderLevel,
  folders,
  tags,
  users,
} from '../database/schema/index.js';
import { valuesOfDocument } from '../fields/field-values.js';
import { lockFolders } from '../folders/folder-lock.js';
import { FoldersService } from '../folders/folders.service.js';
import { trimDocumentsIn } from '../folders/limited-documents.js';
import { refuseWidening } from '../folders/move-access.js';
import { isTagId, tagsNotFound } from '../tags/tag-not-found.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import { STORAGE } from '../storage/storage.module.js';
import { supportsThumbnail } from '../thumbnails/thumbnail-types.js';
import { TrashService } from '../trash/trash.service.js';
import { DuplicateFinder } from '../uploads/duplicate-finder.js';
import { currentVersion } from './current-version.js';
import { fieldFilter } from './field-filter.js';
import { tagsSql } from './filter-sql.js';
import { documentAccessOf, documentInUse, inUse } from './document-in-use.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';
import { personRemoved } from './access-entries.js';
import { lockDocumentInUse } from './lock-document.js';
import { pluginsCanSee } from './plugins-can-see.js';
import { refuseTrimming } from './move-trim.js';
import type {
  Document,
  DocumentListQuery,
  DocumentPage,
  EditDocumentInput,
  FolderRef,
  UploadedDocument,
} from './documents.schemas.js';
import { titleFrom } from './upload-names.js';
import { toUserRef, type UserRef, userRefOf } from './user-ref.js';
import { deleteLeftover, type StoredFile } from './upload-storage.js';
import { type DocumentDownload, openStoredFile, recordedDownload } from './stored-download.js';
import { previewOf, requirePreviewable } from './stored-preview.js';
import { thumbnailUrl } from './version-thumbnail.js';

/**
 * A document with its current version's type, size, number, id and thumbnail state, and who added and
 * last changed it, as read from the database.
 */
interface DocumentRow {
  id: string;
  title: string;
  fileName: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  versionNumber: number;
  versionId: string;
  thumbnailKey: string | null;
  thumbnailFailed: boolean;
  createdAt: Date;
  createdBy: UserRef;
  updatedAt: Date;
  updatedBy: UserRef;
  tags: Document['tags'];
  folder: Document['folder'];
  values: Document['values'];
  limited: boolean;
  /** The level the document names the person with, when it is limited and names them. */
  ownLevel: FolderLevel | null;
  /** Whether plugins can see it: not limited, and in no limited folder. */
  pluginsCanSee: boolean;
}

/** A document as every answer shows it to the person with `sight`, with their level on it. */
const toDocument = (row: DocumentRow, sight: Sight): Document => ({
  id: row.id,
  title: row.title,
  fileName: row.fileName,
  description: row.description,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  versionNumber: row.versionNumber,
  versionId: row.versionId,
  thumbnailUrl: row.thumbnailKey === null ? null : thumbnailUrl(row.id, row.versionNumber),
  thumbnailPending:
    row.thumbnailKey === null && !row.thumbnailFailed && supportsThumbnail(row.mimeType),
  createdAt: row.createdAt.toISOString(),
  createdBy: toUserRef(row.createdBy),
  updatedAt: row.updatedAt.toISOString(),
  updatedBy: toUserRef(row.updatedBy),
  tags: row.tags,
  folder: row.folder && { id: row.folder.id, name: row.folder.name },
  values: row.values,
  // Only documents the sight sees are ever shown, so the level is always known.
  level: sight.levelOn({ ...row, folderId: row.folder?.id ?? null }) ?? 'view',
  limited: row.limited,
  pluginsCanSee: row.pluginsCanSee,
});

/**
 * What an edit really changes, as its audit entry keeps it: the title and the file name with their
 * `from` and `to`, the description only as `changed` (it can be long).
 */
function editsOf(
  before: { title: string; fileName: string; description: string },
  edit: Omit<EditDocumentInput, 'folderId' | 'trimAccess'>,
): Record<string, unknown> {
  const changed = (field: 'title' | 'fileName' | 'description') =>
    edit[field] !== undefined && edit[field] !== before[field];
  return {
    ...(changed('title') && { title: { from: before.title, to: edit.title } }),
    ...(changed('fileName') && { fileName: { from: before.fileName, to: edit.fileName } }),
    ...(changed('description') && { description: 'changed' }),
  };
}

/** A document's tags as a JSON array of `{ id, name, color }`, by name ignoring case then id. */
const tagsOfDocument = sql<Document['tags']>`coalesce(
  (select json_agg(json_build_object('id', ${tags.id}, 'name', ${tags.name}, 'color', ${tags.color})
                   order by lower(${tags.name}), ${tags.id})
   from ${documentTags} join ${tags} on ${tags.id} = ${documentTags.tagId}
   where ${documentTags.documentId} = ${documents.id}),
  '[]'::json)`;

const creators = alias(users, 'creators');
const updaters = alias(users, 'updaters');

/** Documents of the caller's organization. */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly trash: TrashService,
    private readonly folders: FoldersService,
    private readonly duplicates: DuplicateFinder,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Records an uploaded file, already in storage, as a new document and its version 1 in the
   * organization's folder `folderId` (left out, at the top), in one transaction that also records
   * `document.uploaded` (with the folder's name, `null` at the top), sending `document.created` with
   * the first version's id and the folder's id. A folder is checked under the
   * organization's folder lock, so an access change in progress settles first; one hidden from the
   * person answers `404 folder_not_found` as a missing one does; then a level without Upload there
   * (the Default level at the top) `403 level_too_low`. If the transaction fails the
   * stored file is deleted again, so storage and database agree; a file that can't be deleted is
   * logged with its key, to be removed by hand. Once saved, the version's thumbnail and file text are
   * queued.
   * Answers the new document with the other documents already keeping the same bytes
   * (`duplicateOf`, never the new one); a Duplicate is never refused.
   */
  async create(
    signedIn: SignedInContext,
    file: StoredFile,
    folderId: string | undefined,
  ): Promise<UploadedDocument> {
    const { user, membership } = signedIn;
    const now = this.clock.now();
    const title = titleFrom(file.fileName);
    let folder: FolderRef | null = null;
    let sight: Sight | undefined;
    let seenByPlugins = true;
    try {
      await this.database.db.transaction(async (tx) => {
        if (folderId !== undefined) await lockFolders(tx, membership.organizationId);
        folder = await this.folders.uploadPlaceOf(signedIn, folderId, tx);
        sight = await this.sight.of(signedIn, tx);
        await tx.insert(documents).values({
          id: file.documentId,
          organizationId: membership.organizationId,
          folderId: folder?.id ?? null,
          title,
          fileName: file.fileName,
          createdBy: user.id,
          createdAt: now,
          updatedBy: user.id,
          updatedAt: now,
        });
        await tx.insert(documentVersions).values({
          id: file.versionId,
          documentId: file.documentId,
          organizationId: membership.organizationId,
          versionNumber: 1,
          fileName: file.fileName,
          storageKey: file.key,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          createdBy: user.id,
          createdAt: now,
        });
        const [seen] = await tx
          .select({ pluginsCanSee })
          .from(documents)
          .where(eq(documents.id, file.documentId));
        seenByPlugins = seen?.pluginsCanSee ?? false;
        await this.audit.record(tx, signedIn, {
          activity: 'document.uploaded',
          subject: { kind: 'document', id: file.documentId, name: title },
          details: { folder: folder?.name ?? null },
          event: { versionId: file.versionId, folderId: folder?.id ?? null },
        });
      });
    } catch (error) {
      await deleteLeftover(this.storage, file.key, this.logger);
      throw error;
    }
    // Only an active membership may upload.
    const uploader = { id: user.id, name: user.name, deactivated: false };
    const duplicateOf = await this.duplicates.find(signedIn, file.sha256, {
      documentId: file.documentId,
    });
    const document = toDocument(
      {
        id: file.documentId,
        title,
        fileName: file.fileName,
        description: '',
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        versionNumber: 1,
        versionId: file.versionId,
        thumbnailKey: null,
        thumbnailFailed: false,
        createdAt: now,
        createdBy: uploader,
        updatedAt: now,
        updatedBy: uploader,
        tags: [],
        folder,
        values: [],
        limited: false,
        ownLevel: null,
        pluginsCanSee: seenByPlugins,
      },
      sight ?? (await this.sight.of(signedIn)),
    );
    return { ...document, duplicateOf };
  }

  /**
   * One page of an organization's documents in use the person sees, newest first (`created_at`,
   * then `id`), each with its current version's type and size: every document, only those
   * directly in one folder, or only those at the top (`folder` is `top`); of those, only the ones
   * with every tag in `tag` and meeting every condition in `field`. Reads one row more than asked
   * to learn whether a next page exists. A malformed, unknown or other organization's folder
   * answers `404 folder_not_found`, such tags `404 tag_not_found` and such fields
   * `404 field_not_found`, listing them, and users with no membership in the organization
   * `404 user_not_found` listing them; a condition its field doesn't take, `400 validation_failed`
   * on `field`.
   *
   * The page's ids are picked first by a sub-query with its own limit, which Postgres never pulls
   * into the outer query: it is planned and run on its own (fenced), so the filter's `EXISTS`
   * conditions are never planned together with the list's joins.
   */
  async list(signedIn: SignedInContext, query: DocumentListQuery): Promise<DocumentPage> {
    const { organizationId } = signedIn.membership;
    const { cursor, limit, folder, tag = [], field = [], tz } = query;
    const page = createdOrder(documents, 'desc', cursor);
    const where = folder === undefined ? undefined : await this.inFolder(signedIn, folder);
    const tagged = await this.withEveryTag(organizationId, tag);
    const filtered = await fieldFilter(
      this.database.db,
      organizationId,
      signedIn.user.id,
      field,
      tz,
    );
    const sight = await this.sight.of(signedIn);
    const picked = this.database.db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          inUse(sight),
          where,
          tagged,
          filtered,
          page.after,
        ),
      )
      .orderBy(...page.order)
      .limit(limit + 1);
    const rows = await this.selectDocuments(sight)
      .where(inArray(documents.id, picked))
      .orderBy(...page.order);
    return toPage(rows, limit, (row) => toDocument(row, sight));
  }

  /**
   * One of the organization's documents in use. A malformed id, an unknown one, another
   * organization's, a trashed and a hidden document all answer `404 document_not_found`.
   */
  async get(signedIn: SignedInContext, id: string): Promise<Document> {
    if (!isDocumentId(id)) throw documentNotFound();
    const sight = await this.sight.of(signedIn);
    const [row] = await this.selectDocuments(sight).where(
      documentInUse(sight, signedIn.membership.organizationId, id),
    );
    if (!row) throw documentNotFound();
    return toDocument(row, sight);
  }

  /**
   * Finds one of the organization's documents in use for a change needing the level `needed` on
   * it, answering its id. A malformed id, an unknown one, another organization's, a
   * trashed and a hidden document all answer `404 document_not_found`; then a level too low
   * `403 level_too_low`.
   */
  async findFor(signedIn: SignedInContext, id: string, needed: FolderLevel): Promise<string> {
    if (!isDocumentId(id)) throw documentNotFound();
    const sight = await this.sight.of(signedIn);
    const [found] = await this.database.db
      .select({ id: documents.id, ...documentAccessOf(sight) })
      .from(documents)
      .where(documentInUse(sight, signedIn.membership.organizationId, id));
    if (!found) throw documentNotFound();
    sight.requireOn(found, needed);
    return found.id;
  }

  /**
   * The organization's documents in use that `sight` sees among `ids` (well-formed document ids),
   * in the order of `ids`; the others are left out. Inside a transaction it reads what that
   * transaction sees.
   */
  async getMany(
    sight: Sight,
    organizationId: string,
    ids: readonly string[],
    db: Queryable = this.database.db,
  ): Promise<Document[]> {
    const rows = await this.selectDocuments(sight, db).where(
      and(
        inArray(documents.id, [...ids]),
        eq(documents.organizationId, organizationId),
        inUse(sight),
      ),
    );
    const found = new Map(rows.map((row) => [row.id, toDocument(row, sight)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  /**
   * Saves the fields sent in `edit` on one of the organization's documents in use and answers it.
   * Updated at and by move only when a title, file name or description really changes: moving the
   * document to another folder (`folderId`, `null` for the top) leaves them as they are. Fields not
   * sent stay as they are, so two people editing different fields both keep their change; on the
   * same field the later save wins. A malformed id, an unknown one, another organization's, a
   * trashed and a hidden document all answer `404 document_not_found`, whatever else is sent;
   * then such a folder answers `404 folder_not_found`. Then the person's level refuses with
   * `403 level_too_low` unless it includes Edit in the document's folder for a title, file name or
   * description sent, and for a move Delete there and Upload where it lands (the Default level at
   * the top; sending the folder it already sits in is no move), so a request doing both needs
   * both. A moved document takes the access of where it lands; a move that would let more people
   * see it answers `403 more_people_would_see` unless the person sees everything (the Owner and
   * Admins). A limited document keeps its own list instead, trimmed to the people who see the new
   * place, so anyone who may move it may; a move that would take someone off it answers
   * `409 people_would_lose_access` unless `trimAccess` is sent (see {@link refuseTrimming}). A refused
   * edit changes nothing. A real move records `document.moved` (the folders' names, `null` for the
   * top), sending `document.moved` with the folder id as `{ from, to }` and starting a
   * `document.person_removed` for each person the move took off its list; a real change records `document.edited` (see {@link editsOf}), sending
   * `document.updated` with each changed title, file name and description as `{ from, to }`. A save
   * doing both writes both entries, each sending its own event; one that changes nothing records
   * nothing.
   */
  async edit(signedIn: SignedInContext, id: string, edit: EditDocumentInput): Promise<Document> {
    if (!isDocumentId(id)) throw documentNotFound();
    const { organizationId } = signedIn.membership;
    const { folderId, trimAccess = false, ...fields } = edit;
    await this.database.db.transaction(async (tx) => {
      // A move checks sight and access under the folder lock, so it never races an access change.
      if (folderId !== undefined) await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const thisDocument = documentInUse(sight, organizationId, id);
      // The document first, so a missing one is never answered as a missing folder. Not locked
      // yet: the folder is locked first below, in the same order as deleting a folder takes them.
      const [found] = await tx.select({ id: documents.id }).from(documents).where(thisDocument);
      if (!found) throw documentNotFound();
      const to =
        folderId === undefined || folderId === null
          ? folderId
          : await this.folders.folderOf(signedIn, folderId, 'view', tx);
      const [before] = await tx
        .select({
          title: documents.title,
          fileName: documents.fileName,
          description: documents.description,
          folder: { id: folders.id, name: folders.name },
          ...documentAccessOf(sight),
        })
        .from(documents)
        .leftJoin(folders, eq(folders.id, documents.folderId))
        .where(thisDocument)
        .for('no key update', { of: documents });
      if (!before) throw documentNotFound();
      const from = before.folder?.id ?? null;
      const moves = to !== undefined && (to?.id ?? null) !== from;
      if (Object.keys(fields).length > 0) sight.requireOn(before, 'edit');
      if (moves) {
        sight.requireOn(before, 'delete');
        sight.require(to?.id ?? null, 'upload');
      }
      const entries: NewAuditEntry[] = [];
      const name = fields.title ?? before.title;
      if (moves) {
        // A limited document keeps its own list, trimmed to the new place: it never widens.
        if (!before.limited)
          await refuseWidening(tx, organizationId, sight, { documentIn: from }, to?.id ?? null);
        const tree = await refuseTrimming(
          tx,
          organizationId,
          sight,
          { document: id, to: to?.id ?? null },
          trimAccess,
        );
        await tx
          .update(documents)
          .set({ folderId: to?.id ?? null })
          .where(eq(documents.id, id));
        // Moving to the top keeps the list: everyone sees the top.
        const trimmed = to ? await trimDocumentsIn(tx, tree, [to.id]) : [];
        const lost = trimmed.find((document) => document.id === id)?.people ?? [];
        // Each person taken off starts their own removal (see the ADR on knock-on changes
        // sending one event per thing), naming the document as the move's entry does.
        const document = { id, title: name };
        entries.push({
          activity: 'document.moved',
          subject: { kind: 'document', id, name },
          details: { folder: { from: before.folder?.name ?? null, to: to?.name ?? null } },
          event: { changes: { folderId: { from, to: to?.id ?? null } } },
          started: lost.map(({ level, ...person }) => personRemoved(document, person, level)),
        });
      }
      const changed = editsOf(before, fields);
      if (Object.keys(changed).length > 0) {
        await tx
          .update(documents)
          .set({ ...fields, updatedAt: this.clock.now(), updatedBy: signedIn.user.id })
          .where(eq(documents.id, id));
        const { title, fileName, description } = before;
        entries.push({
          activity: 'document.edited',
          subject: { kind: 'document', id, name },
          details: changed,
          event: { changes: changedValues({ title, fileName, description }, fields) },
        });
      }
      if (entries.length > 0) await this.audit.record(tx, signedIn, entries);
    });
    return this.get(signedIn, id);
  }

  /**
   * Moves one of the organization's documents in use to the trash, recording `document.trashed`. A
   * malformed id, an unknown one, another organization's and one already in the trash all answer
   * `404 document_not_found`; then a level without Delete on it `403 level_too_low`.
   */
  async moveToTrash(signedIn: SignedInContext, id: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const sight = await this.sight.of(signedIn, tx);
      await lockDocumentInUse(tx, sight, signedIn.membership.organizationId, id, 'delete');
      const [moved] = await this.trash.moveToTrash(signedIn, [id], tx);
      if (!moved) throw documentNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'document.trashed',
        subject: { kind: 'document', id: moved.id, name: moved.title },
        event: {},
      });
    });
  }

  /**
   * Where a document sits directly in `folder` (one of the organization's folders the person can
   * see), or at the top when it is `top`. Any other folder answers `404 folder_not_found`.
   */
  private async inFolder(signedIn: SignedInContext, folder: string): Promise<SQL> {
    if (folder === 'top') return isNull(documents.folderId);
    await this.folders.folderOf(signedIn, folder, 'view');
    return eq(documents.folderId, folder);
  }

  /**
   * Where a document has every one of the organization's tags `tagIds`, checked first: ids that
   * are malformed, unknown or another organization's answer `404 tag_not_found` listing them.
   */
  private async withEveryTag(organizationId: string, tagIds: string[]): Promise<SQL | undefined> {
    if (tagIds.length === 0) return undefined;
    await requireAll(
      tagIds,
      isTagId,
      (wellFormed) =>
        this.database.db
          .select({ id: tags.id })
          .from(tags)
          .where(and(eq(tags.organizationId, organizationId), inArray(tags.id, wellFormed))),
      tagsNotFound,
    );
    return tagsSql(this.database.db, { allOf: tagIds });
  }

  /**
   * Documents with their current version's type, size, number, id and thumbnail state, who added and
   * last changed them, the folder they sit in, and their own rule for the person with `sight`.
   */
  private selectDocuments(sight: Sight, db: Queryable = this.database.db) {
    const current = currentVersion(db);
    return db
      .select({
        id: documents.id,
        title: documents.title,
        fileName: documents.fileName,
        description: documents.description,
        mimeType: current.mimeType,
        sizeBytes: current.sizeBytes,
        versionNumber: current.versionNumber,
        versionId: current.versionId,
        thumbnailKey: current.thumbnailKey,
        thumbnailFailed: current.thumbnailFailed,
        createdAt: documents.createdAt,
        position: positionOf(documents.createdAt),
        createdBy: userRefOf(creators),
        updatedAt: documents.updatedAt,
        updatedBy: userRefOf(updaters),
        tags: tagsOfDocument,
        folder: { id: folders.id, name: folders.name },
        values: valuesOfDocument,
        limited: documents.limited,
        ownLevel: documentAccessOf(sight).ownLevel,
        pluginsCanSee,
      })
      .from(documents)
      .innerJoinLateral(current, sql`true`)
      .innerJoin(creators, eq(creators.id, documents.createdBy))
      .innerJoin(updaters, eq(updaters.id, documents.updatedBy))
      .leftJoin(folders, eq(folders.id, documents.folderId));
  }

  /**
   * Opens the current version (highest version number) of one of the organization's documents in
   * use for download, to be saved under its file name. A malformed id, an unknown one, another
   * organization's, a trashed and a hidden document all answer `404 document_not_found`. Records
   * `document.downloaded` (with the version number) before the file is opened, so no byte is sent
   * without its entry. A file missing from storage answers `500 document_file_missing` and is
   * logged with the document id, recording nothing; any other storage failure passes through
   * (`500 internal_error`).
   */
  async download(signedIn: SignedInContext, id: string): Promise<DocumentDownload> {
    const current = await this.currentFile(signedIn, id, 'download');
    return recordedDownload(
      this.database,
      this.audit,
      signedIn,
      {
        activity: 'document.downloaded',
        subject: { kind: 'document', id, name: current.title },
        details: { version: current.versionNumber },
      },
      () => this.openFile(id, current),
    );
  }

  /**
   * Opens the current version of one of the organization's documents in use for preview (ADR
   * 0023): like {@link download}, but only for a previewable type (else `409
   * document_has_no_preview`, before storage is read), and a TXT only up to its first 1 MB.
   */
  async preview(signedIn: SignedInContext, id: string): Promise<DocumentDownload> {
    const current = await this.currentFile(signedIn, id, 'view');
    requirePreviewable(current.mimeType);
    return previewOf(await this.openFile(id, current));
  }

  /**
   * The current version's stored file of a document in use the person sees, or
   * `404 document_not_found`; then, when their level on it doesn't include `needed`,
   * `403 level_too_low`.
   */
  private async currentFile(
    signedIn: SignedInContext,
    id: string,
    needed: FolderLevel,
  ): Promise<CurrentFile> {
    const { organizationId } = signedIn.membership;
    if (!isDocumentId(id)) throw documentNotFound();
    const sight = await this.sight.of(signedIn);
    const [current] = await this.database.db
      .select({
        title: documents.title,
        fileName: documents.fileName,
        ...documentAccessOf(sight),
        versionNumber: documentVersions.versionNumber,
        storageKey: documentVersions.storageKey,
        mimeType: documentVersions.mimeType,
      })
      .from(documents)
      .innerJoin(documentVersions, eq(documentVersions.documentId, documents.id))
      .where(documentInUse(sight, organizationId, id))
      .orderBy(desc(documentVersions.versionNumber))
      .limit(1);
    if (!current) throw documentNotFound();
    sight.requireOn(current, needed);
    return current;
  }

  /** Opens document `id`'s current file from storage. */
  private async openFile(id: string, current: CurrentFile): Promise<DocumentDownload> {
    const { stream, size } = await openStoredFile(
      this.storage,
      this.logger,
      current.storageKey,
      `document ${id}`,
    );
    return { fileName: current.fileName, mimeType: current.mimeType, stream, size };
  }
}

/** Where a document's current file is stored, and what its download needs to know. */
interface CurrentFile {
  title: string;
  fileName: string;
  versionNumber: number;
  storageKey: string;
  mimeType: string;
}
