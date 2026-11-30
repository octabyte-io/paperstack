'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { cn } from '@paperstack/ui/lib/cn';
import { SearchX, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useState, useTransition } from 'react';
import { activityTitle } from '@/audit-activities';
import type { AuditEntry, AuditEntryPage } from '@/audit-entry';
import { namesIn } from '@/audit-filter-chips';
import type { FilteredDoer, LinkedEntry } from '@/audit-log-data';
import { entryAddress, showEntryAddress } from '@/audit-log-address';
import {
  type AuditFilter,
  auditFilterAddress,
  auditListQuery,
  isFiltered,
  noFilter,
} from '@/audit-log-filter';
import { AuditEntryDetails } from '@/components/audit/audit-entry-details';
import { AuditFilterBar } from '@/components/audit/audit-filter-bar';
import { AuditFold } from '@/components/audit/audit-fold';
import { AuditRow, AuditTableHead, type EntryOpening } from '@/components/audit/audit-row';
import { EmptyNote } from '@/components/empty-note';
import { LearnMore } from '@/components/learn-more';
import { ShowMore } from '@/components/show-more';
import { usePagedList } from '@/components/use-paged-list';
import { rateLimitedText } from '@/form-problem';
import { learnMore } from '@/learn-more';
import { createApiClient } from '@/lib/api/client';
import { viewerTimeZone } from '@/time-zone';

/**
 * Loads the page after `cursor` of the entries matching `filter`, in the viewer's time zone,
 * through the shared browser-side client (an ended session goes to sign-in).
 */
async function loadPageAfter(
  filter: AuditFilter,
  cursor: string,
): Promise<AuditEntryPage | string | undefined> {
  const { data, error } = await createApiClient().GET('/api/v1/audit-entries', {
    params: { query: { ...auditListQuery(filter, viewerTimeZone()), cursor } },
  });
  return data ?? rateLimitedText(error);
}

/**
 * Which entry the floating details panel shows (in the address as `?entry=<id>`, replaced in
 * place), starting with the entry `linked` the address opened the page on. `'unavailable'` leaves
 * the address.
 */
function useEntryPanel(linked: LinkedEntry | undefined) {
  const opensLinked = linked !== undefined && linked !== 'unavailable';
  const [shown, setShown] = useState(opensLinked ? linked : undefined);
  const [open, setOpen] = useState(opensLinked);
  useEffect(() => {
    if (linked === 'unavailable') showEntryAddress(undefined);
  }, [linked]);
  return {
    shown,
    open,
    isOpen: useCallback((entry: AuditEntry) => open && shown?.id === entry.id, [open, shown?.id]),
    openEntry: useCallback((entry: AuditEntry) => {
      setShown(entry);
      setOpen(true);
      showEntryAddress(entry.id);
    }, []),
    close: useCallback(() => {
      setOpen(false);
      showEntryAddress(undefined);
    }, []),
  };
}

/**
 * The filters the page shows: those of its address (`filter`), or, from the moment another is
 * asked for (`show`) until the page for it arrives, that one (`pending` meanwhile). Asking puts
 * the new filters in the address as a new Back step, keeping `entry`'s details panel open in it.
 */
function useShownFilter(filter: AuditFilter) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [asked, setAsked] = useState<{ on: string; filter: AuditFilter }>();
  const address = auditFilterAddress(filter);
  return {
    shown: asked?.on === address ? asked.filter : filter,
    pending,
    show: (next: AuditFilter, entry?: string) => {
      setAsked({ on: address, filter: next });
      startTransition(() => {
        router.push(entryAddress(auditFilterAddress(next), entry), { scroll: false });
      });
    },
  };
}

/**
 * The table of entries matching `filter`, from `firstPage` on, with "Show older entries" while
 * there is more. A starting entry's "N entries" opens the entries it started right under it. With
 * no entries, it says the log has nothing yet, or, when filtered, that nothing matches
 * (`onClear` takes the filters out).
 */
