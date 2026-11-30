// `ps.paginate` and `ps.paginate.pages`: read a whole list without following its cursors by hand.
// Paging uses only the API's own `query.limit` and `query.cursor` (lists page with a cursor and
// answer `{ items, nextCursor }`), so there is nothing new to learn beyond the API docs.
import type { CallOptions } from './route-types.js';

/** One page of a list: its items, and the cursor of the next page, `null` on the last one. */
export interface Page {
  items: readonly unknown[];
  nextCursor: string | null;
}

/** A method whose answer is a page, such as `ps.documents.list` or `ps.folders.list`. */
// `never[]` takes any method's arguments, whatever they are; `paginate` then checks them as the method's own.
export type PagingMethod = (...rest: never[]) => Promise<Page>;

/** The items array of the method's answer. */
export type ItemsOf<M extends PagingMethod> = Awaited<ReturnType<M>>['items'];

/** The arguments after the method: the method's own, ending in an optional `{ signal }`. */
export type ArgsOf<M extends PagingMethod> = Parameters<M>;

/** Reads every item of a list, page after page. */
export interface Paginate {
  /**
   * Every item of a list, across pages, such as
   * `for await (const doc of ps.paginate(ps.documents.list, { query: { folder } }))`. Takes the
   * method's own arguments (`query.limit` sets the page size, `query.cursor` the starting spot) and
   * `{ signal }`. `break` stops fetching more pages.
   */
  <M extends PagingMethod>(
    method: M,
    ...rest: ArgsOf<M>
  ): AsyncGenerator<ItemsOf<M>[number], void, undefined>;
  /** Each page's `items`, page after page, taking the same arguments as `ps.paginate`. */
  pages<M extends PagingMethod>(
    method: M,
    ...rest: ArgsOf<M>
  ): AsyncGenerator<ItemsOf<M>, void, undefined>;
}

/** A list call's arguments as paging reads them: only `query`, unchecked, as the method checks it. */
interface ListCallArgs {
  query?: Record<string, unknown>;
}

type LooseMethod = (args: ListCallArgs, options: CallOptions) => Promise<Page>;

async function* pagesOf(
  method: LooseMethod,
  args: ListCallArgs = {},
  options: CallOptions = {},
): AsyncGenerator<readonly unknown[], void, undefined> {
  let query = args.query;
  for (;;) {
    options.signal?.throwIfAborted();
    const page = await method({ ...args, ...(query === undefined ? {} : { query }) }, options);
    yield page.items;
    if (page.nextCursor === null) return;
    query = { ...query, cursor: page.nextCursor };
  }
}

async function* itemsOf(
  ...rest: Parameters<typeof pagesOf>
): AsyncGenerator<unknown, void, undefined> {
  for await (const items of pagesOf(...rest)) yield* items;
}

/** `ps.paginate`, with `ps.paginate.pages` on it. */
export const paginate = Object.assign(itemsOf, { pages: pagesOf }) as unknown as Paginate;
