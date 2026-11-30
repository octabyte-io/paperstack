import { z } from 'zod';
import { ListQuery } from '../api-pattern/list-page.js';
import { atMost, oneLine, spacesTrimmed } from '../api-pattern/text-length.js';
import { accessTokenNameMaxLength, membershipRoles } from '../database/schema/index.js';
import { scopes } from '../roles/scopes.js';

/** What an access token may be used for: one of the nine scopes. */
export const AccessTokenScope = z.enum(scopes).meta({ id: 'AccessTokenScope' });

/**
 * One access token as its lists show it; never the token itself or its hash. `hint` is its last 4
 * characters, shown as `pst_…a1b2`. `lastUsed*` stay `null` until a script first uses it. A token
 * is `working` until it is revoked or expires; then it has ended for good.
 */
export const AccessToken = z
  .object({
    id: z.uuid(),
    name: z.string(),
    hint: z.string(),
    scopes: z.array(AccessTokenScope),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    lastUsedIp: z.string().nullable(),
    /** The program that last used it, read from its user agent, such as `curl`. */
    lastUsedProgram: z.string().nullable(),
    status: z.enum(['working', 'expired', 'revoked']),
    revokedAt: z.iso.datetime().nullable(),
    /** Who revoked it, named as they were then. */
    revokedBy: z.object({ name: z.string(), role: z.enum(membershipRoles) }).nullable(),
  })
  .meta({ id: 'AccessToken' });

export type AccessToken = z.infer<typeof AccessToken>;

/** One page of the caller's own tokens, newest made first; `nextCursor` is `null` on the last page. */
export const AccessTokenPage = z
  .object({ items: z.array(AccessToken), nextCursor: z.string().nullable() })
  .meta({ id: 'AccessTokenPage' });

export type AccessTokenPage = z.infer<typeof AccessTokenPage>;

/** A token just made: as its lists show it, plus the token itself, answered this once only. */
export const NewAccessToken = AccessToken.extend({ token: z.string() }).meta({
  id: 'NewAccessToken',
});

export type NewAccessToken = z.infer<typeof NewAccessToken>;

/** A token's name: spaces trimmed at both ends, then 1 to 100 characters on one line. */
const AccessTokenName = spacesTrimmed
  .pipe(oneLine)
  .pipe(z.string().min(1, "Name can't be empty."))
  .pipe(atMost(accessTokenNameMaxLength));

/**
 * Renaming an access token: only its `name`, by the same rules as making one. Its scopes and expiry
 * never change once it is made.
 */
export const RenameAccessTokenInput = z.strictObject({ name: AccessTokenName });

export type RenameAccessTokenInput = z.infer<typeof RenameAccessTokenInput>;

/** How many days a token may last, short of a date of its own. */
const expiryDays = [7, 30, 60, 90, 365] as const;

/**
 * Making an access token. `name`: spaces trimmed at both ends, then 1 to 100 characters on one
 * line. `scopes`: at least one, each once, each one the caller's role may pick. `expiry`: a number
 * of days, or a date (`until`) in the future and at most 365 days away; there is no "never".
 * `currentPassword`: the caller's password, typed again.
 */
export const MakeAccessTokenInput = z.strictObject({
  name: AccessTokenName,
  scopes: z
    .array(AccessTokenScope)
    .min(1, 'Pick at least one scope.')
    .refine((picked) => new Set(picked).size === picked.length, 'Pick each scope only once.'),
  expiry: z.union([
    z.strictObject({ days: z.literal(expiryDays) }),
    z.strictObject({ until: z.iso.datetime({ offset: true }) }),
  ]),
  // Like sign-in, only presence and an absurd length.
  currentPassword: z.string().min(1).max(1024),
});

export type MakeAccessTokenInput = z.infer<typeof MakeAccessTokenInput>;

/**
 * One access token as Owners and Admins see it in the organization's list: as its own lists show
 * it, plus whose it is (their membership, name and email). Never the token itself or its hash.
 */
const OrganizationAccessToken = AccessToken.extend({
  person: z.object({ membershipId: z.uuid(), name: z.string(), email: z.string() }),
}).meta({ id: 'OrganizationAccessToken' });

/** One page of every token in the organization, newest made first; `nextCursor` `null` on the last. */
export const OrganizationAccessTokenPage = z
  .object({ items: z.array(OrganizationAccessToken), nextCursor: z.string().nullable() })
  .meta({ id: 'OrganizationAccessTokenPage' });

export type OrganizationAccessTokenPage = z.infer<typeof OrganizationAccessTokenPage>;

/** The organization's token list: a page of it, only one person's tokens when `person` is given. */
export const OrganizationAccessTokensQuery = ListQuery.extend({
  /** A membership id: lists only that person's tokens. */
  person: z.uuid().optional(),
});

export type OrganizationAccessTokensQuery = z.infer<typeof OrganizationAccessTokensQuery>;

/**
 * Whose tokens to revoke all of: a membership id. Any other value is not found, like an unknown
 * one, so membership ids can't be probed; the service checks the format.
 */
export const RevokeAllAccessTokensQuery = z.strictObject({ person: z.string() });

export type RevokeAllAccessTokensQuery = z.infer<typeof RevokeAllAccessTokensQuery>;
