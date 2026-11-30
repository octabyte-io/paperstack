'use client';

import type { ReactNode } from 'react';
import { useExport } from '@/components/exports/export-provider';
import { useMoveFolder } from '@/components/folders/move-folder-dialog';
import {
  useDeleteFolder,
  useNewFolder,
  useRenameFolder,
} from '@/components/folders/use-folder-dialogs';
import { type FolderActions, folderActionsFor } from '@/folder-actions';
import type { Folder, FolderTree } from '@/folder-tree';
import { type FolderLevel, levelIn } from '@/levels';

/**
 * Every folder action a page offers, among the organization's `folders` (`tree`) with `openId` the
 * folder on show: `newFolder(parent)` starts New folder (inside `parent`, or at the top);
 * `actionsFor(folder)` are that folder's ⋯ menu's (New folder inside, Rename, Move to…, Export…,
 * Delete) and
 * `titleActions` those beside the open folder's title (no New folder: the New menu has it), each
 * only as far as the role (`may`) and the person's level allow (each folder's `level`, `topLevel`
 * at the top), nothing when none is left; `may.seeEverything` (the Owner and Admins) lets a move that
 * widens who sees a folder go ahead after a warning. `onMade` hears of each folder made. Render `dialogs` once.
 */
export function useFolderActions({
  folders,
  tree,
  openId,
  may,
  topLevel,
  onMade,
}: {
  folders: readonly Folder[];
  tree: FolderTree;
  openId: string | undefined;
  may: { manage: boolean; delete: boolean; seeEverything: boolean };
  /** The person's level at the top, from `/me`. */
  topLevel: FolderLevel;
  onMade?: (folder: Folder) => void;
}): {
  newFolder: (parent: Folder | undefined) => void;
  actionsFor: (folder: Folder) => FolderActions | undefined;
  titleActions: FolderActions | undefined;
  dialogs: ReactNode;
} {
  const newFolder = useNewFolder(onMade);
  const renameFolder = useRenameFolder();
  const moveFolder = useMoveFolder(folders, may.seeEverything, topLevel);
  const deleteFolder = useDeleteFolder(tree, openId);
  const openExport = useExport();
  const exportFolder =
    openExport &&
    ((folder: Folder) => {
      openExport({ scope: 'folder', folderId: folder.id, name: folder.name });
    });
  const onFolder = {
    rename: renameFolder.start,
    move: moveFolder.start,
    exportFolder,
    remove: deleteFolder.start,
  };
  const levelsOf = (folder: Folder) => ({
    inside: folder.level,
    parent: levelIn(folders, folder.parentId, topLevel),
  });
  const open = openId === undefined ? undefined : tree.find(openId)?.folder;
  return {
    newFolder: newFolder.start,
    actionsFor: (folder) =>
      folderActionsFor(may, levelsOf(folder), { newInside: newFolder.start, ...onFolder }),
    titleActions: open && folderActionsFor(may, levelsOf(open), onFolder),
    dialogs: (
      <>
        {may.manage && newFolder.dialog}
        {may.manage && renameFolder.dialog}
        {may.manage && moveFolder.view}
        {may.delete && deleteFolder.dialog}
      </>
    ),
  };
}
