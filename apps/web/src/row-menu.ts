import { documentAccessAt, type FolderLevel, mayMoveDocument } from './levels';
import type { DocumentAccess } from './signed-in';

/** One core item of a document's row menu. */
export type RowMenuItem = 'open' | 'preview' | 'download' | 'copyLink' | 'tags' | 'move' | 'trash';

/** Each core item as the row menu says it. */
export const rowMenuLabels: Record<RowMenuItem, string> = {
  open: 'Open details',
  preview: 'Preview',
  download: 'Download',
  copyLink: 'Copy link',
  tags: 'Tags…',
  move: 'Move to folder…',
  trash: 'Move to trash',
};

/**
 * The core items of the row menu of a document giving the person `level`, in their groups: Open
 * details · Preview · Download | Copy link | Tags… · Move to folder… | Move to trash (last). Only
 * what the role (`access`) and the level both allow, as everywhere on the list: Download needs
 * Download, Tags… Edit, Move to folder… Edit and Delete where it is, Move to trash Delete. Empty
 * groups are left out. The menu (`useRowMenu`) puts the plugins' items, one group per plugin,
 * between these and Move to trash.
 */
export function rowMenuGroups(access: DocumentAccess, level: FolderLevel): RowMenuItem[][] {
  const may = documentAccessAt(access, level);
  const groups: RowMenuItem[][] = [
    ['open', 'preview', ...(may.canDownload ? ['download' as const] : [])],
    ['copyLink'],
    [
      ...(may.canEdit ? ['tags' as const] : []),
      ...(mayMoveDocument(access.canEdit, level) ? ['move' as const] : []),
    ],
    may.canDelete ? ['trash'] : [],
  ];
  return groups.filter((group) => group.length > 0);
}
