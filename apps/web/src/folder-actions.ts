import type { Folder } from './folder-tree';
import { type FolderLevel, reaches } from './levels';

/** What can be done to a folder from its ⋯ menu, each left out when the person may not. */
export interface FolderActions {
  /** Starts a new folder inside it. */
  newInside?: (folder: Folder) => void;
  /** Gives it a new name. */
  rename?: (folder: Folder) => void;
  /** Puts it, with everything in it, somewhere else. */
  move?: (folder: Folder) => void;
  /**
   * Opens the Export dialog for it. Offered by the page only to someone who may export (holds
   * `documents.download`); any level that sees the folder allows it, as View-only documents are
   * left out rather than blocking it.
   */
  exportFolder?: (folder: Folder) => void;
  /** Deletes it, with everything inside, after asking. */
  remove?: (folder: Folder) => void;
}

/**
 * Of the actions a place offers (`offered`) for one folder, those the signed-in person may take,
 * where both the role (`may`) and the level allow: New folder inside with `folders.manage` and
 * Edit in the folder (`levels.inside`), Rename with `folders.manage` and Edit where the folder
 * sits (`levels.parent`, the top level at the top), Move to… with `folders.manage` and Delete in
 * the folder, Export… whenever offered, Delete with `folders.delete` and Delete in the folder. Nothing when none is left, so
 * no ⋯ menu shows.
 */
export function folderActionsFor(
  may: { manage: boolean; delete: boolean },
  levels: { inside: FolderLevel; parent: FolderLevel },
  offered: FolderActions,
): FolderActions | undefined {
  const editsInside = may.manage && reaches(levels.inside, 'edit');
  const renames = may.manage && reaches(levels.parent, 'edit');
  const moves = may.manage && reaches(levels.inside, 'delete');
  const deletes = may.delete && reaches(levels.inside, 'delete');
  const allowed: FolderActions = {
    ...(editsInside && offered.newInside && { newInside: offered.newInside }),
    ...(renames && offered.rename && { rename: offered.rename }),
    ...(moves && offered.move && { move: offered.move }),
    ...(offered.exportFolder && { exportFolder: offered.exportFolder }),
    ...(deletes && offered.remove && { remove: offered.remove }),
  };
  return Object.keys(allowed).length > 0 ? allowed : undefined;
}
