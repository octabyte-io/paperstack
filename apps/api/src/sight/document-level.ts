import { type FolderLevel, folderLevels } from '../database/schema/index.js';

/** One document as Sight reads it for one person: where it sits and its own rule for them. */
export interface SightDocument {
  /** The folder it sits in; `null` at the top. */
  folderId: string | null;
  /** Whether only its people with access (and the Owner and Admins) see it. */
  limited: boolean;
  /** The level saved for the person on the document, when it names them; `null` otherwise. */
  ownLevel: FolderLevel | null;
}

/** The lower of two levels. */
const lowest = (one: FolderLevel, other: FolderLevel): FolderLevel =>
  folderLevels.indexOf(one) <= folderLevels.indexOf(other) ? one : other;

/**
 * A person's level on `document` (see the ADR on a document's access only narrowing its folder's),
 * given their level where it sits (`inFolder`, already lowered by their role; `undefined` when the
 * folder is hidden from them): a document that isn't limited follows its folder; a limited one
 * gives the lowest of the folder's level and the level it names them with, so it only ever
 * lowers, and a lowered folder level caps it on every check. `undefined` when they can't see it:
 * the folder is hidden, or the document is limited and doesn't name them (the uploader gets nothing
 * special). The Owner and Admins are not looked at here: they see everything.
 */
export function documentLevel(
  document: SightDocument,
  inFolder: FolderLevel | undefined,
): FolderLevel | undefined {
  if (inFolder === undefined) return undefined;
  if (!document.limited) return inFolder;
  return document.ownLevel === null ? undefined : lowest(inFolder, document.ownLevel);
}
