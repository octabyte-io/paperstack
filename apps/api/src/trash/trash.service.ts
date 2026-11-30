import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import { positionOf, toPage } from '../api-pattern/list-page.js';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder, bySystem, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { Database, type Transaction } from '../database/database.js';
import {
  documentPeople,
  documents,
  documentVersions,
  memberships,
  users,
} from '../database/schema/index.js';
import { currentVersion } from '../documents/current-version.js';
import {
  allowing,
  documentAccessOf,
  documentInTrash,
  inTrash,
  inUse,
} from '../documents/document-in-use.js';
import { documentNotFound, isDocumentId } from '../documents/document-not-found.js';
import { FilesToDelete } from '../file-deletes/files-to-delete.js';
import { toUserRef, type UserRef, userRefOf } from '../documents/user-ref.js';
import { byName, listedUser } from '../folders/access-people.js';
import { lockFolders } from '../folders/folder-lock.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { reaches } from '../sight/levels.js';
import { SightService } from '../sight/sight.service.js';
import {
  type TrashedDocument,
  type TrashListQuery,
  type TrashPage,
  trashCursor,
} from './trash.schemas.js';

/** How long a document stays in the trash before it is deleted for good. */
export const trashKeepsFor = 30 * day;

/** A trashed document as read from the database. */
interface TrashRow {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  deletedAt: Date;
  deletedBy: UserRef;
  leftToOwnerAndAdmins: boolean;
  limited: boolean;
}

/** A document just moved to the trash, with its title, for the caller to record. */
interface MovedToTrash {
  id: string;
  title: string;
}

/** A document just deleted for good. */
interface DeletedForGood extends MovedToTrash {
  organizationId: string;
}

/** The entry for one document deleted for good. */
const deletedForGood = (document: MovedToTrash): NewAuditEntry => ({
  activity: 'document.deleted_for_good',
  subject: { kind: 'document', id: document.id, name: document.title },
  event: {},
});

const toTrashedDocument = (row: TrashRow, peopleWithAccess: UserRef[] | null): TrashedDocument => ({
  id: row.id,
  title: row.title,
  fileName: row.fileName,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  deletedAt: row.deletedAt.toISOString(),
  deletedBy: toUserRef(row.deletedBy),
  deletedForGoodAt: new Date(row.deletedAt.getTime() + trashKeepsFor).toISOString(),
  leftToOwnerAndAdmins: row.leftToOwnerAndAdmins,
  limited: row.limited,
  peopleWithAccess,
});

/**
 * The organization's one shared trash (see the ADR on deleting moving a document to the trash).
 * Moving to the trash and restoring touch only deleted at / deleted by: what a document is, and
 * when and by whom it was last changed, stay as they were.
 */
