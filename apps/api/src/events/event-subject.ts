import { and, eq } from 'drizzle-orm';
import type { SubjectKind } from '../audit/activities.js';
import type { Queryable } from '../database/database.js';
import { memberships } from '../database/schema/index.js';
import type { EventSubjectKind } from './event-subject-kinds.js';

/**
 * The subject of the event an entry about `subject` sends, in `organizationId`: the same thing for
 * every kind both lists share; for a person (a user), their membership in that organization.
 * Throws for an access token, which sends no events, and for a person with no membership there.
 */
export async function eventSubjectOf(
  db: Queryable,
  organizationId: string,
  subject: { kind: SubjectKind; id: string },
): Promise<{ kind: EventSubjectKind; id: string }> {
  switch (subject.kind) {
    case 'person': {
      const [membership] = await db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(eq(memberships.userId, subject.id), eq(memberships.organizationId, organizationId)),
        );
      if (!membership) throw new Error(`The person ${subject.id} has no membership to send about`);
      return { kind: 'membership', id: membership.id };
    }
    case 'access_token':
      throw new Error('An access token is never the subject of an event');
    default:
      return { kind: subject.kind, id: subject.id };
  }
}
