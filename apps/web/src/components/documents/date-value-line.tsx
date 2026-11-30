'use client';

import { Calendar } from '@paperstack/ui/components/calendar';
import { PopoverSheet } from '@paperstack/ui/components/popover-sheet';
import { CalendarClock, CalendarDays, Plus } from 'lucide-react';
import { useState } from 'react';
import { momentOf, momentValue, timeZoneName } from '@/date-time-value';
import { dayOf, dayValue } from '@/date-value';
import { showValue, type TypedLine } from '@/field-values';

/**
 * One date, or date and time, line of the Fields card: the field's name on the left, the value in
 * full on the right. For someone who may edit (`canEdit`) the value, or a faint "+ Add" when empty,
 * opens the Frost calendar under the line (a bottom sheet on phones). For a date, clicking a day,
 * Today or a typed day sends it to `onChange` at once. For a date and time, the calendar has a time
 * box named with the viewer's time zone: the day and time are read on the viewer's clock and sent,
 * in UTC, only on Save; Cancel throws them away. Clear sends `null`, and Esc only closes it, never
 * the panel.
 */
export function DateValueLine({
  line: { field, value },
  canEdit,
  onChange,
}: {
  line: TypedLine;
  canEdit: boolean;
  /**
   * A new day as `2026-03-12` (a moment as `2026-03-12T08:30:00.000Z`), or `null` to clear; only
   * called for a real change.
   */
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const shown = value === undefined ? undefined : showValue(field, value);
  const settle = (next: string | null) => {
    setOpen(false);
    if (next !== (value ?? null)) onChange(next);
  };
  const withTime = field.type === 'date_time';
  const moment = value !== undefined && withTime ? momentOf(value) : null;
  const Icon = withTime ? CalendarClock : CalendarDays;

  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-ink-3">{field.name}</dt>
      <dd className="min-w-0 flex-1 text-right break-words">
        {canEdit ? (
          <PopoverSheet
            title={field.name}
            open={open}
            onOpenChange={setOpen}
            triggerLabel={`Edit ${field.name.toLowerCase()}`}
            triggerClassName="group -mx-1 inline-flex max-w-[calc(100%+0.5rem)] items-start gap-1.5 rounded-ctl px-1 text-right outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:bg-hover"
            trigger={
              <>
                {shown ?? (
                  <span className="inline-flex items-center gap-1 text-ink-3">
                    <Plus aria-hidden className="size-3.5" />
                    Add
                  </span>
                )}
                <Icon
                  aria-hidden
                  className="mt-[0.2em] size-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
                  strokeWidth={1.75}
                />
              </>
            }
          >
            <Calendar
              {...(withTime
                ? {
                    value: moment?.day ?? null,
                    time: {
                      value: moment?.time ?? null,
                      zone: timeZoneName(),
                      onSave: (day, time) => {
                        settle(momentValue(day, time));
                      },
                    },
                  }
                : {
                    value: value === undefined ? null : dayOf(value),
                    onPick: (day) => {
                      settle(dayValue(day));
                    },
                  })}
              onClear={() => {
                settle(null);
              }}
              onClose={() => {
                setOpen(false);
              }}
            />
          </PopoverSheet>
        ) : (
          shown
        )}
      </dd>
    </div>
  );
}
