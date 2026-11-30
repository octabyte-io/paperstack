'use client';

import { Calendar } from '@paperstack/ui/components/calendar';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import {
  type AuditFilter,
  datePeriods,
  datesLabel,
  periodFilter,
  periodOf,
  tidyFilter,
} from '@/audit-log-filter';
import { type Choice, ChoiceList, useChoiceKeys } from '@/components/audit/choice-list';
import { focusDayOnShow } from '@/components/documents/condition-steps';
import { FilterButton } from '@/components/filter-button';
import { useToday } from '@/components/search/date-filter';
import { dayOf, dayValue, shortDay } from '@/date-value';

/** The end of the days a calendar is picking. */
type End = 'from' | 'to';

const endNames: Record<End, string> = { from: 'From a day', to: 'To a day' };

/** `filter` with `end` set to `day` (`undefined`: none), dropping the other end if they'd cross. */
function withEnd(filter: AuditFilter, end: End, day: string | undefined): AuditFilter {
  const next = { ...filter, [end]: day };
  const crossed = next.from !== undefined && next.to !== undefined && next.to < next.from;
  const other: End = end === 'from' ? 'to' : 'from';
  return tidyFilter(crossed ? { ...next, [other]: undefined } : next);
}

/**
 * The Dates drop-down of the audit log's filter bar: Any time, Today, Last 7 days and Last 30 days
 * (each from its first day, in the viewer's time zone), then From a day and To a day, each opening
 * the calendar. A period asks `onChange` for its filter and closes; a picked day sets that end and
 * goes back to the list; the calendar's Clear takes that end out, Esc goes back.
 */
export function DatesMenu({
  filter,
  onChange,
}: {
  filter: AuditFilter;
  onChange: (filter: AuditFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<End>();
  const now = useToday();
  const today = now && dayValue(now);
  const period = periodOf(filter, today);
  const dated = filter.from !== undefined || filter.to !== undefined;
  const change = (next: AuditFilter) => {
    setOpen(false);
    onChange(next);
  };
  const choices: Choice[] = [
    {
      key: 'any',
      checked: !dated,
      pick: () => {
        change(tidyFilter({ ...filter, from: undefined, to: undefined }));
      },
      children: 'Any time',
    },
    ...datePeriods.map(({ period: each, name }) => ({
      key: each,
      checked: period === each,
      pick: () => {
        if (today !== undefined) change(periodFilter(filter, each, today));
      },
      children: name,
    })),
    ...(['from', 'to'] as const).map((end) => ({
      key: end,
      checked: period === undefined && filter[end] !== undefined,
      pick: () => {
        setPicking(end);
      },
      children: (
        <>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{endNames[end]}</span>
            {period === undefined && filter[end] !== undefined && (
              <span className="text-label text-ink-3">{shortDay(filter[end], now?.year)}</span>
            )}
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
        </>
      ),
    })),
  ];
  const keys = useChoiceKeys(choices);

  return (
    <FilterButton
      name="Dates"
      label={datesLabel(filter, today) ?? 'Dates'}
      active={dated}
      open={open}
      onOpenChange={(opening) => {
        setPicking(undefined);
        setOpen(opening);
      }}
    >
      {picking === undefined ? (
        <ChoiceList label="Dates" choices={choices} keys={keys} focused />
      ) : (
        <div
          ref={focusDayOnShow}
          onKeyDown={(event) => {
            // Esc goes back to the list, keeping the menu open.
            if (event.key === 'Escape') event.preventDefault();
          }}
        >
          <p className="px-2.5 pt-1 pb-1.5 font-medium">{endNames[picking]}</p>
          <Calendar
            value={filter[picking] === undefined ? null : dayOf(filter[picking])}
            onPick={(day) => {
              onChange(withEnd(filter, picking, dayValue(day)));
              setPicking(undefined);
            }}
            onClear={() => {
              onChange(withEnd(filter, picking, undefined));
              setPicking(undefined);
            }}
            onClose={() => {
              setPicking(undefined);
            }}
          />
        </div>
      )}
    </FilterButton>
  );
}
