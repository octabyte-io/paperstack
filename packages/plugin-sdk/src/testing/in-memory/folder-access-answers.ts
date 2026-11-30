// Who has access to a folder, as the real api answers it: read and changed one step at a time, only
// with Manage access there. After each change the people with access inside are trimmed to those
// who can see the folder each sits in, so each limited layer only narrows.
import { foldersInside, trimInside } from './access-tree.js';
import type { Answer } from './answer.js';
import { membersOf, nameable, personChange } from './people.js';
import { Refusal } from './refusal.js';
import { compare, folderOf, isInUse } from './seen.js';
import { maxLevelOf, pathUp, personSeesFolder, type Sight, sightOf } from './sight.js';
import type { Caller, Level, NewEvent, Person, StoredFolder, World } from './world.js';

/** The people named on `folder` who may be named (Members and Viewers), A to Z. */
const namedOn = (world: World, folder: StoredFolder) =>
  membersOf(world).flatMap((member) => {
    const level = folder.people.get(member.membershipId);
    return level === undefined ? [] : [{ user: member.user, level }];
  });

/** `folder`'s access as the caller with `sight` reads it. */
function accessOf(world: World, sight: Sight, folder: StoredFolder) {
  const above = pathUp(world, folder.id).slice(1);
  const closestAbove = (person: Person) => {
    for (const at of above) {
      const level = at.people.get(person.membershipId);
      if (level !== undefined) return { level, folder: { id: at.id, name: at.name } };
    }
    return undefined;
  };
  const members = membersOf(world);
  const inside = foldersInside(world, folder.id);
  const ids = new Set(inside.map((inner) => inner.id));
  const seesParent = (person: Person) =>
    folder.parentId === null || personSeesFolder(world, person, folder.parentId);
  return {
    limited: folder.limited,
    people: members.flatMap((member) => {
      const level = folder.people.get(member.membershipId);
      if (level === undefined) return [];
      const fromAbove = closestAbove(member);
      return [
        fromAbove ? { user: member.user, level, above: fromAbove } : { user: member.user, level },
      ];
    }),
    inner: [
      ...inside
        .filter((inner) => inner !== folder && inner.limited && sight.canSeeFolder(inner.id))
        .map((inner) => ({
          folder: { id: inner.id, name: inner.name },
          people: namedOn(world, inner),
        })),
      ...[...world.documents.values()]
        .filter(
          (document) =>
            document.limited &&
            document.folderId !== null &&
            ids.has(document.folderId) &&
            isInUse(sight, document),
        )
        .toSorted(
          (a, b) => compare(a.title.toLowerCase(), b.title.toLowerCase()) || compare(a.id, b.id),
        )
        .map((document) => ({
          document: { id: document.id, title: document.title },
          people: members.flatMap((member) => {
            const level = document.people.get(member.membershipId);
            return level === undefined ? [] : [{ user: member.user, level }];
          }),
        })),
    ],
    canBeNamed: members
      .filter(seesParent)
      .map((member) => ({ user: member.user, maxLevel: maxLevelOf(member.role) })),
    defaultLevel: world.defaultLevel,
    fromAbove: members.flatMap((member) => {
      if (folder.people.has(member.membershipId)) return [];
      if (!personSeesFolder(world, member, folder.id)) return [];
      const fromAbove = closestAbove(member);
      return fromAbove ? [{ user: member.user, ...fromAbove }] : [];
    }),
  };
}

/** An access event about `folder` with `data`. */
const accessChanged = (
  folder: StoredFolder,
  data: Readonly<Record<string, unknown>>,
): NewEvent => ({
  name: 'folder.access_changed',
  subject: { kind: 'folder', id: folder.id },
  data,
});

/**
 * Runs `write` on the folder `id` names, which the caller must see with Manage access there, then
 * trims the people with access inside it, sends the event `write` answers (starting a removal for
 * each person trimmed) or the trim's removals alone, and answers the folder's access after.
 */
function change(
  world: World,
  caller: Caller,
  id: string,
  write: (folder: StoredFolder) => NewEvent | undefined,
) {
  const sight = sightOf(world, caller);
  const folder = folderOf(world, sight, id, 'manage');
  const event = write(folder);
  const removed = trimInside(world, folder.id);
  world.sendAll(caller, event ? [{ ...event, started: removed }] : removed);
  return { status: 200, body: accessOf(world, sight, folder) };
}

const getFolderAccess: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  return {
    status: 200,
    body: accessOf(world, sight, folderOf(world, sight, path.id ?? '', 'manage')),
  };
};

const setFolderAccessLimited: Answer = ({ world, caller, path, body }) => {
  const { limited } = body as { readonly limited: boolean };
  return change(world, caller, path.id ?? '', (folder) => {
    if (folder.limited === limited) return undefined;
    folder.limited = limited;
    return accessChanged(folder, { change: limited ? 'limited' : 'opened' });
  });
};

const setFolderAccessPerson: Answer = ({ world, caller, path, body }) => {
  const { level } = body as { readonly level: Level };
  return change(world, caller, path.id ?? '', (folder) => {
    const person = nameable(world, path.userId ?? '');
    if (folder.parentId !== null && !personSeesFolder(world, person, folder.parentId)) {
      throw new Refusal(
        'cannot_see_parent',
        "This person can't see the folder this one sits in, so they can't be added here.",
      );
    }
    const named = folder.people.get(person.membershipId);
    if (named === level) return undefined;
    folder.people.set(person.membershipId, level);
    return accessChanged(
      folder,
      named === undefined
        ? personChange('person_added', person, { from: null, to: level })
        : personChange('level_changed', person, { from: named, to: level }),
    );
  });
};

const removeFolderAccessPerson: Answer = ({ world, caller, path }) =>
  change(world, caller, path.id ?? '', (folder) => {
    const person = nameable(world, path.userId ?? '');
    const named = folder.people.get(person.membershipId);
    if (named === undefined) return undefined;
    folder.people.delete(person.membershipId);
    return accessChanged(folder, personChange('person_removed', person, { from: named, to: null }));
  });

export const folderAccessAnswers: Readonly<Record<string, Answer>> = {
  getFolderAccess,
  setFolderAccessLimited,
  setFolderAccessPerson,
  removeFolderAccessPerson,
};
