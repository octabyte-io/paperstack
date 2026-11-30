import { and, eq } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { type FolderLevel, folders } from '../database/schema/index.js';
import type { Sight } from '../sight/sight.js';
import { folderNotFound, isFolderId } from './folder-not-found.js';

/** A folder found through someone's sight: its id, its name now and whether it is limited. */
export interface SeenFolder {
  id: string;
  name: string;
  limited: boolean;
}

/**
 * The organization's folder `id` when `sight` can see it and the person's level there includes
 * `needed`. A malformed id, an unknown one, another organization's and one hidden from the person
 * all answer the same `404 folder_not_found`; then a level too low `403 level_too_low`. With
 * `keyShare` (inside a transaction) the folder stays locked against deleting until it ends; a
 * folder being deleted is waited for, then not found.
 */
export async function seenFolder(
  db: Queryable,
  organizationId: string,
  sight: Sight,
  id: string,
  needed: FolderLevel,
  { keyShare = false }: { keyShare?: boolean } = {},
): Promise<SeenFolder> {
  if (!isFolderId(id) || !sight.canSeeFolder(id)) throw folderNotFound();
  const query = db
    .select({ id: folders.id, name: folders.name, limited: folders.limited })
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.organizationId, organizationId)));
  const [found] = keyShare ? await query.for('key share') : await query;
  if (!found) throw folderNotFound();
  sight.require(found.id, needed);
  return found;
}
