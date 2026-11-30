import { HttpStatus, Injectable } from '@nestjs/common';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import {
  documentPeople,
  documents,
  type FolderLevel,
  folders,
  memberships,
  users,
} from '../database/schema/index.js';
import { byName, deactivated, membersOf, nameable } from '../folders/access-people.js';
import { lockFolders } from '../folders/folder-lock.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { maxLevelOf, reaches } from '../sight/levels.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import {
  levelChanged,
  limitedEntry,
  type ListedPerson,
  personAdded,
  personRemoved,
} from './access-entries.js';
import type {
  DocumentAccess,
  DocumentLimitedInput,
  DocumentPersonInput,
} from './document-access.schemas.js';
import { documentAccessOf, documentInUse } from './document-in-use.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';

const documentNotLimited = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'document_not_limited',
    'This document follows its folder, so it names nobody. Limit it first.',
  );

const notInFolder = (name: string) =>
  new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'not_in_folder',
    `${name} can't see this document's folder, so they can't be added.`,
  );

const levelAboveRole = (name: string) =>
  new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'level_above_folder',
    `A document can't give ${name} more than their role allows.`,
  );

/** A document whose access is read or changed: where it sits and whether it is limited. */
interface ManagedDocument {
  id: string;
  title: string;
  folderId: string | null;
  folderName: string | null;
  limited: boolean;
}

/** Someone a change names, with their name and whether their membership is deactivated. */
type NamedPerson = Awaited<ReturnType<typeof nameable>>;

/**
 * Who has access to a single document (see the ADR on a document's access only narrowing its
 * folder's): reading it and changing it one step at a time, both only for people with Manage
 * access on the document (on its folder while it follows it; the lowest of role, folder level and
 * document level once limited). Every change checks sight and writes in one transaction under the
 * organization's folder lock, so it takes effect on everyone's next request, and records its
 * audit entry in that transaction; a change that changes nothing records nothing.
 */
