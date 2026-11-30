'use client';

import { cn } from 'cn';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ComponentProps, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { TextField } from './text-field';
import {
  addDays,
  addMonths,
  type CalendarDay,
  type CalendarMonth,
  daysInMonth,
  sameDay,
  today,
  weekday,
} from '../lib/calendar-day';
import {
  dayInFull,
  firstWeekday,
  monthTitle,
  readTypedDay,
  typingPattern,
  weekdayNames,
} from '../lib/typed-day';
import { type CalendarTime, readTypedTime, timeBoxLength, timeInBox } from '../lib/typed-time';

export type { CalendarDay } from '../lib/calendar-day';
export type { CalendarTime } from '../lib/typed-time';

/**
 * The time box for the date and time use: a time of day typed next to the name of the time zone
 * it is read in, with Save and Cancel.
 */
export interface CalendarTimeBox {
  /** The time saved so far, or `null` for none. */
  value: CalendarTime | null;
  /** The name of the time zone the time is read in, shown next to the box. */
  zone: string;
  /** Save: the day and time chosen. Nothing is reported before. */
  onSave: (day: CalendarDay, time: CalendarTime) => void;
}

const arrowSteps: Partial<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/**
 * PaperStack's own calendar for picking a day (the browser's date inputs can't take the Frost
 * look and differ between browsers). It works in plain calendar days, so a day never shifts with
 * the time zone, and knows nothing about what the day is for: it reports a picked day, a clear or
 * a close. Arrow keys move between days, Enter picks, Esc closes; far-off days can be typed and are
 * read back in full in the viewer's locale. Show it under its line in a `PopoverSheet` (a bottom
 * sheet on phones).
 *
 * With a `time` box it picks a day and a time together: picking a day only marks it, and nothing is
 * reported until Save; Esc or Cancel closes, throwing the change away.
 */
