'use client';

import { type UIEvent, useEffect, useRef, useState } from 'react';
import { findUsers, type ListedUser } from '@/user-list';

/** How long typing rests before the user list is asked, in milliseconds. */
const searchAfterMs = 150;

/** How near the end of a list (in pixels) scrolling loads the next page of teammates. */
const loadMoreWithinPx = 48;

/** The teammates the user list found for `typed`: those loaded so far, the next page's cursor, or why none. */
interface Found {
  typed: string;
  users: ListedUser[];
  next: string | null;
  problem?: string;
}

/**
 * The teammates the user list finds for `typed` while a drop-down is `open`, a page at a time:
 * active ones only, or deactivated ones too (`withDeactivated`, each marked). `loadMore` appends
 * the next page, `onScroll` does so once a list scrolls near its end, and `answered` says whether
 * the answer is for what is typed now.
 */
export function useTeammates(
  typed: string,
  { open, withDeactivated = false }: { open: boolean; withDeactivated?: boolean },
) {
  const [found, setFound] = useState<Found>();
  const loading = useRef(false);
  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = setTimeout(() => {
      void findUsers(typed, { withDeactivated }).then((answer) => {
        if (!current) return;
        setFound(
          answer.kind === 'found'
            ? { typed, users: answer.page.items, next: answer.page.nextCursor }
            : { typed, users: [], next: null, problem: answer.message },
        );
      });
    }, searchAfterMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed, open, withDeactivated]);
  const answered = found?.typed === typed;

  const loadMore = () => {
    if (!answered || found.next === null || loading.current) return;
    loading.current = true;
    void findUsers(typed, { cursor: found.next, withDeactivated }).then((answer) => {
      loading.current = false;
      if (answer.kind !== 'found') return;
      setFound((now) =>
        now?.typed === typed
          ? { typed, users: [...now.users, ...answer.page.items], next: answer.page.nextCursor }
          : now,
      );
    });
  };
  const onScroll = (event: UIEvent<HTMLElement>) => {
    const list = event.currentTarget;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - loadMoreWithinPx) loadMore();
  };
  return {
    users: answered ? found.users : [],
    problem: found?.problem,
    answered,
    more: answered && found.next !== null,
    loadMore,
    onScroll,
  };
}
