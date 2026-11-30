import { HttpStatus, Injectable } from '@nestjs/common';
import { folderDepthMax } from '@paperstack/limits';
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  not,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import { documents, type FolderLevel, folders } from '../database/schema/index.js';
import { inTrash, inUse } from '../documents/document-in-use.js';
import { refuseTrimming } from '../documents/move-trim.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import { TrashService } from '../trash/trash.service.js';
import { AccessTree, trimInside } from './access-tree.js';
import { lockFolders } from './folder-lock.js';
import { folderNotFound, isFolderId } from './folder-not-found.js';
import type {
  CreateFolderInput,
  Folder,
  FolderList,
  UpdateFolderInput,
} from './folders.schemas.js';
import { refuseWidening } from './move-access.js';
import { seenFolder } from './seen-folder.js';

const folderNameTaken = (existing: Folder) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'folder_name_taken',
    `A folder named '${existing.name}' already exists here.`,
    { members: { folder: existing } },
  );

const folderTooDeep = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'folder_too_deep',
    `Folders can be at most ${String(folderDepthMax)} levels deep.`,
  );

const folderHoldsHidden = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'folder_holds_hidden',
    "You can't delete this folder because it holds things you don't have access to.",
  );

const folderInsideItself = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'folder_inside_itself',
    "A folder can't go inside itself or one of its own folders.",
  );

