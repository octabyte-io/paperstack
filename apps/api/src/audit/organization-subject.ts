import { eq } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { organizations } from '../database/schema/index.js';

/**
 * An organization as an entry's subject, named as it is now: what the starters of organization-wide
 * bulk work (emptying the trash, its clean-up, bulk tagging) point at.
 */
export async function organizationSubject(
  tx: Queryable,
  organizationId: string,
): Promise<{ kind: 'organization'; id: string; name: string }> {
  const [organization] = await tx
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return { kind: 'organization', id: organizationId, name: organization?.name ?? '' };
}