@Injectable()
export class TrashService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly filesToDelete: FilesToDelete,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * One page of the organization's trash as the person sees it (see the ADR on hidden folders never
   * blocking a name and the trash keeping their documents hidden): only documents whose folder (the
   * top for one in no folder) gives them Delete, the one list filtered by level. Newest-trashed first
   * (`deleted_at`, then `id`), each with its current version's type and size. Reads one row more
   * than asked to learn whether a next page exists.
   */
  async list(signedIn: SignedInContext, query: TrashListQuery): Promise<TrashPage> {
    const { cursor, limit } = query;
    const sight = await this.sight.of(signedIn);
    const current = currentVersion(this.database.db);
    const rows = await this.database.db
      .select({
        id: documents.id,
        title: documents.title,
        fileName: documents.fileName,
        mimeType: current.mimeType,
        sizeBytes: current.sizeBytes,
        // Never null here: the where clause keeps only trashed documents.
        deletedAt: sql<Date>`${documents.deletedAt}`.mapWith(documents.deletedAt),
        position: positionOf(documents.deletedAt),
        deletedBy: userRefOf(users),
        leftToOwnerAndAdmins: documents.leftToOwnerAndAdmins,
        limited: documents.limited,
      })
      .from(documents)
      .innerJoinLateral(current, sql`true`)
      .innerJoin(users, eq(users.id, documents.deletedBy))
      .where(
        and(
          eq(documents.organizationId, signedIn.membership.organizationId),
          inTrash(sight),
          allowing(sight, 'delete'),
          cursor &&
            sql`(${documents.deletedAt}, ${documents.id}) < (${cursor.deletedAt}::timestamptz, ${cursor.id}::uuid)`,
        ),
      )
      .orderBy(desc(documents.deletedAt), desc(documents.id))
      .limit(limit + 1);
    const named = await this.peopleOn(
      rows
        .slice(0, limit)
        .filter((row) => row.leftToOwnerAndAdmins && row.limited)
        .map((row) => row.id),
    );
    return toPage(
      rows,
      limit,
      (row) => toTrashedDocument(row, named.get(row.id) ?? null),
      (last) => trashCursor.encode({ deletedAt: last.position, id: last.id }),
    );
  }

  /**
   * The people named on each of the limited documents `ids`, A to Z, deactivated or not: who sees
   * one restored to the top, besides the Owner and Admins. Only for documents left to the Owner and
   * Admins, whom alone the trash shows them to, so the list never reaches anyone else.
   */
  private async peopleOn(ids: string[]): Promise<Map<string, UserRef[]>> {
    const named = new Map<string, UserRef[]>(ids.map((id) => [id, []]));
    if (ids.length === 0) return named;
    const rows = await this.database.db
      .select({ documentId: documentPeople.documentId, user: listedUser })
      .from(documentPeople)
      .innerJoin(memberships, eq(memberships.id, documentPeople.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(inArray(documentPeople.documentId, ids))
      .orderBy(...byName);
    for (const { documentId, user } of rows) named.get(documentId)?.push(user);
    return named;
  }

  /**
   * Moves the given documents of the caller's organization that are in use, and that the caller
   * can see, to the trash, all at the same moment, inside `tx` (so a caller can trash many as part of its own change, and record
   * it there). Ids that are malformed, unknown, another organization's, hidden from the caller or
   * already in the trash are skipped; answers the documents it moved, with their titles.
   */
  async moveToTrash(
    signedIn: SignedInContext,
    ids: readonly string[],
    tx: Transaction,
  ): Promise<MovedToTrash[]> {
    const wellFormed = ids.filter(isDocumentId);
    if (wellFormed.length === 0) return [];
    const sight = await this.sight.of(signedIn, tx);
    return tx
      .update(documents)
      .set({ deletedAt: this.clock.now(), deletedBy: signedIn.user.id })
      .where(
        and(
          inArray(documents.id, wellFormed),
          eq(documents.organizationId, signedIn.membership.organizationId),
          inUse(sight),
        ),
      )
      .returning({ id: documents.id, title: documents.title });
  }

  /**
   * Takes one of the organization's documents back out of the trash, just as it was, recording
   * `document.restored`: back in its folder, with that folder's access, or at the top once its
   * folder is gone. A document left to the Owner and Admins is no longer once restored. Any id not
   * in its trash right now as the person sees it answers `404 document_not_found`, as does a limited
   * one without Delete on it; then a level without Delete in its folder (the top once its folder is
   * gone) `403 level_too_low`. Holds the organization's folder lock, so the folder and its access
   * stay as checked.
   */
  async restore(signedIn: SignedInContext, id: string): Promise<void> {
    if (!isDocumentId(id)) throw documentNotFound();
    const { organizationId } = signedIn.membership;
    await this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const [trashed] = await tx
        .select(documentAccessOf(sight))
        .from(documents)
        .where(documentInTrash(sight, organizationId, id))
        .for('update');
      if (!trashed) throw documentNotFound();
      // A limited document shows in the trash only to people with Delete on it: to anyone else
      // it is missing, as on the trash list.
      const level = sight.levelOn(trashed);
      if (trashed.limited && !(level && reaches(level, 'delete'))) throw documentNotFound();
      sight.requireOn(trashed, 'delete');
      const [restored] = await tx
        .update(documents)
        .set({ deletedAt: null, deletedBy: null, leftToOwnerAndAdmins: false })
        .where(eq(documents.id, id))
        .returning({ title: documents.title, folderId: documents.folderId });
      if (!restored) throw documentNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'document.restored',
        subject: { kind: 'document', id, name: restored.title },
        event: { folderId: restored.folderId },
      });
    });
  }

  /**
   * Deletes one of the organization's documents in the trash for good, leaving its stored files
   * waiting to be deleted, recording `document.deleted_for_good`. Any id not in its trash right now
   * as the caller sees it answers `404 document_not_found`.
   */
  async deleteForGood(signedIn: SignedInContext, id: string): Promise<void> {
    if (!isDocumentId(id)) throw documentNotFound();
    await this.deleteForGoodWhere(
      async (tx, [deleted]) => {
        if (!deleted) throw documentNotFound();
        await this.audit.record(tx, signedIn, deletedForGood(deleted));
      },
      eq(documents.id, id),
      eq(documents.organizationId, signedIn.membership.organizationId),
      await this.seenInTrash(signedIn),
    );
  }

  /**
   * Deletes for good everything in the organization's trash right now that the caller sees there,
   * in one go, recording `trash.emptied` with one `document.deleted_for_good` per document started
   * by it. Emptying an empty trash records nothing.
   */
  async empty(signedIn: SignedInContext): Promise<void> {
    const { organizationId } = signedIn.membership;
    await this.deleteForGoodWhere(
      async (tx, deleted) => {
        if (deleted.length === 0) return;
        await this.audit.record(tx, signedIn, {
          activity: 'trash.emptied',
          subject: await organizationSubject(tx, organizationId),
          started: deleted.map(deletedForGood),
        });
      },
      eq(documents.organizationId, organizationId),
      await this.seenInTrash(signedIn),
    );
  }

  /**
   * The documents in the trash `signedIn` sees there: all of them for the Owner and Admins, who
   * alone may delete for good as people; a plugin with `trash:delete` never reaches one hidden from
   * it (ADR 0061).
   */
  private async seenInTrash(signedIn: SignedInContext): Promise<SQL> {
    return inTrash(await this.sight.of(signedIn)) ?? isNotNull(documents.deletedAt);
  }

  /**
   * The daily clean-up: deletes for good every document trashed before `cutoff`, in every
   * organization, recording in each one's log `trash.cleaned_up` by System with one
   * `document.deleted_for_good` per document started by it. A run that deletes nothing records
   * nothing.
   */
  async cleanUp(cutoff: Date): Promise<void> {
    await this.deleteForGoodWhere(
      async (tx, deleted) => {
        const byOrganization = new Map<string, DeletedForGood[]>();
        for (const document of deleted) {
          const inIt = byOrganization.get(document.organizationId) ?? [];
          byOrganization.set(document.organizationId, [...inIt, document]);
        }
        for (const [organizationId, inIt] of byOrganization) {
          await this.audit.record(tx, bySystem(organizationId), {
            activity: 'trash.cleaned_up',
            subject: await organizationSubject(tx, organizationId),
            started: inIt.map(deletedForGood),
          });
        }
      },
      lt(documents.deletedAt, cutoff),
    );
  }

  /**
   * The one way documents are deleted for good (see the ADR on deleting moving a document to the
   * trash): every document in the trash that all `filters` pick. At least one filter is required,
   * and only the filters limit the organization. One transaction removes the documents and all
   * their version rows first, and `record` writes their audit entries in it (or throws, which
   * keeps everything), and each version's stored file and thumbnail (when it has one) are put on
   * the files waiting to be deleted (ADR 0129), which the background clean-up then deletes.
   */
  private async deleteForGoodWhere(
    record: (tx: Transaction, deleted: DeletedForGood[]) => Promise<void>,
    ...filters: [SQL, ...SQL[]]
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const picked = await tx
        .select({
          id: documents.id,
          title: documents.title,
          organizationId: documents.organizationId,
        })
        .from(documents)
        .where(and(isNotNull(documents.deletedAt), ...filters))
        .orderBy(documents.id)
        .for('update');
      await record(tx, picked);
      const ids = picked.map((row) => row.id);
      if (ids.length === 0) return;
      const versions = await tx
        .delete(documentVersions)
        .where(inArray(documentVersions.documentId, ids))
        .returning({
          key: documentVersions.storageKey,
          thumbnailKey: documentVersions.thumbnailKey,
        });
      await tx.delete(documents).where(inArray(documents.id, ids));
      await this.filesToDelete.list(
        tx,
        versions.flatMap((version) =>
          version.thumbnailKey ? [version.key, version.thumbnailKey] : [version.key],
        ),
      );
    });
    this.filesToDelete.deleteSoon();
  }
}
