import { eq } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { organizations } from '../database/schema/index.js';

/**
 * The organization's current name (one per install). An email reads it once and uses it as both
 * the sender name and in its text, so the two always agree.
 */
export async function readOrganizationName(
  database: Database,
  organizationId: string,
): Promise<string> {
  const [organization] = await database.db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  if (!organization) throw new Error('A membership points at no organization');
  return organization.name;
}
