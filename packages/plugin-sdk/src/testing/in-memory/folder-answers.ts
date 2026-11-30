// The organization's folders, as the real api answers them: listed flat as far as the caller sees
// them, made, renamed and moved (everything inside going along), and deleted with everything inside
// moved to the trash. A hidden folder answers exactly like a missing one and never blocks a name.
import { folderDepthMax, folderNameMaxLength } from '@paperstack/limits';

import {
  foldersInside,
  notOpenToAllInside,
  refuseTrimming,
  refuseWidening,
  trimInside,
} from './access-tree.js';
import type { Answer } from './answer.js';
import { Refusal, validationFailed } from './refusal.js';
import { byName, compare, documentsInUse, folderNotFound, isInTrash, isInUse } from './seen.js';
import { pathUp, requireLevel, type Sight, sightOf } from './sight.js';
import { isId, type NewEvent, type StoredFolder, type World } from './world.js';

/** A folder as answers give it to the caller with `sight`, with their level in it. */
const folderAnswer = (world: World, sight: Sight, folder: StoredFolder) => ({
  id: folder.id,
  parentId: folder.parentId,
  name: folder.name,
  limited: folder.limited,
  documentCount: documentsInUse(world, sight).filter((document) => document.folderId === folder.id)
    .length,
  createdAt: folder.createdAt.shown,
  updatedAt: folder.updatedAt.shown,
  level: sight.levelIn(folder.id),
});

/** The folders `sight` sees, by name ignoring case. */
const visibleFolders = (world: World, sight: Sight) =>
  [...world.folders.values()].filter((folder) => sight.canSeeFolder(folder.id)).toSorted(byName);

const listFolders: Answer = ({ world, caller }) => {
  const sight = sightOf(world, caller);
  return {
    status: 200,
    body: {
      items: visibleFolders(world, sight).map((folder) => folderAnswer(world, sight, folder)),
      nextCursor: null,
      topDocumentCount: documentsInUse(world, sight).filter(
        (document) => document.folderId === null,
      ).length,
    },
  };
};

/** A folder name as the api reads it: trimmed, never empty, no `/` or control characters. */
function folderName(sent: string): string {
  const name = sent.trim();
  const message =
    name === ''
      ? "Folder name can't be empty."
      : /[/\p{Cc}]/u.test(name)
        ? "Can't contain / or control characters."
        : Array.from(name).length > folderNameMaxLength
          ? `Must be at most ${String(folderNameMaxLength)} characters.`
          : undefined;
  if (message) throw validationFailed([{ field: 'name', message }]);
  return name;
}

/** `409 folder_name_taken` when a folder `sight` sees in `parentId`, other than `except`, has `name`. */
function claimName(
  world: World,
  sight: Sight,
  parentId: string | null,
  name: string,
  except?: StoredFolder,
): void {
  const taken = visibleFolders(world, sight).find(
    (folder) =>
      folder !== except &&
      folder.parentId === parentId &&
      folder.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw new Refusal('folder_name_taken', `A folder named '${taken.name}' already exists here.`, {
      folder: folderAnswer(world, sight, taken),
    });
  }
}

const folderTooDeep = () =>
  new Refusal('folder_too_deep', `Folders can be at most ${String(folderDepthMax)} levels deep.`);

/** The folders from `id` up to the top, when `sight` sees it: else `404 folder_not_found`. */
function visiblePathUp(world: World, sight: Sight, id: string): StoredFolder[] {
  const folder = isId(id) ? world.folders.get(id.toLowerCase()) : undefined;
  if (!folder || !sight.canSeeFolder(folder.id)) throw folderNotFound();
  return pathUp(world, folder.id);
}

interface FolderInput {
  readonly name?: string;
  readonly parentId?: string | null;
  readonly trimAccess?: boolean;
}

const createFolder: Answer = ({ world, caller, body }) => {
  const input = body as FolderInput;
  const name = folderName(input.name ?? '');
  const sight = sightOf(world, caller);
  const path = input.parentId ? visiblePathUp(world, sight, input.parentId) : [];
  const parentId = path[0]?.id ?? null;
  requireLevel(sight, parentId, 'edit');
  if (path.length >= folderDepthMax) throw folderTooDeep();
  claimName(world, sight, parentId, name);
  const now = world.now();
  const folder: StoredFolder = {
    id: crypto.randomUUID(),
    parentId,
    name,
    limited: false,
    createdAt: now,
    updatedAt: now,
    people: new Map(),
  };
  world.folders.set(folder.id, folder);
  world.send(caller, {
    name: 'folder.created',
    subject: { kind: 'folder', id: folder.id },
    data: { parentId },
  });
  return { status: 201, body: folderAnswer(world, sight, folder) };
};

/** How many levels folder `folder` and everything inside it span (1 with no subfolders). */
function branchHeight(world: World, folder: StoredFolder): number {
  const inside = foldersInside(world, folder.id);
  return Math.max(...inside.map((inner) => pathUp(world, inner.id).indexOf(folder) + 1));
}

/** Moves `folder` into `to` (the top when `null`), refusing as the real api refuses a move. */
function moveFolder(
  world: World,
  sight: Sight,
  folder: StoredFolder,
  to: { readonly id: string | null; readonly path: readonly StoredFolder[] },
): NewEvent {
  requireLevel(sight, folder.id, 'delete');
  requireLevel(sight, to.id, 'edit');
  if (to.path.includes(folder)) {
    throw new Refusal(
      'folder_inside_itself',
      "A folder can't go inside itself or one of its own folders.",
    );
  }
  if (to.path.length + branchHeight(world, folder) > folderDepthMax) throw folderTooDeep();
  refuseWidening(world, sight, { folder }, to.id);
  return {
    name: 'folder.moved',
    subject: { kind: 'folder', id: folder.id },
    data: { changes: { parentId: { from: folder.parentId, to: to.id } } },
    started: [],
  };
}

