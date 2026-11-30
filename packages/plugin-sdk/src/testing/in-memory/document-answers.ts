// The organization's documents, as the real api answers them: uploaded (any bytes, with the file
// name and type sent) at the top or into a folder, read one at a time or a page at a time newest
// first with real cursors, edited and moved, and moved to the trash, each only as far as the
// caller's sight and level reach.
import { refuseTrimming, refuseWidening, trimDocumentsIn } from './access-tree.js';
import { type Answer, pageOf } from './answer.js';
import { optionIdsIn } from './field-answers.js';
import { fieldFilter } from './field-filter.js';
import { timeZoneOf } from './days.js';
import { Refusal, validationFailed } from './refusal.js';
import { duplicatesOf, fileOf, formOf, titleFrom } from './sent-files.js';
import {
  compare,
  documentNotFound,
  documentOf,
  documentsInUse,
  folderOf,
  requireOn,
  seenDocument,
} from './seen.js';
import { pluginsMaySee, requireLevel, type Sight, sightOf } from './sight.js';
import { tagOf } from './tag-answers.js';
import {
  type Caller,
  currentOf,
  isId,
  listCursor,
  type NewEvent,
  type StoredDocument,
  type World,
} from './world.js';

/** The address of a version's thumbnail: a placeholder for every version in the test environment. */
const thumbnailUrl = (documentId: string, number: number) =>
  `/api/v1/documents/${documentId}/versions/${String(number)}/thumbnail`;

/** A document as answers give it to the caller with `sight`: its current version's file, its tags by name. */
export const documentAnswer = (world: World, sight: Sight, document: StoredDocument) => {
  const current = currentOf(document);
  const folder = document.folderId === null ? undefined : world.folders.get(document.folderId);
  return {
    id: document.id,
    title: document.title,
    fileName: document.fileName,
    description: document.description,
    mimeType: current.mimeType,
    sizeBytes: current.bytes.length,
    versionNumber: current.number,
    versionId: current.id,
    // Kept simple: every version has a placeholder thumbnail at once, so none is ever pending.
    thumbnailUrl: thumbnailUrl(document.id, current.number),
    thumbnailPending: false,
    createdAt: document.createdAt.shown,
    createdBy: document.createdBy,
    updatedAt: document.updatedAt.shown,
    updatedBy: document.updatedBy,
    tags: [...document.tagIds]
      .map((id) => tagOf(world, id))
      .toSorted(
        (a, b) => compare(a.name.toLowerCase(), b.name.toLowerCase()) || compare(a.id, b.id),
      )
      .map(({ id, name, color }) => ({ id, name, color })),
    folder: folder ? { id: folder.id, name: folder.name } : null,
    values: valuesOf(world, document),
    level: sight.levelOn(document) ?? 'view',
    limited: document.limited,
    pluginsCanSee: pluginsMaySee(world, { kind: 'document', id: document.id }) ?? false,
  };
};

/** A document's values in the organization's field order, as answers give them. */
function valuesOf(world: World, document: StoredDocument) {
  return world.fields.flatMap((field): { fieldId: string; value: unknown }[] => {
    const value = document.values.get(field.id);
    if (value === undefined) return [];
    if (field.type === 'user') {
      const users = (Array.isArray(value) ? (value as string[]) : []).map(
        (id) => world.people.get(id)?.user ?? { id, name: '', deactivated: true },
      );
      return [{ fieldId: field.id, value: users }];
    }
    if (field.type === 'multi_select') {
      const chosen = optionIdsIn(value);
      const ids = field.options.filter((option) => chosen.includes(option.id)).map(({ id }) => id);
      return [{ fieldId: field.id, value: ids }];
    }
    return [{ fieldId: field.id, value }];
  });
}

const by = (caller: Caller) => caller.user;

