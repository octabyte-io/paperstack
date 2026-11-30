// Who has access to a single document, as the real api answers it: read and changed one step at a
// time, only with Manage access on it. A limited document names only people who can see its folder,
// each at a level no higher than their role allows; one that follows its folder names nobody.
import type { Answer } from './answer.js';
import { membersOf, nameable, personChange } from './people.js';
import { Refusal } from './refusal.js';
import { documentOf } from './seen.js';
import {
  maxLevelOf,
  personLevelIn,
  personSeesFolder,
  reaches,
  seesEverything,
  sightOf,
} from './sight.js';
import type { Caller, Level, NewEvent, Person, StoredDocument, World } from './world.js';

const lowest = (one: Level, other: Level): Level => (reaches(other, one) ? one : other);

/** Whether `person` sees what sits in folder `folderId` (everyone sees the top). */
const seesFolder = (world: World, person: Person, folderId: string | null) =>
  folderId === null || personSeesFolder(world, person, folderId);

/** `document`'s access: its people at their level now and as saved, and who sees its folder. */
function accessOf(world: World, document: StoredDocument) {
  const members = membersOf(world);
  const { folderId } = document;
  const folder = folderId === null ? undefined : world.folders.get(folderId);
  return {
    limited: document.limited,
    people: members.flatMap((member) => {
      const savedLevel = document.people.get(member.membershipId);
      if (savedLevel === undefined || !seesFolder(world, member, folderId)) return [];
      const level = lowest(personLevelIn(world, member, folderId), savedLevel);
      return [{ user: member.user, level, savedLevel }];
    }),
    folder: {
      id: folder?.id ?? null,
      name: folder?.name ?? null,
      people: members.flatMap((member) => {
        if (!seesFolder(world, member, folderId)) return [];
        const maxLevel = personLevelIn(world, member, folderId);
        const roleMost = maxLevelOf(member.role);
        const limitedBy = roleMost !== 'manage' && reaches(maxLevel, roleMost) ? 'role' : 'folder';
        return [{ user: member.user, maxLevel, limitedBy }];
      }),
      ownerAndAdmins: [...world.people.values()].filter(
        (person) => seesEverything(person.role) && !person.user.deactivated,
      ).length,
    },
  };
}

/**
 * Refuses the first of `naming` who can't see `document`'s folder with `422 not_in_folder`, then
 * the first given a level above what their role allows with `422 level_above_folder`.
 */
function requireFit(
  world: World,
  document: StoredDocument,
  naming: readonly { readonly person: Person; readonly level: Level }[],
): void {
  const outside = naming.find(({ person }) => !seesFolder(world, person, document.folderId));
  if (outside) {
    throw new Refusal(
      'not_in_folder',
      `${outside.person.user.name} can't see this document's folder, so they can't be added.`,
    );
  }
  const above = naming.find(({ person, level }) => !reaches(maxLevelOf(person.role), level));
  if (above) {
    throw new Refusal(
      'level_above_folder',
      `A document can't give ${above.person.user.name} more than their role allows.`,
    );
  }
}

const documentNotLimited = () =>
  new Refusal(
    'document_not_limited',
    'This document follows its folder, so it names nobody. Limit it first.',
  );

/** An access event about `document` with `data`, starting `started`. */
const accessChanged = (
  document: StoredDocument,
  data: Readonly<Record<string, unknown>>,
  started: readonly NewEvent[] = [],
): NewEvent => ({
  name: 'document.access_changed',
  subject: { kind: 'document', id: document.id },
  data,
  started,
});

/**
 * Runs `write` on the document `id` names, which the caller must see with Manage access on it,
 * sends the event it answers (if it changed anything), and answers the document's access after.
 */
function change(
  world: World,
  caller: Caller,
  id: string,
  write: (document: StoredDocument) => NewEvent | undefined,
) {
  const document = documentOf(world, sightOf(world, caller), id, 'manage');
  const event = write(document);
  if (event) world.send(caller, event);
  return { status: 200, body: accessOf(world, document) };
}

const getDocumentAccess: Answer = ({ world, caller, path }) => ({
  status: 200,
  body: accessOf(world, documentOf(world, sightOf(world, caller), path.id ?? '', 'manage')),
});

interface LimitedInput {
  readonly limited: boolean;
  readonly people?: readonly { readonly userId: string; readonly level: Level }[];
}

const setDocumentAccessLimited: Answer = ({ world, caller, path, body }) => {
  const { limited, people = [] } = body as LimitedInput;
  return change(world, caller, path.id ?? '', (document) => {
    if (document.limited === limited) return undefined;
    if (!limited) {
      document.people.clear();
      document.limited = false;
      return accessChanged(document, { change: 'followed' });
    }
    const starting = people.map(({ userId, level }) => ({
      person: nameable(world, userId),
      level,
    }));
    requireFit(world, document, starting);
    document.limited = true;
    for (const { person, level } of starting) document.people.set(person.membershipId, level);
    return accessChanged(
      document,
      { change: 'limited' },
      starting.map(({ person, level }) =>
        accessChanged(document, personChange('person_added', person, { from: null, to: level })),
      ),
    );
  });
};

const setDocumentAccessPerson: Answer = ({ world, caller, path, body }) => {
  const { level } = body as { readonly level: Level };
  return change(world, caller, path.id ?? '', (document) => {
    if (!document.limited) throw documentNotLimited();
    const person = nameable(world, path.userId ?? '');
    const named = document.people.get(person.membershipId);
    requireFit(world, document, [{ person, level }]);
    if (named === level) return undefined;
    document.people.set(person.membershipId, level);
    return accessChanged(
      document,
      named === undefined
        ? personChange('person_added', person, { from: null, to: level })
        : personChange('level_changed', person, { from: named, to: level }),
    );
  });
};

const removeDocumentAccessPerson: Answer = ({ world, caller, path }) =>
  change(world, caller, path.id ?? '', (document) => {
    if (!document.limited) throw documentNotLimited();
    const person = nameable(world, path.userId ?? '');
    const named = document.people.get(person.membershipId);
    if (named === undefined) return undefined;
    document.people.delete(person.membershipId);
    return accessChanged(
      document,
      personChange('person_removed', person, { from: named, to: null }),
    );
  });

export const documentAccessAnswers: Readonly<Record<string, Answer>> = {
  getDocumentAccess,
  setDocumentAccessLimited,
  setDocumentAccessPerson,
  removeDocumentAccessPerson,
};
