import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { NewAuditEntry } from '../audit/recorder.js';
import type { Queryable, Transaction } from '../database/database.js';
import {
  folderPeople,
  folders,
  memberships,
  type MembershipRole,
  users,
} from '../database/schema/index.js';
import {
  hiddenFolders,
  seesEverything,
  type SightFolder,
  type SightPerson,
} from '../sight/hidden-folders.js';
import { personRemoved as removedFromDocument } from '../documents/access-entries.js';
import type { Sight } from '../sight/sight.js';
import { personRemoved } from './access-entries.js';
import { trimDocumentsIn } from './limited-documents.js';

/** One folder of an {@link AccessTree}: what Sight reads, plus its name. */
export interface AccessTreeFolder extends SightFolder {
  name: string;
}

/**
 * Who can see what sits in a place, leaving out the Owner and Admins, who see everything:
 * `everyone` when no folder on its path is limited (people joining later included), else the
 * memberships that can.
 */
export type Seers = 'everyone' | ReadonlySet<string>;

/** Whether more people see something seen by `after` than by `before`. */
export function widens(before: Seers, after: Seers): boolean {
  if (before === 'everyone') return false;
  return after === 'everyone' || [...after].some((membershipId) => !before.has(membershipId));
}

/** One row of a folder's people with access. */
export interface FolderPersonRow {
  folderId: string;
  membershipId: string;
}

/**
 * An organization's whole folder tree with every folder's people with access, read at once, for the
 * rules that keep nested limited folders consistent: each limited layer only narrows (see the ADR
 * on folder access being decided in one place). Read it inside a change's transaction after taking
 * the organization's folder lock.
 */
export class AccessTree {
  private readonly byId: ReadonlyMap<string, AccessTreeFolder>;
  private readonly children = new Map<string, AccessTreeFolder[]>();
  private readonly hiddenFrom = new Map<string, ReadonlySet<string>>();

  private constructor(
    private readonly folders: readonly AccessTreeFolder[],
    private readonly roles: ReadonlyMap<string, MembershipRole>,
  ) {
    this.byId = new Map(folders.map((folder) => [folder.id, folder]));
    for (const folder of folders) {
      if (folder.parentId === null) continue;
      this.children.set(folder.parentId, [...(this.children.get(folder.parentId) ?? []), folder]);
    }
  }

  /** Reads organization `organizationId`'s folders and their people with access through `db`. */
  static async read(db: Queryable, organizationId: string): Promise<AccessTree> {
    const rows = await db
      .select({
        id: folders.id,
        parentId: folders.parentId,
        name: folders.name,
        limited: folders.limited,
      })
      .from(folders)
      .where(eq(folders.organizationId, organizationId))
      .orderBy(asc(sql`lower(${folders.name})`), asc(folders.id));
    const people = await db
      .select({
        folderId: folderPeople.folderId,
        membershipId: folderPeople.membershipId,
        role: memberships.role,
      })
      .from(folderPeople)
      .innerJoin(memberships, eq(memberships.id, folderPeople.membershipId))
      .where(eq(memberships.organizationId, organizationId));
    const named = new Map<string, string[]>();
    const roles = new Map<string, MembershipRole>();
    for (const { folderId, membershipId, role } of people) {
      named.set(folderId, [...(named.get(folderId) ?? []), membershipId]);
      roles.set(membershipId, role);
    }
    return new AccessTree(
      rows.map((row) => ({ ...row, people: named.get(row.id) ?? [] })),
      roles,
    );
  }

  /** The name of folder `id` (empty for a folder it doesn't hold). */
  name(id: string): string {
    return this.byId.get(id)?.name ?? '';
  }

  /** Whether folder `id` is limited. */
  limited(id: string): boolean {
    return this.byId.get(id)?.limited ?? false;
  }

  /** Whether `person` can see the folder that folder `id` sits in; everyone sees the top. */
  seesParentOf(id: string, person: SightPerson): boolean {
    const parentId = this.byId.get(id)?.parentId ?? null;
    return parentId === null || !this.hiddenOf(person).has(parentId);
  }