/** A folder as read from the database. */
interface FolderRow {
  id: string;
  parentId: string | null;
  name: string;
  limited: boolean;
  documentCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** A folder as answered, with `level`, the person's level in it. */
const toFolder = (row: FolderRow, level: FolderLevel): Folder => ({
  id: row.id,
  parentId: row.parentId,
  name: row.name,
  limited: row.limited,
  documentCount: row.documentCount,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  level,
});

/**
 * The organization's folders (see the ADR on folders forming a tree through a parent link), as far
 * as the person can see them: a hidden folder answers exactly like a missing one and never blocks
 * a name (see the ADR on hidden folders never blocking a name). Every change to the tree holds the
 * organization's folder lock, so checks see a settled tree and settled access.
 */
@Injectable()
export class FoldersService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly trash: TrashService,
    private readonly sight: SightService,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Every folder of the organization the person can see, flat, sorted by name ignoring case, and
   * how many documents in use sit at the top, every count only of documents the person can see.
   */
  async list(signedIn: SignedInContext): Promise<FolderList> {
    const { organizationId } = signedIn.membership;
    const { db } = this.database;
    const sight = await this.sight.of(signedIn);
    const [rows, [top]] = await Promise.all([
      this.selectFolders(db, organizationId, sight),
      db
        .select({ count: count() })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, organizationId),
            isNull(documents.folderId),
            inUse(sight),
          ),
        ),
    ]);
    return {
      items: sight.visibleFolders(rows).map((row) => toFolder(row, sight.levelIn(row.id))),
      nextCursor: null,
      topDocumentCount: top?.count ?? 0,
    };
  }

  /**
   * The organization's folder `id`, as a document carries it, for putting a document in or listing
   * what is in it, when the person's level there includes `needed`. A malformed id, an unknown one,
   * another organization's and one hidden from the person answer `404 folder_not_found`; then a
   * level too low `403 level_too_low`. Inside a transaction the folder stays locked against
   * deleting until it ends; a folder being deleted is waited for, then not found.
   */
  async folderOf(
    signedIn: SignedInContext,
    id: string,
    needed: FolderLevel,
    db: Queryable = this.database.db,
  ): Promise<Pick<Folder, 'id' | 'name'>> {
    const sight = await this.sight.of(signedIn, db);
    const found = await seenFolder(db, signedIn.membership.organizationId, sight, id, needed, {
      keyShare: true,
    });
    return { id: found.id, name: found.name };
  }

  /**
   * Where an upload to the organization's folder `folderId` lands, for Upload: the folder as
   * {@link folderOf} finds it, or `null` at the top when it is left out, refusing with
   * `403 level_too_low` unless the Default level there gives Upload.
   */
  async uploadPlaceOf(
    signedIn: SignedInContext,
    folderId: string | undefined,
    db: Queryable = this.database.db,
  ): Promise<Pick<Folder, 'id' | 'name'> | null> {
    if (folderId !== undefined) return this.folderOf(signedIn, folderId, 'upload', db);
    (await this.sight.of(signedIn, db)).require(null, 'upload');
    return null;
  }

  /**
   * Makes a folder at the top or inside one of the organization's folders; it names nobody and
   * follows the folder it sits in. Refuses a parent the organization doesn't have or the person
   * can't see (`404 folder_not_found`), then a person below Edit in the parent (the Default level
   * at the top: `403 level_too_low`), then a name a folder the person can see already has in that
   * place (ignoring case) and a folder deeper than the limit. Records `folder.created` with the
   * name of the folder it sits in (`null` at the top), sending `folder.created` with its id.
   */
  async create(signedIn: SignedInContext, input: CreateFolderInput): Promise<Folder> {
    const { organizationId } = signedIn.membership;
    return this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      const depth =
        input.parentId === null
          ? 0
          : (await visiblePathUp(tx, organizationId, sight, input.parentId)).length;
      sight.require(input.parentId, 'edit');
      if (depth >= folderDepthMax) throw folderTooDeep();
      const parentName = await nameOf(tx, input.parentId);
      await this.refuseTakenName(tx, organizationId, sight, input.parentId, input.name);
      const now = this.clock.now();
      const [created] = await tx
        .insert(folders)
        .values({
          organizationId,
          parentId: input.parentId,
          name: input.name,
          createdBy: signedIn.user.id,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) throw new Error('Inserting a folder returned no row.');
      await this.audit.record(tx, signedIn, {
        activity: 'folder.created',
        subject: { kind: 'folder', id: created.id, name: created.name },
        details: { folder: parentName },
        event: { parentId: input.parentId },
      });
      // A new folder names nobody: it follows the folder it sits in.
      return toFolder({ ...created, documentCount: 0 }, sight.levelIn(input.parentId));
    });
  }

  /**
   * Renames and/or moves one of the organization's folders and answers it. A move takes everything
   * inside along. Refuses a name another folder the person can see in the (new) place already has,
   * ignoring case (changing only the case of its own name is fine), a new parent that is the folder
   * itself or inside it, and a move that would put any of the branch deeper than the limit. A
   * malformed, unknown, other organization's or hidden id (of the folder or its new parent) answers
   * `404 folder_not_found`; then a level too low `403 level_too_low`: renaming needs Edit in the
   * folder it sits in, moving needs Delete on the folder itself and Edit in the new parent (the
   * Default level at the top, either end). Folders inside a moved one aren't checked: they keep
   * their own entries, as the moved folder keeps its own and drops what it got from its old place.
   * A moved folder takes the access of its new place, or, when limited,
   * keeps its own list trimmed to the people who see the new place; a move that would let more
   * people see it is refused with `403 more_people_would_see` unless the person sees everything
   * (the Owner and Admins), whose moves take any hidden content along. Limited documents inside keep
   * their lists, trimmed to the people who see their new place; a move that would take someone off
   * one answers `409 people_would_lose_access` unless `trimAccess` is sent (see
   * {@link refuseTrimming}); a rename changes nothing about documents. Records `folder.moved` (the
   * old and new parent folders' names, `null` for the top), starting a `folder.person_removed`
   * for each person the move takes off a folder's list inside and a `document.person_removed` for
   * each person it takes off a limited document's list inside (each sending its own access event),
   * and `folder.renamed` (the old and new name) for what really changed, sending `folder.moved`
   * (the parent ids) and `folder.updated` (the name); a save that changes nothing records and sends
   * nothing, and nothing inside sends a move of its own.
   */
  async update(signedIn: SignedInContext, id: string, change: UpdateFolderInput): Promise<Folder> {
    if (!isFolderId(id)) throw folderNotFound();
    const { organizationId } = signedIn.membership;
    return this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      if (!sight.canSeeFolder(id)) throw folderNotFound();
      const ours = eq(folders.id, id);
      const [folder] = await this.selectFolders(tx, organizationId, sight, ours);
      if (!folder) throw folderNotFound();
      const { name = folder.name, parentId = folder.parentId, trimAccess = false } = change;
      if (name === folder.name && parentId === folder.parentId) {
        return toFolder(folder, sight.levelIn(id));
      }
      const moves = parentId !== folder.parentId;
      const path =
        moves && parentId !== null
          ? await visiblePathUp(tx, organizationId, sight, parentId)
          : undefined;
      if (name !== folder.name) sight.require(folder.parentId, 'edit');
      if (moves) {
        sight.require(id, 'delete');
        sight.require(parentId, 'edit');
      }
      if (path) await refuseUnfitParent(tx, id, path);
      if (moves) await refuseWidening(tx, organizationId, sight, { folder: id }, parentId);
      await this.refuseTakenName(tx, organizationId, sight, parentId, name, id);
      // The lists inside are trimmed by the move itself (trimInside, below).
      if (moves)
        await refuseTrimming(tx, organizationId, sight, { folder: id, to: parentId }, trimAccess);
      const updatedAt = this.clock.now();
      await tx.update(folders).set({ name, parentId, updatedAt }).where(ours);
      const subject = { kind: 'folder', id, name } as const;
      const entries: NewAuditEntry[] = [];
      if (moves) {
        const { removed } = await trimInside(tx, organizationId, id);
        const from = await nameOf(tx, folder.parentId);
        const to = await nameOf(tx, parentId);
        entries.push({
          activity: 'folder.moved',
          subject,
          details: { folder: { from, to } },
          started: removed,
          event: { changes: { parentId: { from: folder.parentId, to: parentId } } },
        });
      }
      if (name !== folder.name) {
        entries.push({
          activity: 'folder.renamed',
          subject,
          details: { name: { from: folder.name, to: name } },
          event: { changes: { name: { from: folder.name, to: name } } },
        });
      }
      await this.audit.record(tx, signedIn, entries);
      // A moved folder drops what it got from its old place: read the level where it is now.
      const level = (moves ? await this.sight.of(signedIn, tx) : sight).levelIn(id);
      return toFolder({ ...folder, name, parentId, updatedAt }, level);
    });
  }

  /**
   * Deletes one of the organization's folders with every folder inside it, and moves every document
   * in use inside it, at any depth, to the trash, all in one transaction. The subtree's folder rows
   * are locked first, so an upload or move into one of them either commits before (and is trashed
   * here) or waits and then finds its folder gone. A malformed, unknown, other organization's or
   * hidden id answers `404 folder_not_found`; one holding a folder or a limited document (in the
   * trash or not) the person can't see `409 folder_holds_hidden` (see the ADR on hidden folders
   * never blocking a name and the trash keeping their documents hidden); a person below Delete on
   * the folder or on any folder inside it `403 level_too_low`, deleting and trashing nothing. Every document left in the trash
   * from a folder some people couldn't see (trashed here or before) is left to the Owner and
   * Admins, since it loses its folder and would restore at the top, open to everyone. Records
   * `folder.deleted` (with the name of the folder it sat in, `null` at the top; its event names that
   * folder's id) starting one `folder.deleted` per folder inside it at any depth (each naming its
   * own parent) and one `document.trashed` per document it trashed, each sending its own event
   * (see the ADR on knock-on changes sending one event per thing). Access lists of the deleted
   * folders go with them and a document already in the trash just loses its folder: neither sends
   * anything.
   */
  async delete(signedIn: SignedInContext, id: string): Promise<void> {
    if (!isFolderId(id)) throw folderNotFound();
    const { organizationId } = signedIn.membership;
    await this.database.db.transaction(async (tx) => {
      await lockFolders(tx, organizationId);
      const sight = await this.sight.of(signedIn, tx);
      if (!sight.canSeeFolder(id)) throw folderNotFound();
      const subtree = await lockSubtree(tx, organizationId, id);
      if (subtree.length === 0) throw folderNotFound();
      if (await holdsHidden(tx, organizationId, sight, subtree)) throw folderHoldsHidden();
      for (const inner of subtree) sight.require(inner, 'delete');
      const tree = await tx
        .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
        .from(folders)
        .where(inArray(folders.id, subtree));
      const folder = tree.find((row) => row.id === id);
      if (!folder) throw folderNotFound();
      const nameIn = new Map(tree.map((row) => [row.id, row.name]));
      const inside = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, organizationId),
            inArray(documents.folderId, subtree),
            isNull(documents.deletedAt),
          ),
        );
      const trashed = await this.trash.moveToTrash(
        signedIn,
        inside.map((document) => document.id),
        tx,
      );
      await leaveToOwnerAndAdmins(tx, organizationId, id, subtree);
      // The parent link cascades, so this removes the subfolders too.
      await tx.delete(folders).where(eq(folders.id, id));
      await this.audit.record(tx, signedIn, {
        activity: 'folder.deleted',
        subject: { kind: 'folder', id, name: folder.name },
        details: { folder: await nameOf(tx, folder.parentId) },
        event: { parentId: folder.parentId },
        started: [
          ...foldersInside(tree, id).map((inner): NewAuditEntry => ({
            activity: 'folder.deleted',
            subject: { kind: 'folder', id: inner.id, name: inner.name },
            details: { folder: nameIn.get(inner.parentId ?? '') ?? null },
            event: { parentId: inner.parentId },
          })),
          ...trashed.map((document): NewAuditEntry => ({
            activity: 'document.trashed',
            subject: { kind: 'document', id: document.id, name: document.title },
            event: {},
          })),
        ],
      });
    });
  }

  /**
   * Refuses with `409 folder_name_taken` when a folder `sight` can see in `parentId` (the top when
   * `null`), other than `exceptId`, already has `name` ignoring case. A hidden folder never blocks
   * a name, so the Owner and Admins may see two folders of one name side by side.
   */
  private async refuseTakenName(
    tx: Transaction,
    organizationId: string,
    sight: Sight,
    parentId: string | null,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const sameName = await this.selectFolders(
      tx,
      organizationId,
      sight,
      and(
        sql`${folders.parentId} is not distinct from ${parentId}`,
        eq(sql`lower(${folders.name})`, sql`lower(${name})`),
        exceptId === undefined ? undefined : ne(folders.id, exceptId),
      ),
    );
    const [existing] = sight.visibleFolders(sameName);
    if (existing) throw folderNameTaken(toFolder(existing, sight.levelIn(existing.id)));
  }

  /**
   * The organization's folders (those matching `where`, if given), each with how many documents in
   * use that `sight` sees sit directly inside it.
   */
  private selectFolders(db: Queryable, organizationId: string, sight: Sight, where?: SQL) {
    const counts = db
      .select({ folderId: documents.folderId, documentCount: count().as('document_count') })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          isNotNull(documents.folderId),
          inUse(sight),
        ),
      )
      .groupBy(documents.folderId)
      .as('counts');
    return db
      .select({
        id: folders.id,
        parentId: folders.parentId,
        name: folders.name,
        limited: folders.limited,
        documentCount: sql<number>`coalesce(${counts.documentCount}, 0)`.mapWith(Number),
        createdAt: folders.createdAt,
        updatedAt: folders.updatedAt,
      })
      .from(folders)
      .leftJoin(counts, eq(counts.folderId, folders.id))
      .where(and(eq(folders.organizationId, organizationId), where))
      .orderBy(asc(sql`lower(${folders.name})`), asc(folders.name), asc(folders.id));
  }
}

