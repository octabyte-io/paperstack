import { z } from 'zod';
import { UserRef } from '../documents/user-ref.js';
import { DefaultLevel, FolderLevel } from '../sight/folder-level.js';

/** One of a folder's people with access: the user, and their level there. */
const FolderPerson = z
  .object({
    /**
     * Says whether their membership is deactivated: they stay on the list, and get back in when
     * reactivated.
     */
    user: UserRef,
    level: FolderLevel,
  })
  .meta({ id: 'FolderPerson' });

/** A folder, by id and name. */
const FolderRef = z.object({ id: z.uuid(), name: z.string() });

/** The closest folder above the one read that names someone, and the level it gives them. */
const LevelAbove = z
  .object({
    level: FolderLevel,
    folder: FolderRef,
  })
  .meta({ id: 'LevelAbove' });

/**
 * One of the read folder's own people with access. `above`, when a folder higher up names them too,
 * is what they would get here once taken off this folder; without it they would get the Default
 * level.
 */
const NamedPerson = FolderPerson.extend({ above: LevelAbove.optional() }).meta({
  id: 'NamedPerson',
});

/**
 * Someone not named on the folder read whose level there comes from the closest folder higher up
 * that names them: the user, that level (as saved: their role still caps it) and that folder.
 */
const PersonFromAbove = FolderPerson.extend({ folder: FolderRef }).meta({ id: 'PersonFromAbove' });

/**
 * A Member or Viewer who can see the folder the one read sits in (everyone at the top), so could be
 * named on it, with the highest level their role lets them use there.
 */
const NameablePerson = z
  .object({
    /** Says whether their membership is deactivated: they can't be named until reactivated. */
    user: UserRef,
    /** A level named or got here is used only up to this one: Can download for a Viewer. */
    maxLevel: FolderLevel,
  })
  .meta({ id: 'NameablePerson' });

/** A limited folder inside the one read, with its people with access, A to Z. */
const InnerFolderAccess = z
  .object({
    folder: FolderRef,
    people: z.array(FolderPerson),
  })
  .meta({ id: 'InnerFolderAccess' });

/**
 * A limited document in the folder read or inside it, by id and title, with its people with access
 * (each at the level saved on the document), A to Z.
 */
const InnerDocumentAccess = z
  .object({
    document: z.object({ id: z.uuid(), title: z.string() }),
    people: z.array(FolderPerson),
  })
  .meta({ id: 'InnerDocumentAccess' });

/**
 * Who has access to a folder: whether it is limited (only its people with access, plus the Owner
 * and Admins, see it) and its people with access, A to Z, each at their own level there (an open
 * folder may name people too, to give them a level of their own). A limited folder may name nobody.
 * The Owner and Admins always see everything and hold every level, so they are never listed.
 * `inner` holds the limited folders inside it (at any depth) that the reader can see, parents
 * first, side by side A to Z, then the limited documents in use in it or inside them that the
 * reader can see, A to Z by title, so a change can say who else loses access where (removing
 * someone from a folder removes them from every folder and limited document inside it). `canBeNamed` lists, A to Z, the Members
 * and Viewers who can see the folder it sits in, named here or not: who may be named, and the most
 * each one's role allows. `defaultLevel` is what everyone not named here or above gets. `fromAbove`
 * lists, A to Z, the people not named here whose level here comes from a folder higher up (the
 * closest naming them), and who can see it.
 */
export const FolderAccess = z
  .object({
    limited: z.boolean(),
    people: z.array(NamedPerson),
    inner: z.array(z.union([InnerFolderAccess, InnerDocumentAccess])),
    canBeNamed: z.array(NameablePerson),
    defaultLevel: DefaultLevel,
    fromAbove: z.array(PersonFromAbove),
  })
  .meta({ id: 'FolderAccess' });

export type FolderAccess = z.infer<typeof FolderAccess>;

/** Limits a folder (`true`) or opens it to everyone who can see the folder it sits in (`false`). */
export const LimitedInput = z.strictObject({ limited: z.boolean() });

export type LimitedInput = z.infer<typeof LimitedInput>;

/**
 * Names someone on a folder at a level, or changes their level there. Any level can be saved, even
 * one above the person's role: their role caps it on every request.
 */
export const PersonLevelInput = z.strictObject({ level: FolderLevel });

export type PersonLevelInput = z.infer<typeof PersonLevelInput>;