  /** Whether `person` can see folder `id`. */
  sees(id: string, person: SightPerson): boolean {
    return !this.hiddenOf(person).has(id);
  }

  /** The ids of the folders above folder `id`, closest first, up to the top. */
  above(id: string): string[] {
    const found: string[] = [];
    // Folders never loop (the api refuses it); stop anyway rather than spin.
    for (
      let parentId = this.byId.get(id)?.parentId ?? null;
      parentId !== null && parentId !== id && !found.includes(parentId);
      parentId = this.byId.get(parentId)?.parentId ?? null
    )
      found.push(parentId);
    return found;
  }

  /**
   * Who can see what sits in folder `id` (the top when `null`): the people named on every limited
   * folder on its path, itself included.
   */
  seersIn(id: string | null): Seers {
    let seers: Seers = 'everyone';
    const passed = new Set<string>();
    // Folders never loop (the api refuses it); stop anyway rather than spin.
    for (let at = id === null ? undefined : this.byId.get(id); at && !passed.has(at.id);) {
      passed.add(at.id);
      if (at.limited) seers = this.narrowed(seers, at.people);
      at = at.parentId === null ? undefined : this.byId.get(at.parentId);
    }
    return seers;
  }

  /**
   * Who would see what sits in folder `id` once it is moved into `parentId` (the top when `null`):
   * a limited folder keeps its own list, trimmed to the people who see the new place; any other
   * folder takes the new place's access.
   */
  seersIfMoved(id: string, parentId: string | null): Seers {
    const above = this.seersIn(parentId);
    const folder = this.byId.get(id);
    return folder?.limited ? this.narrowed(above, folder.people) : above;
  }

  /**
   * The tree as it would be once folder `id` is moved into `parentId` (the top when `null`), with
   * the same people with access.
   */
  movedTo(id: string, parentId: string | null): AccessTree {
    return new AccessTree(
      this.folders.map((folder) => (folder.id === id ? { ...folder, parentId } : folder)),
      this.roles,
    );
  }

  /**
   * The rows inside folder `id` (itself included) naming someone who can't see the folder it sits
   * in. They give no sight (the folder above already hides it from them), but kept they would bring
   * inner access back once the person is named above again, so they are removed.
   */
  strayPeopleInside(id: string): FolderPersonRow[] {
    const stray: FolderPersonRow[] = [];
    for (const folder of this.inside(id)) {
      for (const membershipId of folder.people) {
        const role = this.roles.get(membershipId);
        if (role && !this.seesParentOf(folder.id, { membershipId, role }))
          stray.push({ folderId: folder.id, membershipId });
      }
    }
    return stray;
  }

  /**
   * The limited folders inside folder `id` (at any depth, itself left out) that `sight` can see,
   * parents before what they hold, folders side by side A to Z.
   */
  innerLimited(id: string, sight: Sight): AccessTreeFolder[] {
    return this.inside(id).filter(
      (folder) => folder.id !== id && folder.limited && sight.canSeeFolder(folder.id),
    );
  }

  /** The ids of folder `id` and every folder inside it, at any depth. */
  idsInside(id: string): string[] {
    return this.inside(id).map((folder) => folder.id);
  }

  /**
   * The ids of folder `id` and the folders inside it (at any depth) that some people can't see: each
   * is limited, or sits in a limited folder at any height. Anyone not named, as everyone joining
   * later, is shut out of them; only the folders where nothing above is limited are open to all.
   */
  notOpenToAllInside(id: string): string[] {
    const shut = new Set<string>();
    for (const folder of this.inside(id)) {
      const above = folder.id === id ? this.limitedAbove(id) : shut.has(folder.parentId ?? '');
      if (above || folder.limited) shut.add(folder.id);
    }
    return [...shut];
  }