@Injectable()
export class DocumentAccessService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly sight: SightService,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Who has access to document `id`. A malformed, unknown, other organization's, trashed or hidden
   * id answers `404 document_not_found`; a level below Manage access on it `403 level_too_low`.
   */
  async read(signedIn: SignedInContext, id: string): Promise<DocumentAccess> {
    const { db } = this.database;
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn);
    const document = await managedDocument(db, sight, organizationId, id, { lock: false });
    return this.accessOf(db, organizationId, document);
  }

  /**
   * Limits document `id` to `people` (`limited: true`), each checked as when named one at a time,
   * a deactivated member included (so undoing a follow-again brings the same list back); or has
   * it follow its folder again (`limited: false`), deleting its list, so limiting it later starts
   * fresh. A document already as asked is left as it is. Records `document.access_limited` with
   * the starting people and levels, starting a `document.person_added` for each, or
   * `document.access_followed` with who was on the list.
   */
  setLimited(
    signedIn: SignedInContext,
    id: string,
    { limited, people = [] }: DocumentLimitedInput,
  ): Promise<DocumentAccess> {
    return this.change(signedIn, id, async (tx, document) => {
      if (document.limited === limited) return undefined;
      if (!limited) {
        const listed = await listedOn(tx, document.id);
        await tx.delete(documentPeople).where(eq(documentPeople.documentId, document.id));
        await tx.update(documents).set({ limited }).where(eq(documents.id, document.id));
        return limitedEntry(document, false, listed);
      }
      const starting = await Promise.all(
        people.map(async ({ userId, level }) => ({
          person: await nameable(tx, signedIn.membership.organizationId, userId),
          userId,
          level,
        })),
      );
      await this.requireFit(tx, signedIn, document, starting);
      await tx.update(documents).set({ limited }).where(eq(documents.id, document.id));
      if (starting.length > 0) {
        const createdAt = this.clock.now();
        await tx.insert(documentPeople).values(
          starting.map(({ person, level }) => ({
            documentId: document.id,
            membershipId: person.membershipId,
            level,
            createdAt,
          })),
        );
      }
      return limitedEntry(
        document,
        true,
        await listedOn(tx, document.id),
        starting.map(({ person, userId, level }) => ({
          person: { id: userId, name: person.name },
          level,
        })),
      );
    });
  }

  /**
   * Names user `userId` on limited document `id` at `level`, or changes their level there. Refuses
   * a document that follows its folder with `409 document_not_limited`; a user who isn't in the
   * organization with `404 user_not_found`; the Owner or an Admin with `409 always_every_level`;
   * a deactivated member not already on it with `409 user_deactivated`; someone who can't see the
   * document's folder with `422 not_in_folder`; and a level above what their role allows with
   * `422 level_above_folder`. A level above their folder level is kept as sent and capped by the
   * folder on every request, so an Undo can put back the level they had. Records
   * `document.person_added` with the level when they weren't on it, `document.level_changed`
   * with the old and new level when they were.
   */
  setPerson(
    signedIn: SignedInContext,
    id: string,
    userId: string,
    { level }: DocumentPersonInput,
  ): Promise<DocumentAccess> {
    return this.change(signedIn, id, async (tx, document) => {
      if (!document.limited) throw documentNotLimited();
      const person = await nameable(tx, signedIn.membership.organizationId, userId);
      const [named] = await tx
        .select({ level: documentPeople.level })
        .from(documentPeople)
        .where(personRow(document.id, person.membershipId));
      if (!named && person.deactivated) throw deactivated({ id: userId, name: person.name });
      await this.requireFit(tx, signedIn, document, [{ person, level }]);
      if (named?.level === level) return undefined;
      await tx
        .insert(documentPeople)
        .values({
          documentId: document.id,
          membershipId: person.membershipId,
          level,
          createdAt: this.clock.now(),
        })
        .onConflictDoUpdate({
          target: [documentPeople.documentId, documentPeople.membershipId],
          set: { level },
        });
      return named
        ? levelChanged(
            document,
            { id: userId, name: person.name },
            { from: named.level, to: level },
          )
        : personAdded(document, { id: userId, name: person.name }, level);
    });
  }

  /**
   * Takes user `userId` off limited document `id`'s people with access; nothing changes when they
   * aren't on it. A document that follows its folder answers `409 document_not_limited`, a user
   * who isn't in the organization `404 user_not_found`, the Owner or an Admin
   * `409 always_every_level`. Records `document.person_removed` with their old level when they
   * were on it.
   */
  removePerson(signedIn: SignedInContext, id: string, userId: string): Promise<DocumentAccess> {
    return this.change(signedIn, id, async (tx, document) => {
      if (!document.limited) throw documentNotLimited();
      const person = await nameable(tx, signedIn.membership.organizationId, userId);
      const [removed] = await tx
        .delete(documentPeople)
        .where(personRow(document.id, person.membershipId))
        .returning({ level: documentPeople.level });
      return removed
        ? personRemoved(document, { id: userId, name: person.name }, removed.level)
        : undefined;
    });
  }

  /**
   * Runs `write` on document `id`, found through the person's sight with Manage access on it, in
   * one transaction holding the organization's folder lock, records the entry `write` answers (if
   * it changed anything), and answers the document's access after it.
   */
  private change(
    signedIn: SignedInContext,
    id: string,
    write: (tx: Transaction, document: ManagedDocument) => Promise<NewAuditEntry | undefined>,
  ): Promise<DocumentAccess> {
    const { organizationId } = signedIn.membership;
    return this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const document = await managedDocument(tx, sight, organizationId, id, { lock: true });
      const entry = await write(tx, document);
      if (entry) await this.audit.record(tx, signedIn, entry);
      return this.accessOf(tx, organizationId, { ...document, limited: await limitedNow(tx, id) });
    });
  }

  /**
   * Refuses the first person of `naming` who can't see `document`'s folder with
   * `422 not_in_folder`, then the first given a level above what their role allows with
   * `422 level_above_folder`.
   */
  private async requireFit(
    tx: Transaction,
    signedIn: SignedInContext,
    document: ManagedDocument,
    naming: readonly { person: NamedPerson; level: FolderLevel }[],
  ): Promise<void> {
    const { organizationId } = signedIn.membership;
    const sights = await this.sight.ofEach(
      organizationId,
      naming.map(({ person }) => person),
      tx,
    );
    const sightOf = ({ membershipId }: NamedPerson) => sights.get(membershipId);
    const outside = naming.find(({ person }) => !seesFolder(sightOf(person), document.folderId));
    if (outside) throw notInFolder(outside.person.name);
    // Only the role bounds the level saved, not the folder level: Sight caps it by the folder on
    // every request anyway, so a saved level above the folder gives nobody more than the folder
    // does, and an Undo can send back the person's earlier saved level as it was.
    const above = naming.find(({ person, level }) => !reaches(maxLevelOf(person.role), level));
    if (above) throw levelAboveRole(above.person.name);
  }

  /**
   * `document`'s access: its people with access at their level now and as saved, and the Members
   * and Viewers who can see its folder with the most each may get on it.
   */
  private async accessOf(
    db: Queryable,
    organizationId: string,
    document: ManagedDocument,
  ): Promise<DocumentAccess> {
    const members = await membersOf(db, organizationId);
    const sights = await this.sight.ofEach(organizationId, members, db);
    const rows = await db
      .select({ membershipId: documentPeople.membershipId, level: documentPeople.level })
      .from(documentPeople)
      .where(eq(documentPeople.documentId, document.id));
    const saved = new Map(rows.map(({ membershipId, level }) => [membershipId, level]));
    const { folderId } = document;
    return {
      limited: document.limited,
      people: members.flatMap((member) => {
        const ownLevel = saved.get(member.membershipId);
        if (ownLevel === undefined) return [];
        const level = sights
          .get(member.membershipId)
          ?.levelOn({ folderId, limited: true, ownLevel });
        return level === undefined ? [] : [{ user: member.user, level, savedLevel: ownLevel }];
      }),
      folder: {
        id: folderId,
        name: document.folderName,
        people: members.flatMap((member) => {
          const sight = sights.get(member.membershipId);
          if (!sight || !seesFolder(sight, folderId)) return [];
          const maxLevel = sight.levelIn(folderId);
          const roleMost = maxLevelOf(member.role);
          const limitedBy =
            roleMost !== 'manage' && reaches(maxLevel, roleMost) ? 'role' : 'folder';
          return [{ user: member.user, maxLevel, limitedBy } as const];
        }),
        ownerAndAdmins: await ownerAndAdminsOf(db, organizationId),
      },
    };
  }
}

