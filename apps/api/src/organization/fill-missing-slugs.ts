import { eq, isNotNull, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { organizations } from '../database/schema/index.js';
import { randomSlug, slugFromName } from './slug.js';

/**
 * Gives every organization made before slugs existed a slug from its name, the same way setup
 * does. A slug another organization already has is swapped for a random one, so boot never fails
 * on a clash. Run once migrations are done, while still holding the migration lock.
 */
export async function fillMissingSlugs(db: NodePgDatabase): Promise<void> {
  const missing = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(isNull(organizations.slug));
  if (missing.length === 0) return;
  const named = await db
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(isNotNull(organizations.slug));
  const taken = new Set(named.map((row) => row.slug));
  for (const organization of missing) {
    let slug = slugFromName(organization.name);
    while (taken.has(slug)) slug = randomSlug();
    taken.add(slug);
    await db.update(organizations).set({ slug }).where(eq(organizations.id, organization.id));
  }
}
