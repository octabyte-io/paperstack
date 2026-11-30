import { isNull } from 'drizzle-orm';
import { memberships } from '../database/schema/index.js';

/**
 * The one condition "this membership is active" (not deactivated). Sign-in and the per-request
 * session lookup both use it, and so should any later "who may use this organization" query; the
 * team list doesn't, since it shows deactivated people too.
 */
export const membershipIsActive = isNull(memberships.deactivatedAt);
