import { andList } from './and-list';
import { type LevelChoice, levelChoices, type Manager } from './folder-access';
import { documentNotAvailableText, Problem, refusedTexts, troubleText } from './form-problem';
import { type FolderLevel, levelVerbs, levelWords, reaches } from './levels';
import type { components } from '@/lib/api/schema.gen';

/** Who has access to a single document, as `GET /api/v1/documents/:id/access` answers it. */
export type AccessOnDocument = components['schemas']['DocumentAccess'];

/** One person named on a limited document, at their level on it now and as saved. */
export type DocumentPerson = components['schemas']['DocumentPerson'];

/** Someone to name on a document at a level: what a limit draft holds and a limit call sends. */
export type PersonAtLevel = Pick<DocumentPerson, 'user' | 'level'>;

/**
 * A Member or Viewer who can see the document's folder (everyone at the top), with the most they
 * may get on the document and whether the folder or their role sets it.
 */
export type FolderSeer = components['schemas']['FolderSeer'];

/** Someone named or nameable on a document. */
export type DocumentUser = DocumentPerson['user'];

/** A level as one word or two, for "Contracts gives Lena View". */
const levelName = (level: FolderLevel) => {
  const verb = levelVerbs[level];
  return verb.charAt(0).toUpperCase() + verb.slice(1);
};

/**
 * The line of a document that follows its folder named `folderName` (`null` at the top): "Follows folder Contracts", or "Follows
 * everyone in the organization" at the top, where everyone gets the Default level.
 */
export const followsLine = (folderName: string | null) =>
  folderName === null ? 'Follows everyone in the organization' : `Follows folder ${folderName}`;

/** The button that has a limited document follow its folder again: "Follow Contracts again". */
export const followAgainLabel = (folderName: string | null) =>
  `Follow ${folderName ?? 'everyone'} again`;

/** The people "+ Add" offers: the folder's active people whose ids aren't in `named`. */
export const peopleToOffer = (access: AccessOnDocument, named: readonly string[]): FolderSeer[] =>
  access.folder.people.filter(({ user }) => !user.deactivated && !named.includes(user.id));

/** The names of the document's folder's active people whose ids aren't in `kept`, A to Z. */
const activeOutside = (access: AccessOnDocument, kept: readonly string[]): string[] =>
  peopleToOffer(access, kept).map(({ user }) => user.name);

/**
 * Who limiting document `title` to the people with ids `starting` takes access from: "Ali Khan
 * and Lena Brandt will lose access to Salary agreement.pdf." (the folder's active people left
 * off; the Owner and Admins are never among them). None when nobody loses access.
 */
export function losingLine(
  access: AccessOnDocument,
  starting: readonly string[],
  title: string,
): string | undefined {
  const losing = activeOutside(access, starting);
  return losing.length === 0 ? undefined : `${andList(losing)} will lose access to ${title}.`;
}

/**
 * Who following the folder again gives access back to: the folder's active people not on the
 * document now, as "Ali Khan will get access back.".
 */
export function gettingBackLine(access: AccessOnDocument): string {
  const back = activeOutside(
    access,
    access.people.map(({ user }) => user.id),
  );
  return back.length === 0
    ? 'Nobody else gets access back.'
    : `${andList(back)} will get access back.`;
}

/** The most user `userId` may get on the document, as the folder and their role allow. */
export const seerOf = (access: AccessOnDocument, userId: string): FolderSeer | undefined =>
  access.folder.people.find(({ user }) => user.id === userId);

/**
 * Every level for `person` on a document of `access`, lowest first; those past the most they may
 * get are greyed with why: "Contracts gives Lena View" (the folder, or "The default level" at the
 * top), or "Jonas is a Viewer" when their role sets it.
 */
export function documentLevelChoices(
  person: FolderSeer,
  access: Pick<AccessOnDocument, 'folder'>,
): LevelChoice[] {
  const first = person.user.name.split(' ')[0] ?? person.user.name;
  const why =
    person.limitedBy === 'role'
      ? `${first} is a Viewer`
      : `${access.folder.name ?? 'The default level'} gives ${first} ${levelName(person.maxLevel)}`;
  return levelChoices().map((choice) =>
    reaches(person.maxLevel, choice.level) ? choice : { ...choice, note: why, reachable: false },
  );
}

