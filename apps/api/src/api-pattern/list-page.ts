import { pageSize } from '@paperstack/limits';
import { asc, desc, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';

// Paging for every api list (see the ADR on lists paging with a cursor): `?cursor` and `?limit` in,
// `{ items, nextCursor }` out, the cursor encoding where the last page ended.

/**
 * A timestamp to the microsecond, as Postgres keeps it: UTC with six fraction digits, e.g.
 * `2026-10-11T09:30:00.123456Z`. Lists sort by such times, so a cursor carries them exactly.
 */
export const ExactTime = z.iso.datetime({ precision: 6 }).refine(
  // Refuses dates that don't exist (Feb 31), which Postgres would reject.
  (value) => new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
);

/** Reads a timestamp column as an {@link ExactTime}: a JavaScript date would drop the microseconds. */
export const positionOf = (column: PgColumn): SQL<string> =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * A list's opaque cursor: base64url of where a page ends (a position, as the list defines it).
 * `encode` makes the `nextCursor` a page answers with; `Cursor` is the `cursor` query parameter,
 * turned back into the position it encodes. Only a cursor this list gave out passes: anything else
 * (tampered with, or made up) is `400 validation_failed` on `cursor`.
 */
export function listCursor<Position>(position: z.ZodType<Position>) {
  const encode = (value: Position): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  const decode = (cursor: string): { position: Position } | undefined => {
    try {
      const parsed = position.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
      return parsed.success && encode(parsed.data) === cursor
        ? { position: parsed.data }
        : undefined;
    } catch {
      return undefined;
    }
  };

  const Cursor = z.string().transform((cursor, context) => {
    const decoded = decode(cursor);
    if (!decoded) {
      context.addIssue({ code: 'custom', message: 'Is not a cursor this list gave out.' });
      return z.NEVER;
    }
    return decoded.position;
  });

  return { encode, Cursor };
}

/**
 * Where a page of a list sorted by creation ends: the last row's `created_at` (exactly) and `id`.
 * The next page starts strictly after it, so rows added meanwhile never shift what comes next.
 */
const createdCursor = listCursor(z.strictObject({ createdAt: ExactTime, id: z.uuid() }));

/** The `limit` query parameter of every list: how many rows to send, 50 unless asked, at most 100. */
export const PageLimit = z.coerce
  .number<string>()
  .int('Must be a whole number.')
  .min(1, 'Must be at least 1.')
  .max(pageSize.largest, `Must be at most ${String(pageSize.largest)}.`)
  .default(pageSize.default);

/**
 * The query of a list sorted by creation: where to go on from (`cursor`, from the previous page) and
 * how many rows to send.
 */
export const ListQuery = z.strictObject({
  cursor: createdCursor.Cursor.optional(),
  limit: PageLimit,
});

export type ListQuery = z.infer<typeof ListQuery>;

/**
 * How a list sorted by creation reads one page of `table`: newest first (`desc`) or oldest first
 * (`asc`), then by `id`, going on strictly after `cursor` (from the previous page). `after` goes in
 * the query's `where` (nothing on the first page) and `order` in its `orderBy`; read one row more
 * than the limit for {@link toPage}.
 */
export function createdOrder(
  table: { createdAt: PgColumn; id: PgColumn },
  direction: 'asc' | 'desc',
  cursor: ListQuery['cursor'],
): { after: SQL | undefined; order: [SQL, SQL] } {
  const [sort, beyond] = direction === 'asc' ? [asc, sql.raw('>')] : [desc, sql.raw('<')];
  return {
    after:
      cursor &&
      sql`(${table.createdAt}, ${table.id}) ${beyond} (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`,
    order: [sort(table.createdAt), sort(table.id)],
  };
}

/**
 * One page from `rows`, read with one row more than `limit` to learn whether a next page exists:
 * the first `limit` rows as items, and the cursor after the last of them (or `null` on the last page).
 * The cursor is a list sorted by creation's unless `cursorAfter` makes the list's own from that row.
 */
export function toPage<Row extends { id: string; position: string }, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursorAfter?: (last: Row) => string,
): { items: Item[]; nextCursor: string | null };
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursorAfter: (last: Row) => string,
): { items: Item[]; nextCursor: string | null };
export function toPage<Row extends { id: string; position: string }, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursorAfter: (last: Row) => string = (last) =>
    createdCursor.encode({ createdAt: last.position, id: last.id }),
): { items: Item[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toItem),
    nextCursor: rows.length > limit && last ? cursorAfter(last) : null,
  };
}
