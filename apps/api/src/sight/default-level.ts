import { eq } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { type DefaultLevel, organizations } from '../database/schema/index.js';

/** Organization `organizationId`'s Default level, read through `db`. */
export async function defaultLevelOf(db: Queryable, organizationId: string): Promise<DefaultLevel> {
  const [organization] = await db
    .select({ defaultLevel: organizations.defaultLevel })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  if (!organization) throw new Error('A membership points at no organization');
  return organization.defaultLevel;
}
