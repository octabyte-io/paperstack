import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { toPage } from '../api-pattern/list-page.js';
import { Database } from '../database/database.js';
import { memberships, users } from '../database/schema/index.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { userCursor, type UserListQuery, type UserPage } from './users.schemas.js';

/** The user's name ignoring case: the list's order, and what `q` searches. */
const lowerName = sql<string>`lower(${users.name})`;

/** The users of an organization, as every role may see them. */
@Injectable()
export class UsersService {
  constructor(private readonly database: Database) {}

  /**
   * One page of the users with an active membership in the organization (deactivated ones too with
   * `deactivated: 'include'`), by name ignoring case, ties by `id`; only those whose name contains
   * `q` ignoring case when given. Reads one row more than asked to learn whether a next page exists.
   */
  async list(organizationId: string, query: UserListQuery): Promise<UserPage> {
    const { q, deactivated, cursor, limit } = query;
    const rows = await this.database.db
      // `position` is where the row sits in the list (paging's name for it): its name ignoring case.
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        deactivated: sql<boolean>`${memberships.deactivatedAt} is not null`,
        position: lowerName,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          deactivated === 'include' ? undefined : membershipIsActive,
          q ? sql`strpos(${lowerName}, lower(${q})) > 0` : undefined,
          cursor && sql`(${lowerName}, ${users.id}) > (${cursor.name}, ${cursor.id}::uuid)`,
        ),
      )
      .orderBy(asc(lowerName), asc(users.id))
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      ({ id, name, email, deactivated }) => ({ id, name, email, deactivated }),
      (last) => userCursor.encode({ name: last.position, id: last.id }),
    );
  }
}