export function Calendar({
  value,
  locale,
  onClear,
  onClose,
  ...mode
}: {
  /** The day picked so far, or `null` for none. */
  value: CalendarDay | null;
  /** The viewer's locale; the browser's when left out. */
  locale?: string;
  /** "No value": the Clear button. */
  onClear: () => void;
  /** Esc (or Cancel): closed without picking. */
  onClose: () => void;
} & (
  { onPick: (day: CalendarDay) => void; time?: never } | { time: CalendarTimeBox; onPick?: never }
)) {
  const [now] = useState(today);
  const [picked, setPicked] = useState(value);
  const [focused, setFocused] = useState<CalendarDay>(value ?? now);
  const [shown, setShown] = useState<CalendarMonth>(value ?? now);
  const [typed, setTyped] = useState('');
  const typedDay = readTypedDay(typed, locale);
  const [typedTime, setTypedTime] = useState(mode.time?.value ? timeInBox(mode.time.value) : '');
  const time = readTypedTime(typedTime);

  /** A day chosen: reported at once, or with a time box only marked until Save. */
  function onPick(day: CalendarDay) {
    if (mode.time) setPicked(day);
    else mode.onPick(day);
  }

  function save() {
    if (mode.time && picked !== null && time !== null && 'time' in time) {
      mode.time.onSave(picked, time.time);
    }
  }

  function showMonth(month: CalendarMonth) {
    setShown(month);
    setFocused({ ...month, day: Math.min(focused.day, daysInMonth(month)) });
  }

  function moveTo(day: CalendarDay) {
    setFocused(day);
    setShown(day);
  }

  return (
    <div
      className="flex flex-col gap-3 p-4 text-ink"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous month"
          onClick={() => {
            showMonth(addMonths(shown, -1));
          }}
        >
          <ChevronLeft strokeWidth={1.75} />
        </Button>
        <p className="text-sm font-semibold" aria-live="polite">
          {monthTitle({ ...shown, day: 1 }, locale)}
        </p>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next month"
          onClick={() => {
            showMonth(addMonths(shown, 1));
          }}
        >
          <ChevronRight strokeWidth={1.75} />
        </Button>
      </div>
      <MonthGrid
        shown={shown}
        focused={focused}
        value={picked}
        now={now}
        locale={locale}
        onFocusDay={moveTo}
        onPick={onPick}
      />
      <TypeInBox
        name="typed-date"
        label="Type a date"
        value={typed}
        placeholder={typingPattern(locale)}
        {...(typedDay !== null &&
          ('problem' in typedDay
            ? { error: typedDay.problem }
            : { hint: dayInFull(typedDay.day, locale) }))}
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          const read = readTypedDay(text, locale);
          if (read !== null && 'day' in read) moveTo(read.day);
        }}
        onKeyDown={onEnter(() => {
          if (typedDay !== null && 'day' in typedDay) onPick(typedDay.day);
        })}
      />
      {mode.time && (
        <TypeInBox
          name="time"
          label="Time"
          value={typedTime}
          placeholder="HH:MM"
          maxLength={timeBoxLength}
          {...(time !== null && 'problem' in time && { error: time.problem })}
          labelAside={mode.time.zone}
          onChange={(event) => {
            setTypedTime(event.target.value);
          }}
          onKeyDown={onEnter(save)}
        />
      )}
      <div className="flex justify-between gap-2">
        <Button
          onClick={() => {
            onPick(now);
          }}
        >
          Today
        </Button>
        <Button variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      {mode.time && (
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={picked === null || time === null || 'problem' in time}
            onClick={save}
          >
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * A box to type a day or time into, compact with the line under it reading the typing back or
 * saying what is wrong.
 */
function TypeInBox(props: ComponentProps<typeof TextField>) {
  return <TextField autoComplete="off" compact liveNote {...props} />;
}

/** A key handler that hands Enter over to `then`, and leaves other keys alone. */
const onEnter = (then: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  then();
};

/** The month's days in weeks, with the focused day the one Tab reaches and arrow keys move. */
function MonthGrid({
  shown,
  focused,
  value,
  now,
  locale,
  onFocusDay,
  onPick,
}: {
  shown: CalendarMonth;
  focused: CalendarDay;
  value: CalendarDay | null;
  now: CalendarDay;
  locale: string | undefined;
  onFocusDay: (day: CalendarDay) => void;
  onPick: (day: CalendarDay) => void;
}) {
  const grid = useRef<HTMLTableElement>(null);
  const keyboardMoved = useRef(false);

  useEffect(() => {
    if (!keyboardMoved.current) return;
    keyboardMoved.current = false;
    grid.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
  }, [focused]);

  function onKeyDown(event: KeyboardEvent) {
    const step = arrowSteps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      keyboardMoved.current = true;
      onFocusDay(addDays(focused, step));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPick(focused);
    }
  }

  const names = weekdayNames(locale);
  const blanks = (weekday({ ...shown, day: 1 }) - firstWeekday(locale) + 7) % 7;
  const cells: (CalendarDay | null)[] = [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from({ length: daysInMonth(shown) }, (_, index) => ({ ...shown, day: index + 1 })),
  ];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7),
  );

  return (
    <table
      ref={grid}
      role="grid"
      aria-label={monthTitle({ ...shown, day: 1 }, locale)}
      onKeyDown={onKeyDown}
      className="w-full table-fixed border-collapse text-center text-sm"
    >
      <thead>
        <tr>
          {names.map((name) => (
            <th key={name.weekday} scope="col" abbr={name.long} className="pb-1">
              <span className="text-label font-medium text-ink-3">{name.short}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week.find((day) => day !== null)?.day ?? 0}>
            {week.map((day, index) =>
              day === null ? (
                <td key={`blank-${String(index)}`} />
              ) : (
                <td key={day.day} role="gridcell" aria-selected={sameDay(day, value)}>
                  <button
                    type="button"
                    tabIndex={sameDay(day, focused) ? 0 : -1}
                    aria-label={dayInFull(day, locale)}
                    aria-current={sameDay(day, now) ? 'date' : undefined}
                    onClick={() => {
                      onPick(day);
                    }}
                    className={cn(
                      'mx-auto grid size-10 place-items-center rounded-full tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 md:size-9',
                      sameDay(day, now) && 'font-semibold text-accent',
                      sameDay(day, value) && 'bg-primary text-primary-ink hover:bg-primary',
                    )}
                  >
                    {day.day}
                  </button>
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
