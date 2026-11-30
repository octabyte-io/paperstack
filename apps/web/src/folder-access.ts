import { andList } from './and-list';
import type { FolderNode } from './folder-tree';
import {
  folderNotAvailableText,
  levelTooLowText,
  notAllowedText,
  Problem,
  troubleText,
} from './form-problem';
import { type FolderLevel, folderLevels, levelWords, reaches } from './levels';
import type { components } from '@/lib/api/schema.gen';
import type { Role } from '@/roles';

/** Who has access to a folder, as `GET /api/v1/folders/:id/access` answers it. */
export type FolderAccess = components['schemas']['FolderAccess'];

/** One person named on a folder: the user and their level. */
export type FolderPerson = components['schemas']['FolderPerson'];

/** Someone not named on a folder whose level there comes from the closest folder above naming them. */
export type PersonFromAbove = components['schemas']['PersonFromAbove'];

/**
 * A Member or Viewer who can see the folder a folder sits in, so could be named on it, with the
 * highest level their role lets them use.
 */
export type NameablePerson = components['schemas']['NameablePerson'];

/** Whether a role always sees everything: the Owner and Admins (the api's rule, as Sight has it). */
export const roleSeesEverything = (role: Role) => role === 'owner' || role === 'admin';

/** What each level adds, as its line in the level menu says it. */
const levelNotes: Record<FolderLevel, string> = {
  view: 'Open and preview documents.',
  download: 'Also download the files.',
  upload: 'Also add new documents.',
  edit: 'Also rename, change details, upload new versions and make subfolders.',
  delete: 'Also move documents out and send them to the trash.',
  manage: 'Also choose who has access and at which level.',
};

/** One choice of the level menu: the level, its words and note, and whether the role can reach it. */
export interface LevelChoice {
  level: FolderLevel;
  label: string;
  /** What it adds, or, when the role can't reach it, why not. */
  note: string;
  reachable: boolean;
}

/**
 * Every level, lowest first, for someone whose role lets them use up to `maxLevel` (not known:
 * every level reachable): the ones past it are greyed out with "A Viewer can't go past Can
 * download." (only a Viewer's role stops below Manage access).
 */
export function levelChoices(maxLevel: FolderLevel = 'manage'): LevelChoice[] {
  return folderLevels.map((level) =>
    reaches(maxLevel, level)
      ? { level, label: levelWords[level], note: levelNotes[level], reachable: true }
      : {
          level,
          label: levelWords[level],
          note: `A Viewer can't go past ${levelWords[maxLevel]}.`,
          reachable: false,
        },
  );
}

/**
 * The note on a row whose saved `level` is above `maxLevel`, the most the person's role allows
 * (after a role change), such as "role limits to Can download"; none when it doesn't limit it.
 */
export function roleLimit(
  level: FolderLevel,
  maxLevel: FolderLevel | undefined,
): string | undefined {
  if (maxLevel === undefined || reaches(maxLevel, level)) return undefined;
  return `role limits to ${levelWords[maxLevel]}`;
}

/** The most user `userId`'s role allows, when they see the folder above (everyone named does). */
export const maxLevelIn = (access: FolderAccess, userId: string): FolderLevel | undefined =>
  access.canBeNamed.find(({ user }) => user.id === userId)?.maxLevel;

/** "Ali Khan can view in HR now.": what a level given to someone lets them do there. */
export const levelLine = (person: string, level: FolderLevel, folder: string) =>
  `${person} ${levelWords[level].toLocaleLowerCase()} in ${folder} now.`;

/**
 * The first "Who can see it" option for `open`: "Everyone in the organization" at the top, "Everyone
 * who can see HR" in a folder inside HR, since a folder can never be more open than its parent.
 */
export function everyoneLabel(open: FolderNode): string {
  const parent = open.parent?.folder;
  return parent ? `Everyone who can see ${parent.name}` : 'Everyone in the organization';
}

/**
 * The line under "Who can see it" on an open folder, saying what everyone not named here or above
 * gets: "Everyone else: Can delete · default level". None on a limited folder, which only its
 * people with access see.
 */
export function everyoneElse(access: FolderAccess): string | undefined {
  if (access.limited) return undefined;
  return `Everyone else: ${levelWords[access.defaultLevel]} · default level`;
}

/**
 * What a row under "From folders above" says after the person's name: their level here and the
 * folder above it comes from, such as "Can view · from Clients".
 */
export const fromAboveNote = ({ level, folder }: PersonFromAbove) =>
  `${levelWords[level]} · from ${folder.name}`;

/**
 * The people the add line offers for `typed`, A to Z: those who can see the folder above (never the
 * Owner and Admins, who always have every level) who are active and not named here yet. What is
 * typed matches anywhere in the name, any case.
 */
export function peopleToAdd(access: FolderAccess, typed: string): NameablePerson[] {
  const named = new Set(access.people.map(({ user }) => user.id));
  const words = typed.trim().toLocaleLowerCase();
  return access.canBeNamed.filter(
    ({ user }) =>
      !user.deactivated && !named.has(user.id) && user.name.toLocaleLowerCase().includes(words),
  );
}

/** What the access strip on a limited folder's page says, and whose faces it shows. */
export interface AccessStrip {
  /** The whole sentence, such as "Only 5 people can see HR, plus the Owner and Admins". */
  sentence: string;
  /** The short line for phones, such as "5 people + Owner and Admins". */
  short: string;
  /** The people who can see it, in the list's order. */
  faces: FolderPerson['user'][];
}