  /** Whether any folder above folder `id`, up to the top, is limited. */
  private limitedAbove(id: string): boolean {
    const passed = new Set([id]);
    let parentId = this.byId.get(id)?.parentId ?? null;
    // Folders never loop (the api refuses it); stop anyway rather than spin.
    while (parentId !== null && !passed.has(parentId)) {
      const parent = this.byId.get(parentId);
      if (!parent) return false;
      if (parent.limited) return true;
      passed.add(parentId);
      parentId = parent.parentId;
    }
    return false;
  }

  /** Folder `id` and every folder inside it, parents before what they hold, siblings A to Z. */
  private inside(id: string): AccessTreeFolder[] {
    const root = this.byId.get(id);
    if (!root) return [];
    const found = new Set<AccessTreeFolder>();
    const visit = (folder: AccessTreeFolder) => {
      // Folders never loop (the api refuses it); stop anyway rather than spin.
      if (found.has(folder)) return;
      found.add(folder);
      for (const child of this.children.get(folder.id) ?? []) visit(child);
    };
    visit(root);
    return [...found];
  }

  /** `seers` narrowed to the memberships `people`, leaving out the Owner and Admins. */
  private narrowed(seers: Seers, people: readonly string[]): ReadonlySet<string> {
    return new Set(
      people.filter((membershipId) => {
        const role = this.roles.get(membershipId);
        return (
          (role === undefined || !seesEverything(role)) &&
          (seers === 'everyone' || seers.has(membershipId))
        );
      }),
    );
  }

  private hiddenOf(person: SightPerson): ReadonlySet<string> {
    let hidden = this.hiddenFrom.get(person.membershipId);
    if (!hidden) {
      hidden = hiddenFolders(this.folders, person);
      this.hiddenFrom.set(person.membershipId, hidden);
    }
    return hidden;
  }
}

/**
 * Trims the people with access inside folder `id` (itself included) to those who can see the
 * folder each sits in, so each limited layer only narrows, and the people of the limited documents
 * there (in the trash too) to those who can see their folder. Answers the tree read before the trim
 * (trimming changes no folder nor who sees what, so it still holds for both) and, for the change
 * that caused it to start (see the ADR on knock-on changes sending one event per thing), each
 * person taken off a folder as a `folder.person_removed` entry, then each person taken off a
 * document as a `document.person_removed` entry. Run it after a change to the tree or to access,
 * under the organization's folder lock.
 */
export async function trimInside(
  tx: Transaction,
  organizationId: string,
  id: string,
): Promise<{ tree: AccessTree; removed: NewAuditEntry[] }> {
  const tree = await AccessTree.read(tx, organizationId);
  const fromDocuments = (await trimDocumentsIn(tx, tree, tree.idsInside(id))).flatMap(
    ({ people, ...document }) =>
      people.map(({ level, ...person }) => removedFromDocument(document, person, level)),
  );
  const stray = tree.strayPeopleInside(id);
  if (stray.length === 0) return { tree, removed: fromDocuments };
  const deleted = await tx
    .delete(folderPeople)
    .where(
      or(
        ...stray.map(({ folderId, membershipId }) =>
          and(eq(folderPeople.folderId, folderId), eq(folderPeople.membershipId, membershipId)),
        ),
      ),
    )
    .returning({
      folderId: folderPeople.folderId,
      membershipId: folderPeople.membershipId,
      level: folderPeople.level,
    });
  const named = await tx
    .select({ membershipId: memberships.id, id: users.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(inArray(memberships.id, [...new Set(stray.map((row) => row.membershipId))]));
  const people = new Map(named.map(({ membershipId, id, name }) => [membershipId, { id, name }]));
  const fromFolders = deleted.map(({ folderId, membershipId, level }) =>
    personRemoved(
      { id: folderId, name: tree.name(folderId) },
      people.get(membershipId) ?? { id: '', name: '' },
      level,
    ),
  );
  return { tree, removed: [...fromFolders, ...fromDocuments] };
}