const uploadDocument: Answer = async ({ world, caller, query, request }) => {
  const sight = sightOf(world, caller);
  const folder =
    typeof query.folder === 'string' ? folderOf(world, sight, query.folder, 'upload') : undefined;
  if (!folder) requireLevel(sight, null, 'upload');
  const file = fileOf(await formOf(request));
  const now = world.now();
  const document: StoredDocument = {
    id: crypto.randomUUID(),
    title: titleFrom(file.fileName),
    fileName: file.fileName,
    description: '',
    createdAt: now,
    createdBy: by(caller),
    updatedAt: now,
    updatedBy: by(caller),
    tagIds: new Set(),
    values: new Map(),
    folderId: folder?.id ?? null,
    limited: false,
    people: new Map(),
    versions: [
      {
        id: crypto.randomUUID(),
        number: 1,
        ...file,
        changeNote: '',
        restoredFrom: null,
        createdAt: now,
        createdBy: by(caller),
        pluginTexts: new Map(),
      },
    ],
    trashed: undefined,
  };
  world.documents.set(document.id, document);
  world.send(caller, {
    name: 'document.created',
    subject: { kind: 'document', id: document.id },
    data: { versionId: currentOf(document).id, folderId: document.folderId },
  });
  const duplicateOf = duplicatesOf(world, sight, file.sha256, { documentId: document.id });
  return { status: 201, body: { ...documentAnswer(world, sight, document), duplicateOf } };
};

const getDocument: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  return {
    status: 200,
    body: documentAnswer(world, sight, documentOf(world, sight, path.id ?? '')),
  };
};

/** Where a page of the documents list ends: the last document's exact creation time and id. */
interface DocumentPosition {
  createdAt: string;
  id: string;
}

const documentCursor = listCursor(
  (value): value is DocumentPosition =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'createdAt,id' &&
    typeof (value as DocumentPosition).id === 'string' &&
    isId((value as DocumentPosition).id),
);

/** Newest first, then by id the same way. */
const newestFirst = (a: StoredDocument, b: StoredDocument) =>
  compare(b.createdAt.exact, a.createdAt.exact) || compare(b.id, a.id);

/** Where a listed document sits: directly in the folder `folder` names, or at the top for `top`. */
function placeOf(world: World, sight: Sight, folder: unknown): string | null | undefined {
  if (typeof folder !== 'string') return undefined;
  return folder === 'top' ? null : folderOf(world, sight, folder).id;
}

const listDocuments: Answer = ({ world, caller, query, request }) => {
  const sight = sightOf(world, caller);
  const sent = typeof query.cursor === 'string' ? query.cursor : undefined;
  const cursor = sent === undefined ? undefined : documentCursor.read(sent);
  if (sent !== undefined && !cursor) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this list gave out.' }]);
  }
  const place = placeOf(world, sight, query.folder);
  const tagIds = [...new Set(((query.tag ?? []) as string[]).map((id) => id.toLowerCase()))];
  const missing = tagIds.filter((id) => !world.tags.has(id));
  if (missing.length > 0) {
    throw new Refusal('tag_not_found', 'Some of these tags do not exist or you cannot see them.', {
      tagIds: missing,
    });
  }
  const meets = fieldFilter(
    world,
    new URL(request.url).searchParams.getAll('field'),
    ((query.tag ?? []) as string[]).length,
    caller.user.id,
    timeZoneOf(query),
  );
  const rows = documentsInUse(world, sight)
    .filter((document) => place === undefined || document.folderId === place)
    .filter((document) => tagIds.every((id) => document.tagIds.has(id)))
    .filter((document) => meets?.(document) ?? true)
    .filter(
      (document) =>
        !cursor ||
        compare(cursor.createdAt, document.createdAt.exact) > 0 ||
        (cursor.createdAt === document.createdAt.exact && compare(cursor.id, document.id) > 0),
    )
    .toSorted(newestFirst);
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      (document) => documentAnswer(world, sight, document),
      (last) => documentCursor.encode({ createdAt: last.createdAt.exact, id: last.id }),
    ),
  };
};

interface DocumentEdit {
  readonly title?: string;
  readonly fileName?: string;
  readonly description?: string;
  readonly folderId?: string | null;
  readonly trimAccess?: boolean;
}

