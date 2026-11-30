// How the in-memory PaperStack answers one public operation: given the checked call, it answers a
// status and a JSON body, or throws a `Refusal`.
import { validationFailed } from './refusal.js';
import { type Caller, isId, listCursor, type World } from './world.js';

/** One call to an operation, its input already checked against the public file. */
interface Call {
  readonly world: World;
  readonly caller: Caller;
  readonly path: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
  readonly request: Request;
}

/** A file an answer sends instead of JSON: its bytes and the headers saying what it is. */
interface SentFile {
  readonly bytes: Uint8Array;
  readonly headers: Readonly<Record<string, string>>;
}

/** A success: its status, and its JSON body unless it has none (204), or the file it sends. */
interface Answered {
  readonly status: number;
  readonly body?: unknown;
  readonly file?: SentFile;
}

export type Answer = (call: Call) => Answered | Promise<Answered>;

/** One page of `rows` (already in the list's order), as every list answers: `{ items, nextCursor }`. */
export function pageOf<Row, Item>(
  rows: readonly Row[],
  limit: number,
  item: (row: Row) => Item,
  cursorAt: (last: Row) => string,
): { items: Item[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(item),
    nextCursor: rows.length > limit && last !== undefined ? cursorAt(last) : null,
  };
}

/** Where a page of a list sorted by creation ends: the last row's exact creation time and id. */
export interface CreatedPosition {
  readonly createdAt: string;
  readonly id: string;
}

/** The cursor of every list sorted by creation, as the real api's. */
export const createdCursor = listCursor(
  (value): value is CreatedPosition =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'createdAt,id' &&
    typeof (value as CreatedPosition).createdAt === 'string' &&
    typeof (value as CreatedPosition).id === 'string' &&
    isId((value as CreatedPosition).id),
);

/**
 * The position the `cursor` sent in `query` encodes with `read`, or none when none was sent;
 * `400 validation_failed` on `cursor` for one this list never gave out.
 */
export function cursorOf<Position>(
  query: Readonly<Record<string, unknown>>,
  read: (cursor: string) => Position | undefined,
): Position | undefined {
  if (typeof query.cursor !== 'string') return undefined;
  const position = read(query.cursor);
  if (position === undefined) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this list gave out.' }]);
  }
  return position;
}
