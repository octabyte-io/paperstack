import { z } from 'zod';
import type { components } from '@/lib/api/schema.gen';

/** One person on the team as `GET /api/v1/memberships` lists them (`id` is their membership's). */
export type Membership = components['schemas']['MembershipSummary'];

/** A {@link Membership} as the api answers it, to check an answer really is one. */
export const MembershipRow = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'admin', 'member', 'viewer']),
  joinedAt: z.string(),
  lastSignedInAt: z.string().nullable(),
  deactivatedAt: z.string().nullable(),
}) satisfies z.ZodType<Membership>;

/** Whether `membership` is deactivated (its `deactivatedAt` is set). */
export const isDeactivated = <M extends Pick<Membership, 'deactivatedAt'>>(
  membership: M,
): membership is M & { deactivatedAt: string } => membership.deactivatedAt !== null;

/** An invite as `GET /api/v1/invites` lists it. */
export type Invite = components['schemas']['InviteSummary'];

/** The Team page's filter tabs. */
export type TeamFilter = 'all' | 'people' | 'invites' | 'deactivated';

/** One row of the Team list: a person, an invite, or the "+ Invite someone by email" row. */
export type TeamRow =
  | { kind: 'membership'; membership: Membership }
  | { kind: 'invite'; invite: Invite }
  | { kind: 'add' };

/**
 * The Team list's rows under `filter`, in one order: the people in the order they joined, then the
 * invites newest first (pending and expired alike, each as the api lists them), then always the
 * "+ Invite someone by email" row. All and People include deactivated people; Deactivated lists
 * only them, and no invites.
 */
export function teamRows(people: Membership[], invites: Invite[], filter: TeamFilter): TeamRow[] {
  const shownPeople =
    filter === 'invites' ? [] : filter === 'deactivated' ? people.filter(isDeactivated) : people;
  const shownInvites = filter === 'all' || filter === 'invites' ? invites : [];
  return [
    ...shownPeople.map((membership) => ({ kind: 'membership', membership }) as const),
    ...shownInvites.map((invite) => ({ kind: 'invite', invite }) as const),
    { kind: 'add' },
  ];
}
