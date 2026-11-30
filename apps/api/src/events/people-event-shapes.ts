import { z } from 'zod';
import { membershipRoles } from '../database/schema/index.js';
import { changesOf, eventShape, exampleUserId, Id } from './event-shape-parts.js';

// The shapes of invite and membership events, oldest version first per name: enough for a script
// to track pending invites and the team list. An invite event never holds the email, the link or
// its token, nor the role it was made with; people events point at the membership and name the
// user only by id. An invite running out writes no entry, so sends nothing.

const Role = z.enum(membershipRoles);

const exampleInviteId = '0193a6f2-4e1c-7b2d-9a3f-1c5e7a9b2d40';

export const peopleEventShapes = {
  'invite.created': [
    eventShape({
      subject: 'invite',
      meaning: 'Someone was invited to join the organization.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'invite.renewed': [
    eventShape({
      subject: 'invite',
      meaning:
        'An invite got a new link that works for another 7 days, emailed when emailSent is true or made to copy when false, and its earlier link stopped working.',
      data: z.strictObject({ emailSent: z.boolean() }),
      example: { emailSent: true },
    }),
  ],
  'invite.cancelled': [
    eventShape({
      subject: 'invite',
      meaning: 'An invite was cancelled, so its link stopped working.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'membership.created': [
    eventShape({
      subject: 'membership',
      meaning: 'Someone accepted an invite and joined the organization with the role it gave them.',
      data: z.strictObject({ userId: Id, role: Role, inviteId: Id }),
      example: {
        userId: exampleUserId,
        role: 'member',
        inviteId: exampleInviteId,
      },
    }),
    // Version 2 drops the role, as a created event carries no starting values: read the membership.
    eventShape({
      subject: 'membership',
      meaning: 'Someone accepted an invite and joined the organization.',
      data: z.strictObject({ userId: Id, inviteId: Id }),
      example: { userId: exampleUserId, inviteId: exampleInviteId },
    }),
  ],
  'membership.updated': [
    eventShape({
      subject: 'membership',
      meaning: "A membership's role was changed.",
      data: z.strictObject({ userId: Id, changes: changesOf({ role: Role }) }),
      example: { userId: exampleUserId, changes: { role: { from: 'member', to: 'admin' } } },
    }),
  ],
  'membership.deactivated': [
    eventShape({
      subject: 'membership',
      meaning:
        'A membership was deactivated, so its user can no longer use the organization, while they stay on every folder and document they are named on.',
      data: z.strictObject({ userId: Id }),
      example: { userId: exampleUserId },
    }),
  ],
  'membership.reactivated': [
    eventShape({
      subject: 'membership',
      meaning:
        'A deactivated membership was reactivated, so its user may use the organization again.',
      data: z.strictObject({ userId: Id }),
      example: { userId: exampleUserId },
    }),
  ],
} as const;
