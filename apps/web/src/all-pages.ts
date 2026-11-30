import type { LoadRefusal } from './page-load';

/** One page of an api list, as every list endpoint answers it. */
export interface Page<Item> {
  items: Item[];
  nextCursor: string | null;
}

/** The api's answer to one page request: its status, and the page when it answered one. */
export interface PageAnswer<Item> {
  status: number;
  page?: Page<Item>;
}

/**
 * Every item of an api list, for lists small enough to show whole (such as the team): asks for
 * the first page with `loadPage()`, then follows each `nextCursor` until it is `null`. A page
 * answered `401` gives `'signed-out'`, `403` gives `'not-allowed'`, and any other failure `'failed'`.
 */
export async function loadAllPages<Item>(
  loadPage: (cursor?: string) => Promise<PageAnswer<Item>>,
): Promise<Item[] | LoadRefusal> {
  const items: Item[] = [];
  let cursor: string | undefined;
  try {
    do {
      const { status, page } = await loadPage(cursor);
      if (status === 401) return 'signed-out';
      if (status === 403) return 'not-allowed';
      if (!page) return 'failed';
      items.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
  } catch {
    return 'failed';
  }
  return items;
}

/**
 * A list shown page by page after "Show more" loaded `next`: its rows appended under the ones
 * shown (any already shown left out) and its cursor for the page after.
 */
export function withNextPage<Item extends { id: string }>(
  shown: Page<Item>,
  next: Page<Item>,
): Page<Item> {
  const shownIds = new Set(shown.items.map(({ id }) => id));
  return {
    items: [...shown.items, ...next.items.filter(({ id }) => !shownIds.has(id))],
    nextCursor: next.nextCursor,
  };
}
