import { z } from 'zod';
import { ExactTime, listCursor, PageLimit } from '../api-pattern/list-page.js';
import { membershipRoles } from '../database/schema/index.js';
import { actions } from '../roles/actions.js';
import { FolderLevel } from '../sight/folder-level.js';

/**
 * Signing in. Only presence and an absurd length are checked: the password rulebook is not
 * applied, so a password chosen under older rules keeps working.
 */
export const SignInInput = z.strictObject({
  email: z.string().trim().min(1).max(254),
  // A guard against hashing huge input, far above any password the rulebook accepts.
  password: z.string().min(1).max(1024),
});

/** Who is signed in, as what, and where: the answer to signing in and to `GET /api/v1/me`. */
export const SignedInAs = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    /** Whether the user is verified: proved the email address is theirs. Only ever the caller's own. */
    emailVerified: z.boolean(),
  }),
  /** The user's membership in the install's one organization. */
  membership: z.object({
    id: z.uuid(),
    organizationId: z.uuid(),
    /** Only to show the role's name: what the user may do is `can`. */
    role: z.enum(membershipRoles),
  }),
  /** The actions the user's role holds: what they may do. */
  can: z.array(z.enum(actions)),
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    /** Where the organization's logo is fetched from; `null` when it has none. */
    logoUrl: z.string().nullable(),
  }),
});

/**
 * A browser the caller is signed in on. `current` marks the asking one. `browser` and `os` are
 * names read from its user agent (no versions), `null` when they can't be read. `lastActiveAt` is
 * updated at most hourly.
 */
const SessionSummary = z
  .object({
    id: z.uuid(),
    current: z.boolean(),
    browser: z.string().nullable(),
    os: z.string().nullable(),
    ip: z.string().nullable(),
    signedInAt: z.iso.datetime(),
    lastActiveAt: z.iso.datetime(),
  })
  .meta({ id: 'SessionSummary' });

/** One page of the caller's sessions, the asking one first; `nextCursor` is `null` on the last page. */
export const SessionPage = z
  .object({
    items: z.array(SessionSummary),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'SessionPage' });

/**
 * Where a page of the sessions list ends. The asking session always leads page one; the others
 * follow by `last_seen_at`, then `created_at` (both newest first), then `id`. `after` is the last
 * other session sent, or `null` when page one held only the asking one.
 */
export const sessionCursor = listCursor(
  z.strictObject({
    after: z
      .strictObject({ lastActiveAt: ExactTime, signedInAt: ExactTime, id: z.uuid() })
      .nullable(),
  }),
);

/** The list's query: where to go on from (`cursor`, from the previous page) and how many rows to send. */
export const SessionListQuery = z.strictObject({
  cursor: sessionCursor.Cursor.optional(),
  limit: PageLimit,
});

export type SignInInput = z.infer<typeof SignInInput>;
export type SessionPage = z.infer<typeof SessionPage>;
export type SessionListQuery = z.infer<typeof SessionListQuery>;
export type SignedInAs = z.infer<typeof SignedInAs>;

/**
 * The answer to `GET /api/v1/me`: who is signed in, as with signing in, and `topLevel`, their level
 * at the top (no folder): the organization's Default level lowered by their role, Manage access for
 * the Owner and Admins.
 */
export const Me = SignedInAs.extend({ topLevel: FolderLevel });

export type Me = z.infer<typeof Me>;
