import {
  type DefaultLevel,
  type FolderLevel,
  folderLevels,
  type MembershipRole,
} from '../database/schema/index.js';
import { type SightPerson, seesEverything } from './hidden-folders.js';

/** One folder as the level rule reads it: where it sits, and the level of each membership it names. */
export interface LevelFolder {
  id: string;
  /** The folder it sits in; `null` at the top. */
  parentId: string | null;
  /** The level each membership named on it holds there, as saved (deactivated ones included). */
  levels: ReadonlyMap<string, FolderLevel>;
}

/** A person's level in each folder and at the top, already lowered by their role. */
export interface Levels {
  top: FolderLevel;
  folders: ReadonlyMap<string, FolderLevel>;
}

/** Whether `level` includes `needed`: each level includes every level before it. */
export const reaches = (level: FolderLevel, needed: FolderLevel): boolean =>
  folderLevels.indexOf(level) >= folderLevels.indexOf(needed);

/** The highest level `role` can ever reach (see the ADR on a folder level never going past the role). */
export const maxLevelOf = (role: MembershipRole): FolderLevel =>
  role === 'viewer' ? 'download' : 'manage';

/** `level` lowered by `role`: the Owner and Admins always hold Manage access. */
export const capped = (level: FolderLevel, role: MembershipRole): FolderLevel => {
  if (seesEverything(role)) return 'manage';
  const most = maxLevelOf(role);
  return reaches(level, most) ? most : level;
};

/**
 * `person`'s level in every folder of `folders` and at the top (see the ADR on the closest folder
 * that names someone deciding their level): walking up from a folder, the first folder naming them
 * sets it, higher or lower than `defaultLevel`; when none does, and always at the top, it is
 * `defaultLevel`. Then the role caps it. A folder whose parent is missing from `folders` counts as
 * at the top. Whether the person can see a folder is not looked at: that is the hidden folders' job.
 */
export function levelsOf(
  folders: readonly LevelFolder[],
  person: SightPerson,
  defaultLevel: DefaultLevel,
): Levels {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const named = new Map<string, FolderLevel>();
  const nameFor = (folder: LevelFolder, passed: Set<string>): FolderLevel => {
    const known = named.get(folder.id);
    if (known !== undefined) return known;
    const parent = folder.parentId === null ? undefined : byId.get(folder.parentId);
    // Folders never loop (the api refuses it); stop anyway rather than spin.
    passed.add(folder.id);
    const level =
      folder.levels.get(person.membershipId) ??
      (parent && !passed.has(parent.id) ? nameFor(parent, passed) : defaultLevel);
    named.set(folder.id, level);
    return level;
  };
  const levels = new Map<string, FolderLevel>();
  for (const folder of folders) {
    levels.set(folder.id, capped(nameFor(folder, new Set()), person.role));
  }
  return { top: capped(defaultLevel, person.role), folders: levels };
}
