// The rules that keep nested access consistent, as the real api keeps them: each limited layer only
// narrows, a move never quietly lets more people see something, and a move that would take people
// off a limited document asks first (`409 people_would_lose_access`) unless `trimAccess` is sent.
import { Refusal } from './refusal.js';
import { byName, compare } from './seen.js';
import { pathUp, personSeesFolder, seesEverything, type Sight } from './sight.js';
import type { Level, NewEvent, StoredDocument, StoredFolder, World } from './world.js';

/** Who can see what sits in a place, leaving out the Owner and Admins: everyone, or these memberships. */
type Seers = 'everyone' | ReadonlySet<string>;

const nameableMember = (world: World, membershipId: string) => {
  const person = world.personByMembership(membershipId);
  return person !== undefined && !seesEverything(person.role);
};

/** `seers` narrowed to `people`, leaving out the Owner and Admins. */
const narrowed = (world: World, seers: Seers, people: Iterable<string>): Seers =>
  new Set(
    [...people].filter(
      (membershipId) =>
        nameableMember(world, membershipId) && (seers === 'everyone' || seers.has(membershipId)),
    ),
  );

/** Who can see what sits in folder `id` (the top when `null`). */
function seersIn(world: World, id: string | null): Seers {
  let seers: Seers = 'everyone';
  for (const folder of pathUp(world, id)) {
    if (folder.limited) seers = narrowed(world, seers, folder.people.keys());
  }
  return seers;
}

/** Whether more people see something seen by `after` than by `before`. */
const widens = (before: Seers, after: Seers): boolean =>
  before !== 'everyone' &&
  (after === 'everyone' || [...after].some((membershipId) => !before.has(membershipId)));

const morePeopleWouldSee = () =>
  new Refusal(
    'more_people_would_see',
    'Only an Owner or Admin can move this, because more people would see it.',
  );

/**
 * Refuses with `403 more_people_would_see` moving a document out of `from`, or folder `folder`,
 * into `to` when more people would then see it, unless the caller sees everything. A limited
 * folder keeps its own list, trimmed to the people who see the new place.
 */
export function refuseWidening(
  world: World,
  sight: Sight,
  moving: { readonly documentIn: string | null } | { readonly folder: StoredFolder },
  to: string | null,
): void {
  if (sight.seesEverything) return;
  const above = seersIn(world, to);
  const [before, after] =
    'folder' in moving
      ? [
          seersIn(world, moving.folder.id),
          moving.folder.limited ? narrowed(world, above, moving.folder.people.keys()) : above,
        ]
      : [seersIn(world, moving.documentIn), above];
  if (widens(before, after)) throw morePeopleWouldSee();
}

/** Folder `id` and every folder inside it, parents before what they hold, side by side by name. */
export function foldersInside(world: World, id: string): StoredFolder[] {
  const root = world.folders.get(id);
  if (!root) return [];
  const found: StoredFolder[] = [];
  const visit = (folder: StoredFolder) => {
    found.push(folder);
    const children = [...world.folders.values()]
      .filter((child) => child.parentId === folder.id)
      .toSorted(byName);
    for (const child of children) if (!found.includes(child)) visit(child);
  };
  visit(root);
  return found;
}

/** Whether the person with `membershipId` can see what sits in `folderId` as the world is now. */
const seesPlace = (world: World, membershipId: string, folderId: string | null) => {
  const person = world.personByMembership(membershipId);
  return person !== undefined && (folderId === null || personSeesFolder(world, person, folderId));
};

const userIdOf = (world: World, membershipId: string) =>
  world.personByMembership(membershipId)?.user.id ?? '';

/** The `document.access_changed` of someone taken off `document`, where they had `level`. */
const removedFromDocument = (
  world: World,
  document: StoredDocument,
  membershipId: string,
  level: Level,
): NewEvent => ({
  name: 'document.access_changed',
  subject: { kind: 'document', id: document.id },
  data: {
    change: 'person_removed',
    userId: userIdOf(world, membershipId),
    level: { from: level, to: null },
  },
});

/** The `folder.access_changed` of someone taken off `folder`, where they had `level`. */
const removedFromFolder = (
  world: World,
  folder: StoredFolder,
  membershipId: string,
  level: Level,
): NewEvent => ({
  name: 'folder.access_changed',
  subject: { kind: 'folder', id: folder.id },
  data: {
    change: 'person_removed',
    userId: userIdOf(world, membershipId),
    level: { from: level, to: null },
  },
});

