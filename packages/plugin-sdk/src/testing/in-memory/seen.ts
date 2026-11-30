// The documents and folders a caller reaches, as the real api finds them: one hidden from the
// caller (in a folder they can't see, or limited to others) answers exactly like a missing one,
// `404 document_not_found` or `404 folder_not_found`, so nothing hidden can be probed; then a
// level too low `403 level_too_low`.
import { Refusal } from './refusal.js';
import { levelTooLow, reaches, requireLevel, type Sight } from './sight.js';
import { isId, type Level, type StoredDocument, type StoredFolder, type World } from './world.js';

export const documentNotFound = () =>
  new Refusal('document_not_found', 'This document does not exist or you cannot see it.');

export const folderNotFound = () =>
  new Refusal('folder_not_found', 'This folder does not exist or you cannot see it.');

/** Whether `sight` sees `document` in use: not in the trash, and in its sight. */
export const isInUse = (sight: Sight, document: StoredDocument): boolean =>
  document.trashed === undefined && sight.levelOn(document) !== undefined;

/**
 * Whether `sight` sees `document` in the trash: in its sight where it was, and, unless the caller
 * is the Owner or an Admin, not left to them alone by a folder delete.
 */
export const isInTrash = (sight: Sight, document: StoredDocument): boolean =>
  document.trashed !== undefined &&
  sight.levelOn(document) !== undefined &&
  (sight.seesEverything || !document.trashed.leftToOwnerAndAdmins);

/** Every document in use `sight` sees. */
export const documentsInUse = (world: World, sight: Sight): StoredDocument[] =>
  [...world.documents.values()].filter((document) => isInUse(sight, document));

/** The document in use `id` names that `sight` sees, or nothing. */
export function seenDocument(world: World, sight: Sight, id: string): StoredDocument | undefined {
  const document = isId(id) ? world.documents.get(id.toLowerCase()) : undefined;
  return document && isInUse(sight, document) ? document : undefined;
}

/**
 * The document in use `id` names, when `sight` sees it and its level on it includes `needed`:
 * else `404 document_not_found`, then `403 level_too_low`.
 */
export function documentOf(
  world: World,
  sight: Sight,
  id: string,
  needed: Level = 'view',
): StoredDocument {
  const document = seenDocument(world, sight, id);
  if (!document) throw documentNotFound();
  requireOn(sight, document, needed);
  return document;
}

/** Refuses with `403 level_too_low` unless `sight`'s level on `document` includes `needed`. */
export function requireOn(sight: Sight, document: StoredDocument, needed: Level): void {
  const level = sight.levelOn(document);
  if (level === undefined) throw documentNotFound();
  if (!reaches(level, needed)) throw levelTooLow();
}

/**
 * The folder `id` names, when `sight` sees it and its level there includes `needed`: else
 * `404 folder_not_found`, then `403 level_too_low`.
 */
export function folderOf(
  world: World,
  sight: Sight,
  id: string,
  needed: Level = 'view',
): StoredFolder {
  const folder = isId(id) ? world.folders.get(id.toLowerCase()) : undefined;
  if (!folder || !sight.canSeeFolder(folder.id)) throw folderNotFound();
  requireLevel(sight, folder.id, needed);
  return folder;
}

/** -1, 0 or 1 as `a` sorts before, with or after `b`, character by character. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** By name ignoring case, then as written, then by id: how folders and people are listed. */
export const byName = <Row extends { readonly name: string; readonly id: string }>(
  a: Row,
  b: Row,
) =>
  compare(a.name.toLowerCase(), b.name.toLowerCase()) ||
  compare(a.name, b.name) ||
  compare(a.id, b.id);
