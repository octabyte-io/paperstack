'use client';

import { ListRow } from '@paperstack/ui/components/list-row';
import { cn } from '@paperstack/ui/lib/cn';
import { ChevronRight } from 'lucide-react';
import { type AuditEntry, entrySentence, entryTitle, fromText, viaText } from '@/audit-entry';
import { DoerAvatar, DoerName } from '@/components/audit/doer-avatar';
import { TeamMoment as When } from '@/components/team/membership-facts';

/** Which rows show as open (their entry's details panel is open), and what opens a row's entry. */
export interface EntryOpening {
  isOpen: (entry: AuditEntry) => boolean;
  onOpen: (entry: AuditEntry) => void;
}

/** The columns of the audit log from `md` up; phones show two lines per row instead. */
const columns = 'md:grid-cols-[130px_180px_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,200px)]';

/** The audit log's column headings, from `md` up (phones show no headings). */
export function AuditTableHead() {
  return (
    <div
      role="row"
      className={`hidden gap-x-4 border-b border-line px-5 py-2 text-xs font-medium text-ink-2 md:grid ${columns}`}
    >
      <span role="columnheader">When</span>
      <span role="columnheader">Who</span>
      <span role="columnheader">Activity</span>
      <span role="columnheader">What</span>
      <span role="columnheader">From</span>
    </div>
  );
}

/**
 * The line under a starting entry's activity, "▸ 5 entries", opening or closing the entries it
 * started right under it (without opening the row's details).
 */
function FoldToggle({
  count,
  open,
  onToggle,
}: {
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="col-start-2 md:col-span-3 md:col-start-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation(); // The row would open its details.
          onToggle();
        }}
        className="-ml-1 inline-flex items-center gap-1 rounded-ctl px-1 py-0.5 text-xs font-medium text-accent outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
          strokeWidth={2}
        />
        {count === 1 ? '1 entry' : `${String(count)} entries`}
      </button>
    </div>
  );
}

/**
 * One audit entry in the table: when, who (the saved name, System or Not signed in, a plugin's
 * display name with its "Plugin" badge, and the access token it was made through or the command
 * line mark), the activity, what it happened to and where from. On phones it reads as two lines: who did what, then what
 * and when. Clicking it, or Enter on it, opens its details.
 */
export function AuditRow({
  entry,
  open,
  onOpen,
  fold,
  folded = false,
}: {
  entry: AuditEntry;
  open: boolean;
  onOpen: (entry: AuditEntry) => void;
  /** For an entry that started others: whether their fold under it is open, and its toggle. */
  fold?: { open: boolean; onToggle: () => void } | undefined;
  /** An entry shown in its starter's fold, set in a little. */
  folded?: boolean;
}) {
  const via = viaText(entry);
  return (
    <ListRow
      data-entry={entry.id}
      open={open}
      onOpen={() => {
        onOpen(entry);
      }}
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 md:gap-x-4 md:py-2',
        columns,
        folded && 'bg-surface-2 pl-8 sm:pl-10',
      )}
    >
      <div className="md:hidden">
        <DoerAvatar doer={entry.doer} />
      </div>
      <div className="min-w-0 md:hidden">
        <div className="truncate">
          {entrySentence(entry)}
          {via !== null && <span className="text-xs text-ink-3"> {via}</span>}
        </div>
        <div className="truncate text-xs text-ink-3">
          {entry.subject.name} · <When at={entry.happenedAt} />
        </div>
      </div>
      <div role="cell" className="hidden text-ink-2 tabular-nums md:block">
        <When at={entry.happenedAt} />
      </div>
      <div role="cell" className="hidden min-w-0 items-center gap-2 md:flex">
        <DoerAvatar doer={entry.doer} size="sm" />
        <span className="min-w-0">
          <span className="flex min-w-0">
            <DoerName doer={entry.doer} />
          </span>
          {via !== null && (
            <span className="block truncate text-xs text-ink-3" title={via}>
              {' '}
              {via}
            </span>
          )}
        </span>
      </div>
      <div role="cell" className="hidden truncate md:block">
        {entryTitle(entry)}
      </div>
      <div role="cell" className="hidden truncate text-ink-2 md:block" title={entry.subject.name}>
        {entry.subject.name}
      </div>
      <div role="cell" className="hidden truncate text-xs text-ink-3 md:block">
        {fromText(entry)}
      </div>
      {fold && <FoldToggle count={entry.startedCount} {...fold} />}
    </ListRow>
  );
}
