import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import { folderPeople, folders, memberships, users } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { defaultLevelOf } from '../sight/default-level.js';
import { maxLevelOf } from '../sight/levels.js';
import { SightService } from '../sight/sight.service.js';
import { levelChanged, limitedEntry, personAdded, personRemoved } from './access-entries.js';
import {
  byName,
  deactivated,
  listedUser,
  membersOf,
  nameable,
  nameableRoles,
} from './access-people.js';
import { AccessTree, trimInside } from './access-tree.js';
import { lockFolders } from './folder-lock.js';
import { limitedDocumentsIn } from './limited-documents.js';
import type { FolderAccess, PersonLevelInput } from './folder-access.schemas.js';
import { type SeenFolder, seenFolder } from './seen-folder.js';

const cannotSeeParent = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'cannot_see_parent',
    "This person can't see the folder this one sits in, so they can't be added here.",
  );

/**
 * Who has access to a folder (see the ADR on folder access being decided in one place): reading it
 * and changing it one step at a time, both only for people with Manage access on the folder. Every
 * change checks sight and writes, with its audit entries, in one transaction under the
 * organization's folder lock; a change that changes nothing records nothing.
 */
@Injectable()
export class FolderAccessService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly sight: SightService,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Who has access to folder `id`. A malformed, unknown, other organization's or hidden id answers
   * `404 folder_not_found`; a level below Manage access there `403 level_too_low`.
   */
  async read(signedIn: SignedInContext, id: string): Promise<FolderAccess> {
    const { db } = this.database;
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn);
    const folder = await seenFolder(db, organizationId, sight, id, 'manage');
    return accessOf(db, organizationId, await AccessTree.read(db, organizationId), folder, sight);
  }

  /**
   * Limits folder `id` or opens it again, keeping its people with access either way, so limiting
   * it again brings the same list back. Records `folder.limited` or `folder.opened`.
   */
  setLimited(signedIn: SignedInContext, id: string, limited: boolean): Promise<FolderAccess> {
    return this.change(signedIn, id, async (tx, folder) => {
      if (folder.limited === limited) return undefined;
      await tx.update(folders).set({ limited }).where(eq(folders.id, folder.id));
      return limitedEntry(folder, limited);
    });
  }

  /**
   * Names user `userId` on folder `id` at `level`, or changes their level there; on an open folder
   * it gives them a level of their own without limiting it. The level is saved as sent, even above
   * their role, which caps it on every request. Refuses a user who isn't in the organization
   * (invited only, say) with `404 user_not_found`, the Owner or an Admin with
   * `409 always_every_level`, someone who can't see the folder it sits in with
   * `409 cannot_see_parent`, and a deactivated member not already on it with `409 user_deactivated`
   * (one already on it stays, so reactivating them restores their access). Records
   * `folder.person_added` with the level when they weren't on it, `folder.level_changed` with the
   * old and new level when they were.
   */
  setPerson(
    signedIn: SignedInContext,
    id: string,
    userId: string,
    { level }: PersonLevelInput,
  ): Promise<FolderAccess> {
    return this.change(signedIn, id, async (tx, folder, tree) => {
      const person = await nameable(tx, signedIn.membership.organizationId, userId);
      if (!tree.seesParentOf(folder.id, person)) throw cannotSeeParent();
      const [named] = await tx
        .select({ level: folderPeople.level })
        .from(folderPeople)
        .where(
          and(
            eq(folderPeople.folderId, folder.id),
            eq(folderPeople.membershipId, person.membershipId),
          ),
        );
      if (!named && person.deactivated) throw deactivated({ id: userId, name: person.name });
      if (named?.level === level) return undefined;
      await tx
        .insert(folderPeople)
        .values({
          folderId: folder.id,
          membershipId: person.membershipId,
          level,
          createdAt: this.clock.now(),
        })
        .onConflictDoUpdate({
          target: [folderPeople.folderId, folderPeople.membershipId],
          set: { level },
        });
      return named
        ? levelChanged(folder, { id: userId, name: person.name }, { from: named.level, to: level })
        : personAdded(folder, { id: userId, name: person.name }, level);
    });
  }

  /**
   * Takes user `userId` off folder `id`'s people with access (and so off every folder inside it);
   * nothing changes when they aren't on it. A user who isn't in the organization answers
   * `404 user_not_found`, the Owner or an Admin `409 always_every_level`. Records
   * `folder.person_removed` when they were on it.
   */
  removePerson(signedIn: SignedInContext, id: string, userId: string): Promise<FolderAccess> {
    return this.change(signedIn, id, async (tx, folder) => {
      const person = await nameable(tx, signedIn.membership.organizationId, userId);
      const [removed] = await tx
        .delete(folderPeople)
        .where(
          and(
            eq(folderPeople.folderId, folder.id),
            eq(folderPeople.membershipId, person.membershipId),
          ),
        )
        .returning({ level: folderPeople.level });
      return removed
        ? personRemoved(folder, { id: userId, name: person.name }, removed.level)
        : undefined;
    });
  }

  /**
   * Runs `write` on folder `id`, found through the person's sight, with the access tree as it was
   * before, in one transaction holding the organization's folder lock. Then trims the people with
   * access inside the folder to those who can see the folder each sits in, so each limited layer
   * only narrows, records the entry `write` answers (if it changed anything), starting a removal
   * for each person trimmed, and answers the folder's access after it.
   */
  private async change(
    signedIn: SignedInContext,
    id: string,
    write: (
      tx: Transaction,
      folder: SeenFolder,
      tree: AccessTree,
    ) => Promise<NewAuditEntry | undefined>,
  ): Promise<FolderAccess> {
    const { organizationId } = signedIn.membership;
    return this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const folder = await seenFolder(tx, organizationId, sight, id, 'manage');
      const entry = await write(tx, folder, await AccessTree.read(tx, organizationId));
      const { tree, removed } = await trimInside(tx, organizationId, folder.id);
      // A trim with no change to start it (someone left stray by an Admin turned Member) still
      // takes people off, so it is recorded on its own.
      const entries = entry ? [{ ...entry, started: removed }] : removed;
      if (entries.length > 0) await this.audit.record(tx, signedIn, entries);
      return accessOf(tx, organizationId, tree, folder, sight);
    });
  }
}

