import { sql } from 'drizzle-orm';
import { memberships, users } from '../database/schema/index.js';

/**
 * The signed-in user and their membership, read alike at sign-in and for each guarded request,
 * whether it brings a session or an access token.
 */
export const signedInColumns = {
  user: {
    id: users.id,
    name: users.name,
    email: users.email,
    emailVerified: sql<boolean>`${users.verifiedAt} is not null`,
  },
  membership: {
    id: memberships.id,
    organizationId: memberships.organizationId,
    role: memberships.role,
  },
};