/** An edit as the api reads it: title and file name trimmed and never empty. */
function readEdit(edit: DocumentEdit): DocumentEdit {
  const title = edit.title?.trim();
  const fileName = edit.fileName?.trim().normalize('NFC');
  const errors = [
    ...(title === '' ? [{ field: 'title', message: "Title can't be empty." }] : []),
    ...(fileName === '' ? [{ field: 'fileName', message: "File name can't be empty." }] : []),
    ...(fileName !== undefined && /[/\\\p{Cc}]/u.test(fileName)
      ? [{ field: 'fileName', message: "Can't contain /, \\ or control characters." }]
      : []),
  ];
  if (errors.length > 0) throw validationFailed(errors);
  return { ...edit, title, fileName };
}

/**
 * Moves `document` into folder `to` (the top when `null`) for the caller with `sight`, as the
 * real api does: refuses a move letting more people see it, and, unless `trimAccess`, one taking
 * people off its list; a limited document keeps its list, trimmed to the new place. Answers the
 * move's event, starting a removal for each person taken off.
 */
function moveDocument(
  world: World,
  sight: Sight,
  document: StoredDocument,
  to: string | null,
  trimAccess: boolean,
): NewEvent {
  const from = document.folderId;
  if (!document.limited) refuseWidening(world, sight, { documentIn: from }, to);
  refuseTrimming(
    world,
    sight,
    [document],
    {
      landsIn: () => to,
      apply: () => {
        document.folderId = to;
        return () => {
          document.folderId = from;
        };
      },
    },
    trimAccess,
  );
  document.folderId = to;
  // Moving to the top keeps the list: everyone sees the top.
  const started =
    to === null
      ? []
      : trimDocumentsIn(world, [to]).filter((event) => event.subject.id === document.id);
  return {
    name: 'document.moved',
    subject: { kind: 'document', id: document.id },
    data: { changes: { folderId: { from, to } } },
    started,
  };
}

const updateDocument: Answer = ({ world, caller, path, body }) => {
  const edit = readEdit(body as DocumentEdit);
  const sight = sightOf(world, caller);
  const document = seenDocument(world, sight, path.id ?? '');
  if (!document) throw documentNotFound();
  const { folderId, trimAccess = false } = edit;
  const to =
    folderId === undefined || folderId === null ? folderId : folderOf(world, sight, folderId).id;
  const moves = to !== undefined && to !== document.folderId;
  const fields = (['title', 'fileName', 'description'] as const).filter(
    (key) => edit[key] !== undefined,
  );
  if (fields.length > 0) requireOn(sight, document, 'edit');
  if (moves) {
    requireOn(sight, document, 'delete');
    requireLevel(sight, to, 'upload');
  }
  const events: NewEvent[] = [];
  if (moves) events.push(moveDocument(world, sight, document, to, trimAccess));
  const changes = Object.fromEntries(
    fields
      .filter((key) => edit[key] !== document[key])
      .map((key) => [key, { from: document[key], to: edit[key] }]),
  );
  if (Object.keys(changes).length > 0) {
    document.title = edit.title ?? document.title;
    document.fileName = edit.fileName ?? document.fileName;
    document.description = edit.description ?? document.description;
    document.updatedAt = world.now();
    document.updatedBy = by(caller);
    events.push({
      name: 'document.updated',
      subject: { kind: 'document', id: document.id },
      data: { changes },
    });
  }
  world.sendAll(caller, events);
  return { status: 200, body: documentAnswer(world, sightOf(world, caller), document) };
};

const moveDocumentToTrash: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const document = documentOf(world, sight, path.id ?? '', 'delete');
  document.trashed = { at: world.now(), by: by(caller), leftToOwnerAndAdmins: false };
  world.send(caller, {
    name: 'document.trashed',
    subject: { kind: 'document', id: document.id },
    data: {},
  });
  return { status: 204 };
};

export const documentAnswers: Readonly<Record<string, Answer>> = {
  uploadDocument,
  getDocument,
  listDocuments,
  updateDocument,
  moveDocumentToTrash,
};