/**
 * Marks every document in the trash in folder `id` or inside it (`subtree`) that some people can't
 * see as left to the Owner and Admins (see the ADR on hidden folders never blocking a name and the
 * trash keeping their documents hidden): one sitting in a folder some people can't see, and every
 * limited document, which keeps its own list. Run it after trashing the folder's documents and
 * before deleting the folder, which empties their folder.
 */
async function leaveToOwnerAndAdmins(
  tx: Transaction,
  organizationId: string,
  id: string,
  subtree: string[],
): Promise<void> {
  const shut = (await AccessTree.read(tx, organizationId)).notOpenToAllInside(id);
  await tx
    .update(documents)
    .set({ leftToOwnerAndAdmins: true })
    .where(
      and(
        eq(documents.organizationId, organizationId),
        inArray(documents.folderId, subtree),
        isNotNull(documents.deletedAt),
        or(
          eq(documents.limited, true),
          shut.length === 0 ? undefined : inArray(documents.folderId, shut),
        ),
      ),
    );
}

/**
 * The folders of `tree` inside folder `id` at any depth, each after the folder it sits in (so
 * level by level, from just inside `id` down).
 */
function foldersInside<Row extends { id: string; parentId: string | null }>(
  tree: readonly Row[],
  id: string,
): Row[] {
  const found: Row[] = [];
  let level = [id];
  while (level.length > 0) {
    const next = tree.filter((row) => row.parentId !== null && level.includes(row.parentId));
    found.push(...next);
    level = next.map((row) => row.id);
  }
  return found;
}

