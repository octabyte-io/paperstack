import { orList } from './and-list';
import type { DocumentAccess } from './signed-in';

/**
 * What one person may do inside one folder, lowest first, each including every level before it:
 * View, Download, Upload, Edit, Delete, Manage access. The api sends the person's own `level` on
 * every folder and document, and `topLevel` on `/me`, already lowered by their role. The web only
 * compares those against this order; it never works levels out from people lists.
 */
export const folderLevels = ['view', 'download', 'upload', 'edit', 'delete', 'manage'] as const;

/** One level, such as `edit`. */
export type FolderLevel = (typeof folderLevels)[number];

/** Whether `level` allows what `needed` allows: it is `needed` or a level after it. */
export function reaches(level: FolderLevel, needed: FolderLevel): boolean {
  return folderLevels.indexOf(level) >= folderLevels.indexOf(needed);
}

/**
 * The person's level in folder `id` among `folders` (as each one's `level` says), or `topLevel`
 * at the top (`null` or no id). A folder missing from the list counts as the top, as the api does.
 */
export function levelIn(
  folders: readonly { id: string; level: FolderLevel }[],
  id: string | null | undefined,
  topLevel: FolderLevel,
): FolderLevel {
  if (id === null || id === undefined) return topLevel;
  return folders.find((folder) => folder.id === id)?.level ?? topLevel;
}

/** What the person's role (`can()` on `/me`) lets them do with documents, past viewing them. */
export interface RoleAllows {
  download: boolean;
  upload: boolean;
  edit: boolean;
  delete: boolean;
}

/** The verb each level adds, as the notice says it ("You can upload in Clients."). */
export const levelVerbs: Record<FolderLevel, string> = {
  view: 'view',
  download: 'download',
  upload: 'upload',
  edit: 'edit',
  delete: 'delete',
  manage: 'manage access',
};

/**
 * The notice on folder `place`'s page when its `level` (not the role) takes something away that
 * `role` would allow, Manage access left aside: "You can view in Clients. You can't download,
 * upload, edit or delete here. Ask someone who manages this folder for more." Only what the role
 * allows is listed. Nothing when the level takes nothing away (a Member at Delete, a Viewer at
 * Download or above).
 */
export function levelNotice(
  role: RoleAllows,
  level: FolderLevel,
  place: string,
): string | undefined {
  const missing = (['download', 'upload', 'edit', 'delete'] as const).filter(
    (needed) => role[needed] && !reaches(level, needed),
  );
  if (missing.length === 0) return undefined;
  return `You can ${levelVerbs[level]} in ${place}. You can't ${orList(missing)} here. Ask someone who manages this folder for more.`;
}

/**
 * Whether someone whose role may edit documents (`canEdit`, `documents.edit`) may move one whose
 * folder gives them `level` (its Folder field, Move to…): moving it out needs Delete there. Where
 * it may land is the picker's to say (Upload there).
 */
export const mayMoveDocument = (canEdit: boolean, level: FolderLevel): boolean =>
  canEdit && reaches(level, 'delete');

/** How a bulk action shows in the selection bar, and the note when only some documents allow it. */
export type BulkActionLook =
  { shows: 'enabled' } | { shows: 'disabled'; note: string } | { shows: 'hidden' };

/**
 * How a bulk action needing `needed` shows for the selected documents, each giving the person the
 * level in `levels`: enabled when every one allows it; disabled when only some do, with a note
 * naming how many don't and the action's `verb`, by default the one `needed` adds ("You can't edit
 * 2 of the selected documents"); hidden when none does (or nothing is selected).
 */
export function bulkAction(
  levels: readonly FolderLevel[],
  needed: FolderLevel,
  verb = levelVerbs[needed],
): BulkActionLook {
  const refused = levels.filter((level) => !reaches(level, needed)).length;
  if (refused === levels.length) return { shows: 'hidden' };
  if (refused === 0) return { shows: 'enabled' };
  return {
    shows: 'disabled',
    note: `You can't ${verb} ${String(refused)} of the selected documents`,
  };
}

/**
 * What `access` (the role's) still allows on one document whose folder gives the person `level`:
 * Download needs Download there, editing needs Edit, Move to trash needs Delete. Making new tags
 * stays the role's alone.
 */
export function documentAccessAt(access: DocumentAccess, level: FolderLevel): DocumentAccess {
  return {
    ...access,
    canDownload: access.canDownload && reaches(level, 'download'),
    canEdit: access.canEdit && reaches(level, 'edit'),
    canDelete: access.canDelete && reaches(level, 'delete'),
  };
}

/** Each level as the screen says it. */
export const levelWords: Record<FolderLevel, string> = {
  view: 'Can view',
  download: 'Can download',
  upload: 'Can upload',
  edit: 'Can edit',
  delete: 'Can delete',
  manage: 'Can manage access',
};
