// The organization's one shared trash, as the real api answers it: listed newest-trashed first with
// real cursors (only what the caller saw where it was, with Delete there), restored just as it
// was, deleted for good one at a time or all at once. A document is kept 30 days.
import { type Answer, pageOf } from './answer.js';
import { validationFailed } from './refusal.js';
import { byName, compare, documentNotFound, isInTrash } from './seen.js';
import { levelTooLow, reaches, type Sight, sightOf } from './sight.js';
import {
  type Caller,
  currentOf,
  isId,
  listCursor,
  type StoredDocument,
  type UserRef,
  type World,
} from './world.js';

/** How long a document stays in the trash before it is deleted for good. */
const trashKeepsFor = 30 * 24 * 60 * 60 * 1000;

/** Whether `sight` sees `document` in the trash with Delete on it, as the trash list shows it. */
const listedFor = (sight: Sight, document: StoredDocument) => {
  const level = sight.levelOn(document);
  return isInTrash(sight, document) && level !== undefined && reaches(level, 'delete');
};

/** Where a page of the trash ends: the last document's exact time of trashing and its id. */
interface TrashPosition {
  deletedAt: string;
  id: string;
}

const trashCursor = listCursor(
  (value): value is TrashPosition =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'deletedAt,id' &&
    typeof (value as TrashPosition).id === 'string' &&
    isId((value as TrashPosition).id),
);

const trashedAt = (document: StoredDocument) => document.trashed?.at.exact ?? '';

/** The people a limited document left to the Owner and Admins names: who sees it restored. */
const peopleOn = (world: World, document: StoredDocument): UserRef[] =>
  [...document.people.keys()]
    .map((membershipId) => world.personByMembership(membershipId)?.user)
    .filter((user) => user !== undefined)
    .toSorted(byName);

const trashedAnswer = (world: World, document: StoredDocument) => {
  const current = currentOf(document);
  if (!document.trashed) throw new Error(`Document ${document.id} is not in the trash`);
  const { at, by, leftToOwnerAndAdmins } = document.trashed;
  return {
    id: document.id,
    title: document.title,
    fileName: document.fileName,
    mimeType: current.mimeType,
    sizeBytes: current.bytes.length,
    deletedAt: at.shown,
    deletedBy: by,
    deletedForGoodAt: new Date(Date.parse(at.shown) + trashKeepsFor).toISOString(),
    leftToOwnerAndAdmins,
    limited: document.limited,
    peopleWithAccess: leftToOwnerAndAdmins && document.limited ? peopleOn(world, document) : null,
  };
};

const listTrash: Answer = ({ world, caller, query }) => {
  const sight = sightOf(world, caller);
  const sent = typeof query.cursor === 'string' ? query.cursor : undefined;
  const cursor = sent === undefined ? undefined : trashCursor.read(sent);
  if (sent !== undefined && !cursor) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this list gave out.' }]);
  }
  const rows = [...world.documents.values()]
    .filter((document) => listedFor(sight, document))
    .filter(
      (document) =>
        !cursor ||
        compare(cursor.deletedAt, trashedAt(document)) > 0 ||
        (cursor.deletedAt === trashedAt(document) && compare(cursor.id, document.id) > 0),
    )
    .toSorted((a, b) => compare(trashedAt(b), trashedAt(a)) || compare(b.id, a.id));
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      (document) => trashedAnswer(world, document),
      (last) => trashCursor.encode({ deletedAt: trashedAt(last), id: last.id }),
    ),
  };
};

/** The document in the trash `id` names that `sight` sees there, or `404 document_not_found`. */
function trashedOf(world: World, sight: Sight, id: string): StoredDocument {
  const document = isId(id) ? world.documents.get(id.toLowerCase()) : undefined;
  if (!document || !isInTrash(sight, document)) throw documentNotFound();
  return document;
}

const restoreDocument: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const document = trashedOf(world, sight, path.id ?? '');
  const level = sight.levelOn(document);
  // A limited document shows in the trash only to people with Delete on it.
  if (document.limited && !(level && reaches(level, 'delete'))) throw documentNotFound();
  if (!level) throw documentNotFound();
  if (!reaches(level, 'delete')) throw levelTooLow();
  document.trashed = undefined;
  world.send(caller, {
    name: 'document.restored',
    subject: { kind: 'document', id: document.id },
    data: { folderId: document.folderId },
  });
  return { status: 204 };
};

/** Deletes `documents` for good, sending `document.deleted` for each, by id. */
function deleteForGood(world: World, caller: Caller, documents: readonly StoredDocument[]): void {
  const ordered = documents.toSorted((a, b) => compare(a.id, b.id));
  for (const document of ordered) world.documents.delete(document.id);
  world.sendAll(
    caller,
    ordered.map((document) => ({
      name: 'document.deleted',
      subject: { kind: 'document', id: document.id },
      data: {},
    })),
  );
}

const deleteDocumentForGood: Answer = ({ world, caller, path }) => {
  deleteForGood(world, caller, [trashedOf(world, sightOf(world, caller), path.id ?? '')]);
  return { status: 204 };
};

const emptyTrash: Answer = ({ world, caller }) => {
  const sight = sightOf(world, caller);
  deleteForGood(
    world,
    caller,
    [...world.documents.values()].filter((document) => isInTrash(sight, document)),
  );
  return { status: 204 };
};

export const trashAnswers: Readonly<Record<string, Answer>> = {
  listTrash,
  restoreDocument,
  deleteDocumentForGood,
  emptyTrash,
};
