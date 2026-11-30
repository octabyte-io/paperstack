// Levels: what one person may do inside one folder (see the ADR on a folder level never going past
// the role), each including every level before it. Stored as text with a check, like roles.

/** Every level, lowest first: View, Download, Upload, Edit, Delete, Manage access. */
export const folderLevels = ['view', 'download', 'upload', 'edit', 'delete', 'manage'] as const;
export type FolderLevel = (typeof folderLevels)[number];

/**
 * The levels an organization's Default level may be: every one but Manage access, so nobody
 * changes access just by being in the organization.
 */
export const defaultLevels = ['view', 'download', 'upload', 'edit', 'delete'] as const;
export type DefaultLevel = (typeof defaultLevels)[number];

/** `levels` quoted for a database check: `'view', 'download', ...`. */
export const quotedLevels = (levels: readonly string[]) =>
  levels.map((level) => `'${level}'`).join(', ');
