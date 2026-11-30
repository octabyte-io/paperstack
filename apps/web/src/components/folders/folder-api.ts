import { runApiAction } from '@/components/api-action';
import {
  type FolderOutcome,
  type MovedFolderOutcome,
  movedFolderOutcome,
  newFolderOutcome,
  renamedFolderOutcome,
} from '@/folder-outcome';
import type { Place } from '@/folder-picker';

/** Asks the api to make a folder named `name` in `parentId` (the top when `null`). */
export const createFolder = (name: string, parentId: Place): Promise<FolderOutcome> =>
  runApiAction(
    (api) => api.POST('/api/v1/folders', { body: { name, parentId } }),
    newFolderOutcome,
  );

/** Asks the api to change folder `id`, reading the answer with `toOutcome`. */
const changeFolder = <Outcome>(
  id: string,
  change: { name: string } | { parentId: Place; trimAccess?: true },
  toOutcome: (status: number, body: unknown) => Outcome,
): Promise<Outcome> =>
  runApiAction(
    (api) => api.PATCH('/api/v1/folders/{id}', { params: { path: { id } }, body: change }),
    toOutcome,
  );

/** Asks the api to rename folder `id` to `name`. */
export const renameFolder = (id: string, name: string): Promise<FolderOutcome> =>
  changeFolder(id, { name }, renamedFolderOutcome);

/**
 * Asks the api to put folder `id` in `parentId` (the top when `null`); with `trimAccess`, even when
 * that takes people off limited documents inside.
 */
export const moveFolder = (
  id: string,
  parentId: Place,
  trimAccess = false,
): Promise<MovedFolderOutcome> =>
  changeFolder(id, { parentId, ...(trimAccess && { trimAccess }) }, movedFolderOutcome);
