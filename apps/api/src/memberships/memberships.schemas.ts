import { z } from 'zod';
import { membershipRoles } from '../database/schema/index.js';

/** A membership's id as a path carries it; any other value is not found, so ids can't be probed. */
export const MembershipId = z.uuid();

/** A membership as the Team page lists it: the membership and its user. */
export const MembershipSummary = z
  .object({
    /** The membership's id. */
    id: z.uuid(),
    userId: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: z.enum(membershipRoles),
    /** When the membership was made. */
    joinedAt: z.iso.datetime(),
    /** The user's last successful sign-in; `null` if they never signed in. */
    lastSignedInAt: z.iso.datetime().nullable(),
    /** When the membership was deactivated; `null` while it is active. */
    deactivatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'MembershipSummary' });

export type MembershipSummary = z.infer<typeof MembershipSummary>;

/** One page of the people on the team, oldest joined first; `nextCursor` is `null` on the last page. */
export const MembershipPage = z
  .object({
    items: z.array(MembershipSummary),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'MembershipPage' });

export type MembershipPage = z.infer<typeof MembershipPage>;

/** A role that can be given (when inviting or changing a role): never Owner, which can't be handed out. */
export const GivableRole = z.enum(membershipRoles).exclude(['owner']);

/** Changing a membership's role: Admin, Member or Viewer. */
export const ChangeRoleInput = z.strictObject({ role: GivableRole });

export type ChangeRoleInput = z.infer<typeof ChangeRoleInput>;

/** A membership's role after a change. */
export const RoleChange = z
  .object({
    /** The membership's id. */
    id: z.uuid(),
    role: z.enum(membershipRoles),
  })
  .meta({ id: 'RoleChange' });

export type RoleChange = z.infer<typeof RoleChange>;