/**
 * Who limiting starts with for `me` at `level` on the document: nobody for the Owner and Admins,
 * who always see it; only `me` for anyone else, who would lose it at once otherwise.
 */
export function startingPeople(
  access: AccessOnDocument,
  me: Manager,
  level: FolderLevel,
): PersonAtLevel[] {
  const mine = me.seesEverything ? undefined : seerOf(access, me.userId);
  return mine ? [{ user: mine.user, level }] : [];
}

/**
 * What someone without Manage access on a document is told: whether it follows its folder or is
 * limited, and their own level on it, never who else is named.
 */
export function readOnlyLines(document: {
  limited: boolean;
  level: FolderLevel;
  folder: { name: string } | null;
}): [string, string] {
  const rule = document.limited
    ? 'Limited to chosen people'
    : followsLine(document.folder?.name ?? null);
  return [rule, `You ${levelWords[document.level].toLocaleLowerCase()}.`];
}

/** A change to a document's access that may lock its manager out. */
export type DocumentAccessChange =
  | { kind: 'limit'; starting: readonly string[] }
  | { kind: 'remove'; userId: string }
  | { kind: 'level'; userId: string; level: FolderLevel };

/** The confirm before a manager locks themselves out of a document. */
export interface OwnDocumentLoss {
  question: string;
  line: string;
  confirm: string;
}

const givesBack = 'Only someone who manages it, the Owner or an Admin can give it back.';

/**
 * The confirm before `change` locks `me` out of document `title`: limiting it without naming
 * themselves or removing themselves (they stop seeing it), or lowering themselves below Manage
 * access (they stop managing it). None for the Owner and Admins, who always have access.
 */
export function ownDocumentLoss(
  change: DocumentAccessChange,
  me: Manager,
  title: string,
): OwnDocumentLoss | undefined {
  if (me.seesEverything) return undefined;
  const sight = (confirm: string) => ({
    question: `Lose access to “${title}”?`,
    line: `You won't see this document any more. ${givesBack}`,
    confirm,
  });
  switch (change.kind) {
    case 'limit':
      return change.starting.includes(me.userId) ? undefined : sight('Yes, limit it');
    case 'remove':
      return change.userId === me.userId ? sight('Yes, remove me') : undefined;
    case 'level':
      return change.userId !== me.userId || change.level === 'manage'
        ? undefined
        : {
            question: `Stop managing “${title}”?`,
            line: `You won't be able to choose who has access to it any more. ${givesBack}`,
            confirm: 'Yes, change my level',
          };
  }
}

/** What came of reading or changing a document's access: the access after it, or why not. */
export type DocumentAccessOutcome =
  { kind: 'done'; access: AccessOnDocument } | { kind: 'failed'; why: string };

const refused = new Map<string, string>([
  ...refusedTexts,
  ['document_not_found', `${documentNotAvailableText} any more.`],
  ['user_not_found', "This person isn't on the team any more."],
]);

/** The refusals whose own words (naming the person) are what the toast says. */
const inApiWords = new Set([
  'not_in_folder',
  'level_above_folder',
  'always_every_level',
  'user_deactivated',
  'document_not_limited',
]);

/**
 * Turns an answer about a document's access (its status and body; status 0 when the api didn't
 * answer) into the access, or why not, worded for a toast.
 */
export function documentAccessOutcome(status: number, body: unknown): DocumentAccessOutcome {
  if (status === 200) return { kind: 'done', access: body as AccessOnDocument };
  const problem = Problem.safeParse(body).data;
  if (problem && inApiWords.has(problem.code)) return { kind: 'failed', why: problem.detail };
  const why = problem && refused.get(problem.code);
  return { kind: 'failed', why: why ?? troubleText(body) };
}

/** The user ids of `people`. */
export const idsOf = (people: readonly { user: DocumentUser }[]) =>
  people.map(({ user }) => user.id);

/**
 * Who an Undo of following the folder again names: the people `before` named, each at their saved
 * level (which the api caps by the folder on every check), so they get back exactly what they had;
 * anyone who can't see the folder any more by `now` is left out, since the api would refuse the
 * whole list for them.
 */
export const restoredPeople = (
  before: readonly DocumentPerson[],
  now: AccessOnDocument,
): PersonAtLevel[] => {
  const seeing = new Set(idsOf(now.folder.people));
  return before
    .filter(({ user }) => seeing.has(user.id))
    .map(({ user, savedLevel }) => ({ user, level: savedLevel }));
};