/**
 * Whether the folders `subtree` (of the organization) hold anything `sight` can't see: one of
 * them hidden, or a limited document in one of them, in the trash or not, that doesn't name the
 * person. Never for the Owner and Admins, who see everything.
 */
async function holdsHidden(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  subtree: readonly string[],
): Promise<boolean> {
  if (sight.seesEverything) return false;
  if (subtree.some((id) => !sight.canSeeFolder(id))) return true;
  const [unseen] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.organizationId, organizationId),
        inArray(documents.folderId, [...subtree]),
        eq(documents.limited, true),
        not(or(inUse(sight), inTrash(sight)) ?? sql`false`),
      ),
    )
    .limit(1);
  return unseen !== undefined;
}

/** The name of folder `id` (one already checked), or `null` for the top. */
async function nameOf(tx: Transaction, id: string | null): Promise<string | null> {
  if (id === null) return null;
  const [folder] = await tx.select({ name: folders.name }).from(folders).where(eq(folders.id, id));
  return folder?.name ?? null;
}

/**
 * The ids from one of the organization's folders up to the top, following parent links (so its
 * length is how many levels deep the folder sits, 1 at the top). A malformed, unknown or other
 * organization's id answers `404 folder_not_found`.
 */
async function pathUp(tx: Transaction, organizationId: string, id: string): Promise<string[]> {
  if (!isFolderId(id)) throw folderNotFound();
  const result = await tx.execute<{ id: string }>(sql`
    with recursive up (id, parent_id) as (
      select id, parent_id from ${folders}
      where id = ${id} and organization_id = ${organizationId}
      union all
      select f.id, f.parent_id from ${folders} f join up on f.id = up.parent_id
    )
    select id::text from up`);
  if (result.rows.length === 0) throw folderNotFound();
  return result.rows.map((row) => row.id);
}