/**
 * The access strip for a limited folder named `name` with `access`: how many people can see it
 * besides the Owner and Admins, who always can. Deactivated people stay on the list but can't sign
 * in, so they aren't counted; a folder naming nobody reads as only the Owner and Admins.
 */
export function accessStrip(access: FolderAccess, name: string): AccessStrip {
  const faces = access.people.filter(({ user }) => !user.deactivated).map(({ user }) => user);
  if (faces.length === 0)
    return {
      sentence: `Only the Owner and Admins can see ${name}`,
      short: 'Only Owner and Admins',
      faces,
    };
  const people = faces.length === 1 ? '1 person' : `${String(faces.length)} people`;
  return {
    sentence: `Only ${people} can see ${name}, plus the Owner and Admins`,
    short: `${people} + Owner and Admins`,
    faces,
  };
}

/** The first `most` of `faces` to show, and how many more there are ("+2"). */
export function facesShown<T>(faces: readonly T[], most: number): { shown: T[]; more: number } {
  return { shown: faces.slice(0, most), more: Math.max(0, faces.length - most) };
}

/** A change to who has access that may also take access away, inside or from the manager. */
export type AccessChange =
  | { kind: 'limit' }
  | { kind: 'remove'; user: FolderPerson['user'] }
  | { kind: 'level'; user: FolderPerson['user']; level: FolderLevel };

/**
 * What `change` also takes away inside the folder, one line per person, worded from `access.inner`
 * ("Nadia Rahman will also lose access to Payroll and Signed lease."): removing someone from a
 * limited folder takes them off every limited folder and limited document inside that names them
 * (from an open one they still see it, so nothing); limiting the folder takes off everyone named
 * inside who isn't on its own list. A level change takes nothing away inside. The Owner and Admins
 * are never listed, so never lose anything. No lines means nothing is lost, so there is nothing to
 * ask.
 */
export function alsoLosing(change: AccessChange, access: FolderAccess): string[] {
  if (change.kind === 'level' || (change.kind === 'remove' && !access.limited)) return [];
  const staying = new Set(access.people.map(({ user }) => user.id));
  const losing = new Map<string, { name: string; places: string[] }>();
  for (const inner of access.inner) {
    const place = 'folder' in inner ? inner.folder.name : inner.document.title;
    for (const { user } of inner.people) {
      const loses = change.kind === 'remove' ? user.id === change.user.id : !staying.has(user.id);
      if (!loses) continue;
      const lost = losing.get(user.id) ?? { name: user.name, places: [] };
      lost.places.push(place);
      losing.set(user.id, lost);
    }
  }
  return [...losing.values()].map(
    ({ name, places }) => `${name} will also lose access to ${andList(places)}.`,
  );
}

/** Who is changing a folder's access: their user id, and whether they are the Owner or an Admin. */
export interface Manager {
  userId: string;
  seesEverything: boolean;
}

/** The confirm before a manager takes their own Manage access away. */
export interface OwnLoss {
  question: string;
  line: string;
  confirm: string;
}

/**
 * The confirm before `change` takes Manage access on folder `folder` away from `me`, who manages it:
 * lowering themselves, removing themselves (unless the closest folder above naming them gives them
 * Manage access too; else only that folder's level or the Default level is left), or limiting the
 * folder without being named on it. None for the Owner and Admins, who always manage every folder,
 * or for any other change.
 */
export function ownManageLoss(
  change: AccessChange,
  access: FolderAccess,
  folder: string,
  me: Manager,
): OwnLoss | undefined {
  if (me.seesEverything) return undefined;
  const confirm =
    change.kind === 'limit'
      ? !access.people.some(({ user }) => user.id === me.userId) && 'Yes, limit it'
      : change.user.id === me.userId &&
        (change.kind === 'remove'
          ? !managesFromAbove(access, me) && 'Yes, remove me'
          : change.level !== 'manage' && 'Yes, change my level');
  if (!confirm) return undefined;
  return {
    question: `Stop managing “${folder}”?`,
    line: 'You will no longer be able to manage this folder. Only someone who manages it, the Owner or an Admin can give it back.',
    confirm,
  };
}

/** Whether the closest folder above naming `me` on the folder of `access` gives them Manage access. */
const managesFromAbove = (access: FolderAccess, me: Manager) =>
  access.people.find(({ user }) => user.id === me.userId)?.above?.level === 'manage';

/** What came of reading or changing who has access: the access after it, or why not. */
export type AccessOutcome =
  { kind: 'done'; access: FolderAccess } | { kind: 'failed'; why: string };

/**
 * Turns an answer about a folder's access (its status and body; status 0 when the api didn't
 * answer) into the access, or why not, worded for a toast: the api's own words for a person who
 * can't be added, "isn't available any more" for a folder that is gone.
 */
export function accessOutcome(status: number, body: unknown): AccessOutcome {
  if (status === 200) return { kind: 'done', access: body as FolderAccess };
  const problem = Problem.safeParse(body).data;
  switch (problem?.code) {
    case 'folder_not_found':
      return { kind: 'failed', why: folderNotAvailableText };
    case 'cannot_see_parent':
    case 'always_every_level':
    case 'user_deactivated':
      return { kind: 'failed', why: problem.detail };
    case 'user_not_found':
      return { kind: 'failed', why: "This person isn't on the team any more." };
    case 'not_allowed':
      return { kind: 'failed', why: notAllowedText };
    case 'level_too_low':
      return { kind: 'failed', why: levelTooLowText };
    default:
      return { kind: 'failed', why: troubleText(body) };
  }
}
