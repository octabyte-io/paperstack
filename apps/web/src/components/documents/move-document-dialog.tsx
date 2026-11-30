'use client';

import { PickerDialog } from '@paperstack/ui/components/picker-dialog';
import { useState } from 'react';
import { FolderPickList, useFolderPick } from '@/components/documents/document-folder-field';
import { useRecentFolders } from '@/components/folders/recent-folders-provider';
import type { Document } from '@/document-list';
import type { Place } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';

/**
 * Move to folder…, from a row menu: a tall glass dialog (a sheet on phones) holding the details
 * panel's folder list for `document` (Recent, "No folder", the tree, New folder "…"; greyed where
 * the person's level is below Upload, `topLevel` at the top), moving it the details panel's way
 * (see `useFolderPick`): the warning first when who sees it changes, then `move`, whose own
 * limited-document warning and Undo toast follow. It closes once moved (`onClose`), or on Esc
 * or ×; a refusal is said in the dialog, which stays open.
 */
export function MoveDocumentDialog({
  document,
  tree,
  topLevel,
  seesEverything,
  move,
  folderMade,
  onClose,
}: {
  document: Document;
  tree: FolderTree;
  topLevel: FolderLevel;
  seesEverything: boolean;
  move: (document: Document, to: Place) => Promise<string | undefined>;
  folderMade: () => void;
  onClose: () => void;
}) {
  const recent = useRecentFolders();
  // The recent folders as they were when it opened.
  const [recentIds] = useState(() => recent.ids());
  const pick = useFolderPick({
    document,
    tree,
    seesEverything,
    move: (to) => move(document, to),
    folderMade,
    onMoved: onClose,
  });
  return (
    <PickerDialog
      open
      title="Move to folder…"
      description={`Document “${document.title}”`}
      busy={pick.busy}
      onCancel={onClose}
    >
      <FolderPickList
        tree={tree}
        topLevel={topLevel}
        current={document.folder?.id ?? null}
        recent={recentIds}
        busy={pick.busy}
        onPick={pick.choose}
        onClose={onClose}
        className="min-h-0 flex-1 px-4 pt-3 pb-4"
      />
      {pick.error !== undefined && (
        <p role="alert" className="px-4 pb-4 text-sm text-danger">
          {pick.error}
        </p>
      )}
      {/* Inside, so it opens as a dialog on top of this one and Esc closes only it. */}
      {pick.dialog}
    </PickerDialog>
  );
}