const updateFolder: Answer = ({ world, caller, path, body }) => {
  const input = body as FolderInput;
  const name = input.name === undefined ? undefined : folderName(input.name);
  const sight = sightOf(world, caller);
  const [folder] = visiblePathUp(world, sight, path.id ?? '');
  if (!folder) throw folderNotFound();
  const newName = name ?? folder.name;
  const parentId = input.parentId === undefined ? folder.parentId : input.parentId;
  if (newName === folder.name && parentId === folder.parentId) {
    return { status: 200, body: folderAnswer(world, sight, folder) };
  }
  const moves = parentId !== folder.parentId;
  const toPath = parentId === null ? [] : visiblePathUp(world, sight, parentId);
  const to = { id: toPath[0]?.id ?? null, path: toPath };
  if (newName !== folder.name) requireLevel(sight, folder.parentId, 'edit');
  const events: NewEvent[] = [];
  const moved = moves ? moveFolder(world, sight, folder, to) : undefined;
  claimName(world, sight, to.id, newName, folder);
  if (moved) {
    const from = folder.parentId;
    const inside = new Set(foldersInside(world, folder.id).map((inner) => inner.id));
    refuseTrimming(
      world,
      sight,
      [...world.documents.values()].filter(
        (document) => document.folderId !== null && inside.has(document.folderId),
      ),
      {
        landsIn: (document) => document.folderId,
        apply: () => {
          folder.parentId = to.id;
          return () => {
            folder.parentId = from;
          };
        },
      },
      input.trimAccess ?? false,
    );
    folder.parentId = to.id;
    events.push({ ...moved, started: trimInside(world, folder.id) });
  }
  if (newName !== folder.name) {
    events.push({
      name: 'folder.updated',
      subject: { kind: 'folder', id: folder.id },
      data: { changes: { name: { from: folder.name, to: newName } } },
    });
    folder.name = newName;
  }
  folder.updatedAt = world.now();
  world.sendAll(caller, events);
  return { status: 200, body: folderAnswer(world, sightOf(world, caller), folder) };
};

/**
 * Whether the folders `inside` hold anything `sight` can't see: one of them hidden, or a limited
 * document in one of them, in the trash or not, that doesn't name the caller.
 */
const holdsHidden = (world: World, sight: Sight, inside: readonly StoredFolder[]) =>
  !sight.seesEverything &&
  (inside.some((folder) => !sight.canSeeFolder(folder.id)) ||
    [...world.documents.values()].some(
      (document) =>
        document.limited &&
        inside.some((folder) => folder.id === document.folderId) &&
        !isInUse(sight, document) &&
        !isInTrash(sight, document),
    ));

const deleteFolder: Answer = ({ world, caller, path }) => {
  const sight = sightOf(world, caller);
  const [folder] = visiblePathUp(world, sight, path.id ?? '');
  if (!folder) throw folderNotFound();
  const inside = foldersInside(world, folder.id);
  if (holdsHidden(world, sight, inside)) {
    throw new Refusal(
      'folder_holds_hidden',
      "You can't delete this folder because it holds things you don't have access to.",
    );
  }
  for (const inner of inside) requireLevel(sight, inner.id, 'delete');
  const ids = new Set(inside.map((inner) => inner.id));
  const held = [...world.documents.values()].filter(
    (document) => document.folderId !== null && ids.has(document.folderId),
  );
  const trashed = held
    .filter((document) => document.trashed === undefined)
    .toSorted((a, b) => compare(a.id, b.id));
  const at = world.now();
  for (const document of trashed) {
    document.trashed = { at, by: caller.user, leftToOwnerAndAdmins: false };
  }
  const shut = new Set(notOpenToAllInside(world, folder.id));
  for (const document of held) {
    if (document.trashed && (document.limited || shut.has(document.folderId ?? ''))) {
      document.trashed.leftToOwnerAndAdmins = true;
    }
    document.folderId = null;
  }
  const levelByLevel = inside
    .filter((inner) => inner !== folder)
    .toSorted((a, b) => pathUp(world, a.id).length - pathUp(world, b.id).length);
  for (const inner of inside) world.folders.delete(inner.id);
  world.sendAll(caller, [deletedEvents(folder, levelByLevel, trashed)]);
  return { status: 204 };
};

/**
 * `folder.deleted` for `folder`, starting one for each folder `inside` it (level by level) and one
 * `document.trashed` for each document it trashed.
 */
function deletedEvents(
  folder: StoredFolder,
  inside: readonly StoredFolder[],
  trashed: readonly { readonly id: string }[],
): NewEvent {
  const deleted = (gone: StoredFolder): NewEvent => ({
    name: 'folder.deleted',
    subject: { kind: 'folder', id: gone.id },
    data: { parentId: gone.parentId },
  });
  return {
    ...deleted(folder),
    started: [
      ...inside.map(deleted),
      ...trashed.map((document): NewEvent => ({
        name: 'document.trashed',
        subject: { kind: 'document', id: document.id },
        data: {},
      })),
    ],
  };
}

export const folderAnswers: Readonly<Record<string, Answer>> = {
  listFolders,
  createFolder,
  updateFolder,
  deleteFolder,
};
