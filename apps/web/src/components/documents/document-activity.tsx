'use client';

import { Button } from '@paperstack/ui/components/button';
import { ArrowUpRight, LoaderCircle, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { type AuditEntry, type AuditEntryPage, entrySentence, viaText } from '@/audit-entry';
import { auditFilterAddress } from '@/audit-log-filter';
import { DoerAvatar } from '@/components/audit/doer-avatar';
import { EmptyNote } from '@/components/empty-note';
import { ShowMore } from '@/components/show-more';
import { TeamMoment as When } from '@/components/team/membership-facts';
import { usePagedList } from '@/components/use-paged-list';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';

/**
 * The page after `cursor` (the first page without one) of the audit entries whose subject is
 * document `id`, newest first; `undefined` when it couldn't be had, or why (the flood limit's wait).
 */
async function loadEntries(
  id: string,
  cursor?: string,
): Promise<AuditEntryPage | string | undefined> {
  try {
    const { data, error } = await createApiClient().GET('/api/v1/audit-entries', {
      params: { query: { subject: id, ...(cursor === undefined ? {} : { cursor }) } },
    });
    return data ?? rateLimitedText(error);
  } catch {
    return undefined;
  }
}

/** One audit entry about the document: who did what (and through what), and when. */
function Entry({ entry }: { entry: AuditEntry }) {
  const via = viaText(entry);
  return (
    <li className="flex items-start gap-3 border-b border-line py-2.5 last:border-b-0">
      <DoerAvatar doer={entry.doer} size="sm" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="break-words">
          {entrySentence(entry)}
          {via !== null && <span className="text-xs text-ink-3"> {via}</span>}
        </p>
        <When at={entry.happenedAt} className="text-xs text-ink-3" />
      </div>
    </li>
  );
}

/** The entries from `firstPage` on, with "Show older entries" while there are more. */
function Entries({ id, firstPage }: { id: string; firstPage: AuditEntryPage }) {
  const { list, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(firstPage, (cursor) =>
    loadEntries(id, cursor),
  );
  if (list.items.length === 0) {
    return (
      <EmptyNote icon={ShieldCheck} title="Nothing in the audit log for this document yet">
        <p className="max-w-xs">What people do to it from now on shows here.</p>
      </EmptyNote>
    );
  }
  return (
    <>
      <ul aria-label="Audit entries">
        {list.items.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
      </ul>
      {list.nextCursor !== null && (
        <ShowMore
          label="Show older entries"
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? 'Older entries could not be loaded. Try again.'}
          onClick={showMore}
        />
      )}
    </>
  );
}

/**
 * The document page's Activity tab, for someone who may read the audit log: the audit entries
 * whose subject is document `id`, newest first, each saying who did what and when, a page at a
 * time like the audit log, and "See all in the audit log" opening the log filtered to it.
 */
export function DocumentActivity({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    attempt: number;
    page: AuditEntryPage | string | undefined;
  }>();

  useEffect(() => {
    let current = true;
    void loadEntries(id).then((page) => {
      if (current) setLoaded({ attempt, page });
    });
    return () => {
      current = false;
    };
  }, [id, attempt]);

  const page = loaded?.attempt === attempt ? loaded.page : null;
  return (
    <section aria-label="Activity" className="mt-3">
      <Link
        href={auditFilterAddress({ activities: [], subject: id })}
        className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline"
      >
        See all in the audit log
        <ArrowUpRight aria-hidden className="size-3.5" strokeWidth={2} />
      </Link>
      {page === null ? (
        <p className="mt-6 flex justify-center text-ink-3">
          <LoaderCircle aria-label="Loading the activity" className="size-5 animate-spin" />
        </p>
      ) : typeof page === 'object' ? (
        <Entries id={id} firstPage={page} />
      ) : (
        <div className="mt-6 flex flex-col items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            The activity could not be loaded.{page === undefined ? '' : ` ${page}`}
          </p>
          <Button
            onClick={() => {
              setAttempt((count) => count + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
    </section>
  );
}
