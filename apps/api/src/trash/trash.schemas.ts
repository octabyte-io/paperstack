import { z } from 'zod';
import { UserRef } from '../documents/user-ref.js';
import { ExactTime, listCursor, PageLimit } from '../api-pattern/list-page.js';

/** A document in the trash, with who moved it there, when, and when it is deleted for good. */
export const TrashedDocument = z
  .object({
    id: z.uuid(),
    title: z.string(),
    fileName: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    deletedAt: z.iso.datetime(),
    deletedBy: UserRef,
    /** When the daily sweep deletes it for good, unless it is restored first. */
    deletedForGoodAt: z.iso.datetime(),
    /**
     * Whether it is left to the Owner and Admins: it sat in a folder some people couldn't see when
     * that folder was deleted. Only they see it, and restoring puts it at the top, where everyone
     * in the organization can see it.
     */
    leftToOwnerAndAdmins: z.boolean(),
    /** Whether it is limited to chosen people rather than following its folder. */
    limited: z.boolean(),
    /**
     * On a limited document left to the Owner and Admins (only they see it), the people named on
     * it, A to Z: besides the Owner and Admins, the only ones who see it once restored to the top.
     * `null` on every other document, whose list only its managers may read.
     */
    peopleWithAccess: z.array(UserRef).nullable(),
  })
  .meta({ id: 'TrashedDocument' });

export type TrashedDocument = z.infer<typeof TrashedDocument>;

/** One page of the trash, newest-trashed first; `nextCursor` is `null` on the last page. */
export const TrashPage = z
  .object({
    items: z.array(TrashedDocument),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'TrashPage' });

export type TrashPage = z.infer<typeof TrashPage>;

/** Where a page of the trash ends: the last row's trash time (exactly) and `id`. */
export const trashCursor = listCursor(z.strictObject({ deletedAt: ExactTime, id: z.uuid() }));

/** The trash list's query: where to go on from (`cursor`, from the previous page) and how many rows to send. */
export const TrashListQuery = z.strictObject({
  cursor: trashCursor.Cursor.optional(),
  limit: PageLimit,
});

export type TrashListQuery = z.infer<typeof TrashListQuery>;
