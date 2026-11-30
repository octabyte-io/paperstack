import { z } from 'zod';
import { listCursor, PageLimit } from '../api-pattern/list-page.js';
import { atMost, squeezed } from '../api-pattern/text-length.js';
import { userNameMaxLength } from '../database/schema/index.js';

/**
 * A user as the user list shows them to every role: their id, name, email and whether their
 * membership is deactivated (the `UserRef` marker), never role. Every role sees the email: search
 * already shows teammates' emails to anyone who can search (guesses, and choices between people of
 * one name), and search words name people by email (`by:sara@example.com`).
 */
const ListedUser = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    /** Whether their membership in the organization is deactivated; only with `deactivated=include`. */
    deactivated: z.boolean(),
  })
  .meta({ id: 'ListedUser' });

/** One page of the organization's users (active only by default), A to Z; `nextCursor` is `null` on the last page. */
export const UserPage = z
  .object({
    items: z.array(ListedUser),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'UserPage' });

export type UserPage = z.infer<typeof UserPage>;

/** Where a page of the user list ends: the last user's name in lower case, and their `id`. */
export const userCursor = listCursor(z.strictObject({ name: z.string(), id: z.uuid() }));

/**
 * The user list's query: the text names must contain ignoring case (`q`; blank lists every user),
 * whether deactivated users are added (`deactivated=include`; active users only without it), where
 * to go on from (`cursor`, from the previous page) and how many rows to send.
 */
export const UserListQuery = z.strictObject({
  q: squeezed.pipe(atMost(userNameMaxLength)).optional(),
  deactivated: z.literal('include').optional().meta({
    description:
      '`include` adds users whose membership is deactivated; leave it out for active users only.',
  }),
  cursor: userCursor.Cursor.optional(),
  limit: PageLimit,
});

export type UserListQuery = z.infer<typeof UserListQuery>;