/**
 * Folder `folder`'s access as `tree` holds it, with the limited folders inside it that `sight` can
 * see, then the limited documents in use in it or inside that `sight` sees, each with its people
 * with access, the Members and Viewers of organization `organizationId`
 * who can see the folder it sits in, its Default level, and the level each person not named here
 * (and able to see it) gets from the closest folder above naming them.
 */
async function accessOf(
  db: Queryable,
  organizationId: string,
  tree: AccessTree,
  folder: { id: string },
  sight: Sight,
): Promise<FolderAccess> {
  const inner = tree.innerLimited(folder.id, sight);
  const above = tree.above(folder.id);
  const people = await peopleOf(db, [folder.id, ...inner.map(({ id }) => id), ...above]);
  const members = await membersOf(db, organizationId);
  const named = (folderId: string) =>
    people
      .filter((person) => person.folderId === folderId)
      .map(({ user, level }) => ({ user, level }));
  /** The level the closest folder above gives user `userId`, and that folder, if any names them. */
  const closestAbove = (userId: string) => {
    for (const folderId of above) {
      const row = people.find(
        (person) => person.folderId === folderId && person.user.id === userId,
      );
      if (row) return { level: row.level, folder: { id: folderId, name: tree.name(folderId) } };
    }
    return undefined;
  };
  const here = named(folder.id);
  const namedHere = new Set(here.map(({ user }) => user.id));
  return {
    limited: tree.limited(folder.id),
    people: here.map((person) => {
      const level = closestAbove(person.user.id);
      return level ? { ...person, above: level } : person;
    }),
    inner: [
      ...inner.map(({ id, name }) => ({ folder: { id, name }, people: named(id) })),
      ...(await limitedDocumentsIn(db, tree.idsInside(folder.id), sight)),
    ],
    canBeNamed: members
      .filter((member) => tree.seesParentOf(folder.id, member))
      .map(({ user, role }) => ({ user, maxLevel: maxLevelOf(role) })),
    defaultLevel: await defaultLevelOf(db, organizationId),
    fromAbove: members.flatMap((member) => {
      if (namedHere.has(member.user.id) || !tree.sees(folder.id, member)) return [];
      const level = closestAbove(member.user.id);
      return level ? [{ user: member.user, ...level }] : [];
    }),
  };
}

/**
 * The people with access of the folders `folderIds`, by name ignoring case, ties by id, leaving out
 * the Owner and Admins (named before they were made one), who hold every level anyway.
 */
function peopleOf(db: Queryable, folderIds: readonly string[]) {
  return db
    .select({ folderId: folderPeople.folderId, user: listedUser, level: folderPeople.level })
    .from(folderPeople)
    .innerJoin(memberships, eq(memberships.id, folderPeople.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        inArray(folderPeople.folderId, [...folderIds]),
        inArray(memberships.role, [...nameableRoles]),
      ),
    )
    .orderBy(...byName);
}