/**
 * Trims the limited documents in `folderIds` (in the trash too) to the people who can see the
 * folder each sits in, answering one removal event per person taken off, by title then name.
 */
export function trimDocumentsIn(world: World, folderIds: readonly string[]): NewEvent[] {
  const documents = [...world.documents.values()]
    .filter((document) => document.folderId !== null && folderIds.includes(document.folderId))
    .toSorted(
      (a, b) => compare(a.title.toLowerCase(), b.title.toLowerCase()) || compare(a.id, b.id),
    );
  return documents.flatMap((document) =>
    [...document.people]
      .filter(([membershipId]) => !seesPlace(world, membershipId, document.folderId))
      .map(([membershipId, level]) => {
        document.people.delete(membershipId);
        return removedFromDocument(world, document, membershipId, level);
      }),
  );
}

/**
 * Trims the people with access inside folder `id` (itself included) to those who can see the
 * folder each sits in, and the limited documents there likewise, answering one removal event per
 * person taken off: folders first, then documents.
 */
export function trimInside(world: World, id: string): NewEvent[] {
  const inside = foldersInside(world, id);
  const stray = inside.flatMap((folder) =>
    [...folder.people]
      .filter(([membershipId]) => !seesPlace(world, membershipId, folder.parentId))
      .map(([membershipId, level]) => ({ folder, membershipId, level })),
  );
  const fromDocuments = trimDocumentsIn(
    world,
    inside.map((folder) => folder.id),
  );
  for (const { folder, membershipId } of stray) folder.people.delete(membershipId);
  return [
    ...stray.map(({ folder, membershipId, level }) =>
      removedFromFolder(world, folder, membershipId, level),
    ),
    ...fromDocuments,
  ];
}

/** A limited document a move would take people off, as `people_would_lose_access` lists it. */
type LosingDocument =
  { id: string; title: string; people: unknown[] } | { id: string; title: string; someone: true };

/**
 * Refuses a move of `documents` (each landing in `landsIn(document)`, with the world as it would be
 * after the move given by `moved`) that would take someone who sees one now off it, unless
 * `trimAccess`: `409 people_would_lose_access`, listing each such document the caller sees, with
 * the people for a caller with Manage access on it, else only that someone would.
 */
export function refuseTrimming(
  world: World,
  sight: Sight,
  documents: readonly StoredDocument[],
  move: {
    readonly landsIn: (document: StoredDocument) => string | null;
    readonly apply: () => () => void;
  },
  trimAccess: boolean,
): void {
  if (trimAccess) return;
  const limited = documents
    .filter((document) => document.limited && document.trashed === undefined)
    .toSorted(
      (a, b) => compare(a.title.toLowerCase(), b.title.toLowerCase()) || compare(a.id, b.id),
    );
  const seenNow = limited.map((document) =>
    [...document.people.keys()].filter((membershipId) => {
      const person = world.personByMembership(membershipId);
      return (
        person !== undefined &&
        !seesEverything(person.role) &&
        !person.user.deactivated &&
        seesPlace(world, membershipId, document.folderId)
      );
    }),
  );
  const levelsNow = limited.map((document) => sight.levelOn(document));
  const undo = move.apply();
  const losing: LosingDocument[] = [];
  try {
    for (const [index, document] of limited.entries()) {
      const landsIn = move.landsIn(document);
      const level = levelsNow[index];
      if (landsIn === null || level === undefined) continue;
      const lost = (seenNow[index] ?? []).filter(
        (membershipId) => !seesPlace(world, membershipId, landsIn),
      );
      if (lost.length === 0) continue;
      const { id, title } = document;
      if (level !== 'manage') {
        losing.push({ id, title, someone: true });
        continue;
      }
      const people = lost
        .map((membershipId) => world.personByMembership(membershipId)?.user)
        .filter((user) => user !== undefined)
        .toSorted(byName);
      losing.push({ id, title, people });
    }
  } finally {
    undo();
  }
  if (losing.length > 0) {
    throw new Refusal(
      'people_would_lose_access',
      "Some people with access won't be able to see it there. Send it again with trimAccess to move anyway.",
      { losingAccess: losing },
    );
  }
}

/**
 * The ids of folder `id` and the folders inside it that some people can't see: each limited, or
 * sitting in a limited folder at any height.
 */
export function notOpenToAllInside(world: World, id: string): string[] {
  return foldersInside(world, id)
    .filter((folder) => pathUp(world, folder.id).some((above) => above.limited))
    .map((folder) => folder.id);
}
