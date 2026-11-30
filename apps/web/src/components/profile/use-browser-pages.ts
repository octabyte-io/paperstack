'use client';

import { useState } from 'react';
import { withNextPage } from '@/all-pages';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import type { SignedInBrowserPage } from '@/profile-page-data';

/**
 * Loads the page after `cursor` (the first page without one) through the shared browser-side
 * client (an ended session goes to sign-in); the flood limit's wait when it refused the call.
 */
async function loadPageAfter(cursor?: string): Promise<SignedInBrowserPage | string | undefined> {
  try {
    const { data, error } = await createApiClient().GET('/api/v1/sessions', {
      params: { query: cursor === undefined ? {} : { cursor } },
    });
    return data ?? rateLimitedText(error);
  } catch {
    return undefined;
  }
}

/**
 * The browsers the Profile lists, starting from `firstPage`: "Show more" appends the next page,
 * with a failure flag to say so when it couldn't (or why: the flood limit's wait). `setList` replaces what is listed (after a
 * sign-out) and `reload` starts over from a fresh first page.
 */
export function useBrowserPages(firstPage: SignedInBrowserPage) {
  const [list, setList] = useState(firstPage);
  const [loading, setLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState<boolean | string>(false);

  const showMore = () => {
    if (list.nextCursor === null) return;
    setLoading(true);
    setMoreFailed(false);
    void loadPageAfter(list.nextCursor).then((next) => {
      if (typeof next === 'object') setList((shown) => withNextPage(shown, next));
      else setMoreFailed(next ?? true);
      setLoading(false);
    });
  };
  const reload = () => {
    void loadPageAfter().then((first) => {
      if (typeof first === 'object') setList(first);
    });
  };
  return { list, loading, moreFailed, showMore, setList, reload };
}
