// What a caller can see and do, worked out as the real api's Sight works it out: the folders hidden
// from them (a limited folder on the path up that doesn't name them), their level in each folder
// (the closest folder naming them, else the organization's Default level, then capped by their
// role), and the limited documents they are named on. The Owner and Admins see everything with
// Manage access everywhere; a plugin sees no limited folder (nor anything in one) and no limited
// document, and holds every level elsewhere, its scopes being its only limit there.
import type { Role } from '../../roles.js';
import { Refusal } from './refusal.js';
import {
  type Caller,
  type Level,
  levels,
  type StoredDocument,
  type StoredFolder,
  type World,
} from './world.js';

/** Whether `level` includes `needed`: each level includes every level before it. */
export const reaches = (level: Level, needed: Level): boolean =>
  levels.indexOf(level) >= levels.indexOf(needed);

/** The roles that always see everything: no folder can shut them out. */
export const seesEverything = (role: Role): boolean => role === 'owner' || role === 'admin';

/** The highest level `role` can ever reach. */
export const maxLevelOf = (role: Role): Level => (role === 'viewer' ? 'download' : 'manage');

/** `level` lowered by `role`: the Owner and Admins always hold Manage access. */
const capped = (level: Level, role: Role): Level => {
  if (seesEverything(role)) return 'manage';
  const most = maxLevelOf(role);
  return reaches(level, most) ? most : level;
};

const lowest = (one: Level, other: Level): Level =>
  levels.indexOf(one) <= levels.indexOf(other) ? one : other;

/** Folder `id` and the folders above it, closest first, up to the top. */
export function pathUp(world: World, id: string | null): StoredFolder[] {
  const path: StoredFolder[] = [];
  for (let at = id === null ? undefined : world.folders.get(id); at && !path.includes(at);) {
    path.push(at);
    at = at.parentId === null ? undefined : world.folders.get(at.parentId);
  }
  return path;
}

/** Someone Sight is worked out for: a membership and its role. */
export interface SightPerson {
  readonly membershipId: string;
  readonly role: Role;
}

/** Whether `person` can see folder `id`: no limited folder on its path up leaves them out. */
export function personSeesFolder(world: World, person: SightPerson, id: string): boolean {
  if (seesEverything(person.role)) return true;
  return pathUp(world, id).every(
    (folder) => !folder.limited || folder.people.has(person.membershipId),
  );
}

/** `person`'s level in folder `id` (the top when `null`), already lowered by their role. */
export function personLevelIn(world: World, person: SightPerson, id: string | null): Level {
  const named = pathUp(world, id)
    .map((folder) => folder.people.get(person.membershipId))
    .find((level) => level !== undefined);
  return capped(named ?? world.defaultLevel, person.role);
}

/** What one caller can see and do in a world, as it is now. */
export interface Sight {
  readonly seesEverything: boolean;
  /** The caller's membership; `undefined` for the Owner and Admins, `null` for a plugin. */
  readonly membershipId: string | null | undefined;
  canSeeFolder(id: string): boolean;
  /** The caller's level in folder `id`, or at the top when `null`. */
  levelIn(id: string | null): Level;
  /** The caller's level on `document`; `undefined` when they can't see it. */
  levelOn(document: Pick<StoredDocument, 'folderId' | 'limited' | 'people'>): Level | undefined;
}

/** A plugin's sight: no limited folder (nor anything in one), no limited document. */
function pluginSight(world: World): Sight {
  const canSeeFolder = (id: string) => pathUp(world, id).every((folder) => !folder.limited);
  return {
    seesEverything: false,
    membershipId: null,
    canSeeFolder,
    levelIn: () => 'manage',
    levelOn: (document) =>
      !document.limited && (document.folderId === null || canSeeFolder(document.folderId))
        ? 'manage'
        : undefined,
  };
}

/** `caller`'s sight of `world`, now. */
export function sightOf(world: World, caller: Caller): Sight {
  if (caller.kind === 'plugin') return pluginSight(world);
  if (caller.through) {
    // Never more than the person, never more than the plugin.
    const person = sightOf(world, { ...caller, through: undefined });
    const plugin = pluginSight(world);
    return {
      seesEverything: false,
      membershipId: caller.membershipId,
      canSeeFolder: (id) => person.canSeeFolder(id) && plugin.canSeeFolder(id),
      levelIn: (id) => person.levelIn(id),
      levelOn: (document) =>
        plugin.levelOn(document) === undefined ? undefined : person.levelOn(document),
    };
  }
  const everything = seesEverything(caller.role);
  const canSeeFolder = (id: string) => personSeesFolder(world, caller, id);
  const levelIn = (id: string | null) => personLevelIn(world, caller, id);
  return {
    seesEverything: everything,
    membershipId: everything ? undefined : caller.membershipId,
    canSeeFolder,
    levelIn,
    levelOn: (document) => {
      if (everything) return 'manage';
      if (document.folderId !== null && !canSeeFolder(document.folderId)) return undefined;
      const inFolder = levelIn(document.folderId);
      if (!document.limited) return inFolder;
      const own = document.people.get(caller.membershipId);
      return own === undefined ? undefined : lowest(inFolder, own);
    },
  };
}

export const levelTooLow = () =>
  new Refusal('level_too_low', "Your level in this folder doesn't allow this.");

/** Refuses with `403 level_too_low` unless `sight`'s level in folder `id` includes `needed`. */
export function requireLevel(sight: Sight, id: string | null, needed: Level): void {
  if (!reaches(sight.levelIn(id), needed)) throw levelTooLow();
}

/**
 * Whether plugins may hear an event about `subject` now: one about a document is a no when it is
 * limited or sits in a folder hidden from plugins; one about a folder, when the folder is hidden
 * from plugins; any other event a yes. `undefined` for a document or folder that is gone.
 */
export function pluginsMaySee(
  world: World,
  subject: { readonly kind: string; readonly id: string },
): boolean | undefined {
  const seesFolder = (id: string) => pathUp(world, id).every((folder) => !folder.limited);
  if (subject.kind === 'document') {
    const document = world.documents.get(subject.id);
    if (!document) return undefined;
    return !document.limited && (document.folderId === null || seesFolder(document.folderId));
  }
  if (subject.kind === 'folder') {
    return world.folders.has(subject.id) ? seesFolder(subject.id) : undefined;
  }
  return true;
}