/** Whether `sight` sees what sits in folder `folderId` (everyone sees the top). */
const seesFolder = (sight: Sight | undefined, folderId: string | null): boolean =>
  sight !== undefined && (folderId === null || sight.canSeeFolder(folderId));

/** The row naming membership `membershipId` on document `documentId`. */
const personRow = (documentId: string, membershipId: string) =>
  and(eq(documentPeople.documentId, documentId), eq(documentPeople.membershipId, membershipId));

/**
 * One of the organization's documents in use that `sight` sees with Manage access on it, locked
 * against other changes until the transaction ends when `lock` is set. A malformed, unknown, other
 * organization's, trashed or hidden id answers `404 document_not_found`; then a level below Manage
 * access `403 level_too_low`.
 */
async function managedDocument(
  db: Queryable,
  sight: Sight,
  organizationId: string,
  id: string,
  { lock }: { lock: boolean },
): Promise<ManagedDocument> {
  if (!isDocumentId(id)) throw documentNotFound();
  const query = db
    .select({
      id: documents.id,
      title: documents.title,
      folderName: folders.name,
      ...documentAccessOf(sight),
    })
    .from(documents)
    .leftJoin(folders, eq(folders.id, documents.folderId))
    .where(documentInUse(sight, organizationId, id));
  const [found] = await (lock ? query.for('no key update', { of: documents }) : query);
  if (!found) throw documentNotFound();
  sight.requireOn(found, 'manage');
  return found;
}

/** The people document `documentId` names, A to Z, each with their saved level. */
function listedOn(db: Queryable, documentId: string): Promise<ListedPerson[]> {
  return db
    .select({ person: users.name, level: documentPeople.level })
    .from(documentPeople)
    .innerJoin(memberships, eq(memberships.id, documentPeople.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(documentPeople.documentId, documentId))
    .orderBy(...byName);
}

/** Whether document `id` is limited now, as `db` sees it. */
async function limitedNow(db: Queryable, id: string): Promise<boolean> {
  const [row] = await db
    .select({ limited: documents.limited })
    .from(documents)
    .where(eq(documents.id, id));
  return row?.limited ?? false;
}

/** How many active Owners and Admins organization `organizationId` has. */
async function ownerAndAdminsOf(db: Queryable, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        inArray(memberships.role, ['owner', 'admin']),
        isNull(memberships.deactivatedAt),
      ),
    );
  return row?.count ?? 0;
}
