import { z } from 'zod';
import { membershipRoles } from '../database/schema/index.js';
import { GivableRole } from '../memberships/memberships.schemas.js';
import { Password } from '../passwords/password-rules.js';

/** Creating an invite: the email to invite and the role they join as (Member when left out). */
export const CreateInviteInput = z.strictObject({
  /** Stored as typed after trimming; one invite per email, ignoring case. */
  email: z.string().trim().pipe(z.email().max(254)),
  role: GivableRole.default('member'),
});

export type CreateInviteInput = z.infer<typeof CreateInviteInput>;

/** An invite as the Team page lists it. Also the answer to creating one. */
export const InviteSummary = z
  .object({
    id: z.uuid(),
    email: z.string(),
    /** The role the person gets on accepting. */
    role: z.enum(membershipRoles),
    /** `expired` once its link's 7 days are over; it stays listed until cancelled. */
    status: z.enum(['pending', 'expired']),
    /** Who created the invite. */
    invitedBy: z.object({ id: z.uuid(), name: z.string() }),
    sentAt: z.iso.datetime(),
    /** When the live link stops working. */
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'InviteSummary' });

export type InviteSummary = z.infer<typeof InviteSummary>;

/**
 * The answer to creating an invite: the saved invite, and whether its email went. The invite is
 * saved whatever the email does; `delivery` says `not_set_up` when email isn't set up and `failed`
 * when the mail server didn't take it (share a link from Copy invite link instead).
 */
export const CreatedInvite = InviteSummary.extend({
  delivery: z.discriminatedUnion('sent', [
    z.object({ sent: z.literal(true) }),
    z.object({ sent: z.literal(false), reason: z.enum(['not_set_up', 'failed']) }),
  ]),
}).meta({ id: 'CreatedInvite' });

export type CreatedInvite = z.infer<typeof CreatedInvite>;

/** One page of the invites, newest first; `nextCursor` is `null` on the last page. */
export const InvitePage = z
  .object({
    items: z.array(InviteSummary),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'InvitePage' });

export type InvitePage = z.infer<typeof InvitePage>;

/** A new live link for an invite: the earlier one stops working. */
export const InviteLink = z
  .object({
    /** `<address>/invite#<token>`, on the address the request came in on. */
    link: z.url(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'InviteLink' });

export type InviteLink = z.infer<typeof InviteLink>;

/** An invite link's token: what follows `#` in the link. */
const Token = z.string().min(1).max(100);

/** Looking up an invite link. The token goes in the body, never the address. */
export const LookUpInviteInput = z.strictObject({ token: Token });

export type LookUpInviteInput = z.infer<typeof LookUpInviteInput>;

/** What an invite link's page shows before anyone joins. */
export const InviteLookup = z
  .object({
    organizationName: z.string(),
    /** The email as invited: the person signs in with it once they join. */
    email: z.string(),
    /** Who made the live link. */
    inviterName: z.string(),
  })
  .meta({ id: 'InviteLookup' });

export type InviteLookup = z.infer<typeof InviteLookup>;

/** Accepting an invite: the link's token, and the name and password the person chooses. */
export const AcceptInviteInput = z.strictObject({
  token: Token,
  name: z.string().trim().min(1).max(100),
  /** Must also not be the invite's email, checked once the invite is found. */
  password: Password,
});

export type AcceptInviteInput = z.infer<typeof AcceptInviteInput>;
