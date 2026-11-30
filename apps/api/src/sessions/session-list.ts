import Bowser from 'bowser';
import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';
import { positionOf } from '../api-pattern/list-page.js';
import type { Database } from '../database/database.js';
import { sessions } from '../database/schema/index.js';
import { type SessionListQuery, type SessionPage, sessionCursor } from './sessions.schemas.js';

/** Browser and system names from a user agent, without versions; `null` for what can't be read. */
export function userAgentNames(userAgent: string | null): {
  browser: string | null;
  os: string | null;
} {
  try {
    const parser = Bowser.getParser(userAgent ?? '');
    return { browser: parser.getBrowserName() || null, os: parser.getOSName() || null };
  } catch {
    // bowser refuses an empty user agent.
    return { browser: null, os: null };
  }
}

/**
 * One page of a user's live sessions (ending after `now`), the asking session (`currentId`) first
 * on page one. Reads one row more than asked to learn whether a next page exists.
 */
export async function listSessions(
  database: Database,
  now: Date,
  user: { userId: string; currentId: string },
  query: SessionListQuery,
): Promise<SessionPage> {
  const { cursor, limit } = query;
  // `undefined` (not `null`) when there is no position, so `and()` leaves the condition out.
  const after = cursor?.after ?? undefined;
  const isCurrent = sql<boolean>`${sessions.id} = ${user.currentId}::uuid`;
  const rows = await database.db
    .select({
      id: sessions.id,
      current: isCurrent,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      signedInAt: sessions.createdAt,
      lastActiveAt: sessions.lastSeenAt,
      position: {
        lastActiveAt: positionOf(sessions.lastSeenAt),
        signedInAt: positionOf(sessions.createdAt),
      },
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, user.userId),
        gt(sessions.expiresAt, now),
        cursor && ne(sessions.id, user.currentId),
        after &&
          sql`(${sessions.lastSeenAt}, ${sessions.createdAt}, ${sessions.id}) < (${after.lastActiveAt}::timestamptz, ${after.signedInAt}::timestamptz, ${after.id}::uuid)`,
      ),
    )
    .orderBy(
      desc(isCurrent),
      desc(sessions.lastSeenAt),
      desc(sessions.createdAt),
      desc(sessions.id),
    )
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.id,
      current: row.current,
      ...userAgentNames(row.userAgent),
      ip: row.ip,
      signedInAt: row.signedInAt.toISOString(),
      lastActiveAt: row.lastActiveAt.toISOString(),
    })),
    nextCursor:
      rows.length > limit && last
        ? sessionCursor.encode({ after: last.current ? null : { ...last.position, id: last.id } })
        : null,
  };
}