/** How many levels folder `id` and everything inside it span (1 for a folder with no subfolders). */
async function branchHeight(tx: Transaction, id: string): Promise<number> {
  const result = await tx.execute<{ height: number }>(sql`
    with recursive down (id, level) as (
      select id, 1 from ${folders} where id = ${id}
      union all
      select f.id, down.level + 1 from ${folders} f join down on f.parent_id = down.id
    )
    select max(level)::int as height from down`);
  return result.rows[0]?.height ?? 1;
}

/**
 * {@link pathUp} from folder `id`, which `sight` must see: a hidden one answers
 * `404 folder_not_found` like a missing one.
 */
async function visiblePathUp(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  id: string,
): Promise<string[]> {
  if (!sight.canSeeFolder(id)) throw folderNotFound();
  return pathUp(tx, organizationId, id);
}

/**
 * Refuses moving folder `id` into the new parent whose {@link pathUp} is `path`:
 * `409 folder_inside_itself` when the parent is the folder or below it, and `409 folder_too_deep`
 * when the moved branch would reach past the depth limit.
 */
async function refuseUnfitParent(tx: Transaction, id: string, path: string[]): Promise<void> {
  if (path.includes(id)) throw folderInsideItself();
  if (path.length + (await branchHeight(tx, id)) > folderDepthMax) throw folderTooDeep();
}

/**
 * Locks, until the transaction ends, one of the organization's folders and every folder inside it,
 * and answers their ids (none for a folder the organization doesn't have).
 */
async function lockSubtree(tx: Transaction, organizationId: string, id: string): Promise<string[]> {
  const result = await tx.execute<{ id: string }>(sql`
    with recursive down (id) as (
      select id from ${folders} where id = ${id} and organization_id = ${organizationId}
      union all
      select f.id from ${folders} f join down on f.parent_id = down.id
    )
    select id from ${folders} where id in (select id from down) for update`);
  return result.rows.map((row) => row.id);
}
