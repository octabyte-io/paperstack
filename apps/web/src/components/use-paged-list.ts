'use client';

import { useState } from 'react';
import { type Page, withNextPage } from '@/all-pages';

/** What a list's "Show more" foot needs from `usePagedList`. */
export interface MorePages {
  list: { nextCursor: string | null };
  loading: boolean;
  moreFailed: boolean;
  whyMoreFailed: string | undefined;
  showMore: () => void;
}

/**
 * A list shown a page at a time, starting from `firstPage`: `showMore` asks `loadPageAfter` for
 * the page after the last one shown and appends it (`undefined` means it couldn't, which sets
 * `moreFailed`; a text means it couldn't and says why, such as the flood limit's wait, in
 * `whyMoreFailed`); `setList` changes the rows shown in place.
 */
export function usePagedList<Item extends { id: string }>(
  firstPage: Page<Item>,
  loadPageAfter: (cursor: string) => Promise<Page<Item> | string | undefined>,
) {
  const [list, setList] = useState(firstPage);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<{ why?: string }>();

  return {
    list,
    setList,
    loading,
    moreFailed: failed !== undefined,
    /** Why the last "Show more" failed, when the api said (the list's own words otherwise). */
    whyMoreFailed: failed?.why,
    /** Loads and appends the next page; does nothing on the last page. */
    showMore: () => {
      if (list.nextCursor === null) return;
      setLoading(true);
      setFailed(undefined);
      void loadPageAfter(list.nextCursor)
        .catch(() => undefined)
        .then((next) => {
          if (typeof next === 'object') setList((shown) => withNextPage(shown, next));
          else setFailed(next === undefined ? {} : { why: next });
          setLoading(false);
        });
    },
  };
}
