'use client';

import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuditEntry, AuditEntryPage } from '@/audit-entry';
import { AuditRow, type EntryOpening } from '@/components/audit/audit-row';
import { ShowMore } from '@/components/show-more';
import { usePagedList } from '@/components/use-paged-list';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';

/** How many started entries a fold loads at a time. */
const foldPageSize = 50;

/** What the fold says when its entries couldn't be loaded. */
const foldFailedText = 'These entries could not be loaded. Try again.';

/**
 * The page of the entries `starterId` started after `cursor` (none: the first), through the shared
 * browser-side client, or why there is none.
 */
async function loadStarted(
  starterId: string,
  cursor: string | undefined,
): Promise<AuditEntryPage | string | undefined> {
  const { data, error } = await createApiClient().GET('/api/v1/audit-entries', {
    params: {
      query: {
        causedBy: starterId,
        limit: foldPageSize,
        ...(cursor === undefined ? {} : { cursor }),
      },
    },
  });
  return data ?? rateLimitedText(error);
}

/** The fold's rows from `firstPage` on, with "Show more (N left)" while the api has more. */
function FoldRows({
  starter,
  firstPage,
  opening: { isOpen, onOpen },
}: {
  starter: AuditEntry;
  firstPage: AuditEntryPage;
  opening: EntryOpening;
}) {
  const { list, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(firstPage, (cursor) =>
    loadStarted(starter.id, cursor),
  );
  const left = Math.max(starter.startedCount - list.items.length, 0);
  return (
    <>
      {list.items.map((entry) => (
        <AuditRow key={entry.id} entry={entry} open={isOpen(entry)} onOpen={onOpen} folded />
      ))}
      {list.nextCursor !== null && (
        <ShowMore
          label={left > 0 ? `Show more (${String(left)} left)` : 'Show more'}
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? foldFailedText}
          onClick={showMore}
        />
      )}
    </>
  );
}

/**
 * The open fold under a starting entry (`starter`): the entries it started, newest first, 50 at a
 * time, each opening its details like any row. Loads its first page as it opens.
 */
export function AuditFold({ starter, opening }: { starter: AuditEntry; opening: EntryOpening }) {
  const [first, setFirst] = useState<AuditEntryPage | { failed: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void loadStarted(starter.id, undefined)
      .catch(() => undefined)
      .then((page) => {
        if (!current) return;
        setFirst(typeof page === 'object' ? page : { failed: page ?? foldFailedText });
      });
    return () => {
      current = false;
    };
  }, [starter.id, attempt]);

  return (
    <div role="rowgroup" aria-label="Entries this started" className="border-b border-line">
      {first === undefined ? (
        <p className="flex items-center gap-2 bg-surface-2 py-3 pr-4 pl-8 text-sm text-ink-3 sm:pl-10">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          Loading the entries this started…
        </p>
      ) : 'failed' in first ? (
        <ShowMore
          label="Try again"
          loading={false}
          failed
          failedText={first.failed}
          onClick={() => {
            setFirst(undefined);
            setAttempt((was) => was + 1);
          }}
        />
      ) : (
        <FoldRows starter={starter} firstPage={first} opening={opening} />
      )}
    </div>
  );
}
