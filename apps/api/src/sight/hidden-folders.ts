import type { MembershipRole } from '../database/schema/index.js';

/** One folder as Sight reads it: where it sits, whether it is limited, and the memberships it names. */
export interface SightFolder {
  id: string;
  /** The folder it sits in; `null` at the top. */
  parentId: string | null;
  limited: boolean;
  /** The memberships named on it (its people with access), deactivated ones included. */
  people: readonly string[];
}

/** Who Sight works out the hidden folders for: their membership and its role. */
export interface SightPerson {
  membershipId: string;
  role: MembershipRole;
}

/** The roles that always see everything: no folder can shut them out. */
export const seesEverything = (role: MembershipRole): boolean =>
  role === 'owner' || role === 'admin';

/**
 * The ids of the folders `person` can't see (see the ADR on folder access being decided in one
 * place). A folder is hidden when any limited folder on its path up to the top, itself included,
 * doesn't name the person; so a folder follows its parent and each limited layer only narrows. The
 * Owner and Admins see everything. A folder whose parent is missing from `folders` counts as at the
 * top.
 */
export function hiddenFolders(folders: readonly SightFolder[], person: SightPerson): Set<string> {
  const hidden = new Set<string>();
  if (seesEverything(person.role)) return hidden;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const settled = new Map<string, boolean>();
  for (const start of folders) {
    // Walk up until a folder already settled (or the top), then settle the walked path top down.
    const path: SightFolder[] = [];
    let above = false;
    for (let at: SightFolder | undefined = start; at;) {
      const known = settled.get(at.id);
      if (known !== undefined) {
        above = known;
        break;
      }
      path.push(at);
      at = at.parentId === null ? undefined : byId.get(at.parentId);
      // Folders never loop (the api refuses it); stop anyway rather than spin.
      if (at && path.includes(at)) break;
    }
    for (const folder of path.reverse()) {
      above ||= folder.limited && !folder.people.includes(person.membershipId);
      settled.set(folder.id, above);
      if (above) hidden.add(folder.id);
    }
  }
  return hidden;
}
