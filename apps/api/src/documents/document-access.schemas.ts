import { z } from 'zod';
import { FolderLevel } from '../sight/folder-level.js';
import { UserRef } from './user-ref.js';

/** One of a limited document's people with access: the user, and their level on it now and saved. */
const DocumentPerson = z
  .object({
    /**
     * Says whether their membership is deactivated: they stay on the list, and get back in when
     * reactivated.
     */
    user: UserRef,
    /**
     * Their level on the document as it applies now: the level it names them with, lowered by
     * their level in its folder and their role.
     */
    level: FolderLevel,
    /**
     * The level the document names them with, as saved: above `level` when their folder level or
     * role lowers it. Sending it back (as an Undo does) puts them back exactly as they were.
     */
    savedLevel: FolderLevel,
  })
  .meta({ id: 'DocumentPerson' });

/**
 * A Member or Viewer who can see the document's folder (everyone at the top), so could be named on
 * the document, with the highest level they may get on it.
 */
const FolderSeer = z
  .object({
    /** Says whether their membership is deactivated: they can't be named until reactivated. */
    user: UserRef,
    /** The highest level they may get on the document: what the folder gives them, capped by role. */
    maxLevel: FolderLevel,
    /**
     * What sets `maxLevel`: their level in the folder (`folder`, the Default level at the top),
     * or their role, when the folder would give them more than it allows (`role`).
     */
    limitedBy: z.enum(['folder', 'role']),
  })
  .meta({ id: 'FolderSeer' });

/** The document's folder, and who can see it. */
const DocumentFolderAccess = z
  .object({
    /** The folder's id; `null` at the top. */
    id: z.uuid().nullable(),
    /** The folder's name; `null` at the top. */
    name: z.string().nullable(),
    /**
     * Its Members and Viewers who can see it, A to Z (the whole organization at the top), named
     * on the document or not.
     */
    people: z.array(FolderSeer),
    /** How many active Owners and Admins there are: they always have access, and aren't listed. */
    ownerAndAdmins: z.number().int().nonnegative(),
  })
  .meta({ id: 'DocumentFolderAccess' });

/**
 * Who has access to a document (see the ADR on a document's access only narrowing its folder's):
 * whether it is limited (only its people with access, plus the Owner and Admins, see it), its
 * people with access A to Z (none while it follows its folder; a limited document may name nobody;
 * someone who can no longer see its folder is left out), and its folder with who can see it there.
 * The Owner and Admins always see everything and hold every level, so they are never listed.
 */
export const DocumentAccess = z
  .object({
    limited: z.boolean(),
    people: z.array(DocumentPerson),
    folder: DocumentFolderAccess,
  })
  .meta({ id: 'DocumentAccess' });

export type DocumentAccess = z.infer<typeof DocumentAccess>;

/** Names someone on a limited document at a level, or changes their level there. */
export const DocumentPersonInput = z.strictObject({ level: FolderLevel });

export type DocumentPersonInput = z.infer<typeof DocumentPersonInput>;

/** One of the people a document starts with when limited: a user and their level on it. */
const StartingPerson = z.strictObject({ userId: z.string(), level: FolderLevel });

/**
 * Limits a document (`true`) to `people`, each checked as when named one at a time (none when
 * left out), or has it follow its folder again (`false`), which deletes its list, so `people`
 * can't be sent with it.
 */
export const DocumentLimitedInput = z
  .strictObject({ limited: z.boolean(), people: z.array(StartingPerson).optional() })
  .superRefine(({ limited, people }, context) => {
    if (people === undefined) return;
    if (!limited) {
      context.addIssue({
        code: 'custom',
        path: ['people'],
        message: 'Only a document being limited takes people.',
      });
    } else if (new Set(people.map(({ userId }) => userId)).size !== people.length) {
      context.addIssue({ code: 'custom', path: ['people'], message: 'Name each person once.' });
    }
  });

export type DocumentLimitedInput = z.infer<typeof DocumentLimitedInput>;