function AuditEntries({
  filter,
  firstPage,
  opening,
  onClear,
}: {
  filter: AuditFilter;
  firstPage: AuditEntryPage;
  opening: EntryOpening;
  onClear: () => void;
}) {
  const { list, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(firstPage, (cursor) =>
    loadPageAfter(filter, cursor),
  );
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => {
    setFolds((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  if (list.items.length === 0) {
    return isFiltered(filter) ? (
      <div className="border-t border-line">
        <EmptyNote icon={SearchX} title="No entries match these filters">
          <Button size="sm" onClick={onClear}>
            Clear filters
          </Button>
        </EmptyNote>
      </div>
    ) : (
      <div className="border-t border-line">
        <EmptyNote icon={ShieldCheck} title="Nothing in the audit log yet">
          <p className="max-w-sm">
            From now on, PaperStack writes down what people do here: uploads, edits, moves, role
            changes, sign-ins and more.
          </p>
        </EmptyNote>
      </div>
    );
  }
  return (
    <>
      <div role="table" aria-label="Audit log" className="border-t border-line text-sm">
        <AuditTableHead />
        {list.items.map((entry) => (
          <Fragment key={entry.id}>
            <AuditRow
              entry={entry}
              open={opening.isOpen(entry)}
              onOpen={opening.onOpen}
              fold={
                entry.startedCount > 0
                  ? {
                      open: folds.has(entry.id),
                      onToggle: () => {
                        toggle(entry.id);
                      },
                    }
                  : undefined
              }
            />
            {folds.has(entry.id) && <AuditFold starter={entry} opening={opening} />}
          </Fragment>
        ))}
      </div>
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
 * The Audit log page's content: what people did in the organization, newest first, as a table
 * (When · Who · Activity · What · From) with "Show older entries" while there is more, and no
 * total, under the filter bar (Person, Activity, Dates and the chips; the address holds them).
 * Clicking an entry opens it in the floating details panel; `linked`, the entry the address
 * opened, shows there at once (or a calm note when the api has none by that id). `starter` is the
 * entry that started those a `causedBy` filter lists, and `doer` the person a `doer` filter names
 * when no entry does, each naming its chip.
 */
export function AuditLog({
  filter = noFilter,
  firstPage,
  linked,
  starter,
  doer,
}: {
  filter?: AuditFilter;
  firstPage: AuditEntryPage;
  linked?: LinkedEntry | undefined;
  starter?: AuditEntry | undefined;
  doer?: FilteredDoer | undefined;
}) {
  const panel = useEntryPanel(linked);
  const { shown, pending, show } = useShownFilter(filter);
  // Entries jumped from and people picked in the Person menu, which name chips the page's own
  // entries may not.
  const [jumpedFrom, setJumpedFrom] = useState<readonly AuditEntry[]>([]);
  const [pickedDoers, setPickedDoers] = useState<Readonly<Record<string, string>>>({});
  const names = namesIn(
    [
      ...firstPage.items,
      ...(starter ? [starter] : []),
      ...(typeof linked === 'object' ? [linked] : []),
      ...jumpedFrom,
    ],
    { ...(doer && { [doer.id]: doer.name }), ...pickedDoers },
  );
  const openId = panel.open ? panel.shown?.id : undefined;

  return (
    <>
      <PageHeader
        trail={['Settings']}
        title="Audit log"
        description={
          <>
            What people did in the organization, newest first. Nobody can change or remove an entry.{' '}
            <LearnMore target={learnMore.auditLog} />
          </>
        }
      />
      <AuditFilterBar
        filter={shown}
        names={names}
        onChange={(next) => {
          show(next, openId);
        }}
        onPickDoer={(id, name) => {
          setPickedDoers((was) => ({ ...was, [id]: name }));
        }}
      />
      {linked === 'unavailable' && (
        <div className="px-4 pb-3 sm:px-5">
          <Alert tone="info" title="That audit entry can’t be found." />
        </div>
      )}
      <div
        aria-busy={pending || undefined}
        className={cn('transition-opacity motion-reduce:transition-none', pending && 'opacity-60')}
      >
        <AuditEntries
          key={`${auditFilterAddress(filter)} ${firstPage.items[0]?.id ?? ''}`}
          filter={filter}
          firstPage={firstPage}
          opening={{ isOpen: panel.isOpen, onOpen: panel.openEntry }}
          onClear={() => {
            show(noFilter, openId);
          }}
        />
      </div>
      <FloatingPanel
        open={panel.open}
        onClose={panel.close}
        label={panel.shown ? `Audit entry: ${activityTitle(panel.shown.activity)}` : 'Audit entry'}
        title="Audit entry"
        closeLabel="Close details"
      >
        {panel.shown && (
          <AuditEntryDetails
            key={panel.shown.id}
            entry={panel.shown}
            onOpenEntry={panel.openEntry}
            onJump={(next) => {
              const from = panel.shown;
              if (from) setJumpedFrom((was) => [from, ...was]);
              panel.close();
              show(next);
            }}
          />
        )}
      </FloatingPanel>
    </>
  );
}
