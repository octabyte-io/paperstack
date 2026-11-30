import { sql } from 'drizzle-orm';
import { organizations } from '../database/schema/index.js';

/**
 * A select field holding where the organization's current logo is fetched from,
 * `/api/v1/organization/logo/<logoId>`, or `null` when it has none. A new logo gets a new address,
 * so browsers may cache each one for good.
 */
export const logoUrl = sql<string | null>`${organizations.logoId}`.mapWith(
  (logoId: string) => `/api/v1/organization/logo/${logoId}`,
);
