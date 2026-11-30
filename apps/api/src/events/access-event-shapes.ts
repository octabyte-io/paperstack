import { z } from 'zod';
import { folderLevels } from '../database/schema/index.js';
import { change, eventShape, exampleUserId, Id } from './event-shape-parts.js';

// The shapes of access events, oldest version first per name: who may see a folder or a document,
// one change at a time. They never hold the list of people, nor a name or an email.

/** A level on a folder's or a document's list; `null` when the person isn't on it. */
const Level = z.enum(folderLevels).nullable();

/** The changes made to one person, each naming them by user id with their level before and after. */
const personChanges = ['person_added', 'person_removed', 'level_changed'] as const;

/**
 * The data of an access change of one of `changes`: for a change to one person, their user id and
 * `level` as `{ from, to }` (`from` empty when added, `to` empty when removed); none for the rest.
 */
const accessChange = <Change extends string>(changes: readonly [Change, ...Change[]]) =>
  z
    .strictObject({
      change: z.enum(changes),
      userId: Id.optional(),
      level: change(Level).optional(),
    })
    .refine(
      ({ change: made, userId, level }) =>
        (personChanges as readonly string[]).includes(made)
          ? userId !== undefined && level !== undefined
          : userId === undefined && level === undefined,
      'Name the user id and level for a change to one person, and neither for the others.',
    );

export const accessEventShapes = {
  'folder.access_changed': [
    eventShape({
      subject: 'folder',
      meaning:
        "Who may see a folder changed: it was limited or opened, or one person's access to it was added, removed or changed.",
      data: accessChange(['limited', 'opened', ...personChanges]),
      example: {
        change: 'person_added',
        userId: exampleUserId,
        level: { from: null, to: 'edit' },
      },
    }),
  ],
  'document.access_changed': [
    eventShape({
      subject: 'document',
      meaning:
        "Who may see a document changed: it was limited or made to follow its folder again, or one person's access to it was added, removed or changed.",
      data: accessChange(['limited', 'followed', ...personChanges]),
      example: {
        change: 'level_changed',
        userId: exampleUserId,
        level: { from: 'view', to: 'edit' },
      },
    }),
  ],
} as const;
