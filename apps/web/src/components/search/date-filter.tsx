'use client';

import {
  clearDates,
  type DateKey,
  type DateWord,
  type Ticks,
  keyWordCount,
  keyWordsMost,
  readDate,
  setDate,
} from '@paperstack/search-words';
import { Calendar } from '@paperstack/ui/components/calendar';
import {
  addDays,
  addMonths,
  type CalendarDay,
  daysInMonth,
  today,
} from '@paperstack/ui/lib/calendar-day';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { focusDayOnShow, focusOnShow } from '@/components/documents/condition-steps';
import { dayOf, dayValue, shortDay } from '@/date-value';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { type FilterChange, FilterMenu, keyWordsFullNote } from '@/components/search/filter-menu';
import { useSearchTyping } from '@/components/search/search-typing';

/** A period up to today the Date menu offers, and the day before it starts, counted from `now`. */
interface Period {
  name: string;
  dayBefore: (now: CalendarDay) => CalendarDay;
}

/** The same day `count` months away, or the month's last day when it has fewer days (29 Feb). */
function monthsAway(day: CalendarDay, count: number): CalendarDay {
  const month = addMonths(day, count);
  return { ...month, day: Math.min(day.day, daysInMonth(month)) };
}

const periods: readonly Period[] = [
  { name: 'Last 7 days', dayBefore: (now) => addDays(now, -7) },
  { name: 'Last 30 days', dayBefore: (now) => addDays(now, -30) },
  { name: 'Last 12 months', dayBefore: (now) => monthsAway(now, -12) },
];

/** The day choices, each writing its key with a day picked on the calendar. */
const dayChoices: readonly { key: DateKey; name: string }[] = [
  { key: 'on', name: 'On a day' },
  { key: 'before', name: 'Before a day' },
  { key: 'after', name: 'After a day' },
];

/** The date word a period writes today: fixed, `after:` the day before it starts. */
const periodWord = (period: Period, now: CalendarDay): DateWord => ({
  key: 'after',
  day: dayValue(period.dayBefore(now)),
});

/** The period the date word `date` still names on the day `now`, if any. */
function periodOf(date: DateWord | undefined, now: CalendarDay): Period | undefined {
  return (
    date &&
    periods.find((period) => periodWord(period, now).day === date.day && date.key === 'after')
  );
}

/**
 * The Date button's label for the date word `date` on the day `now`: the period while it still
 * matches the written day, else the key and the day ("Date: after 14 Sep"); "Date" with none.
 * Without `now` (the page drawn on the server) it never names a period.
 */
function dateLabel(date: DateWord | undefined, now: CalendarDay | undefined): string {
  if (!date) return 'Date';
  const period = now && periodOf(date, now);
  return period?.name ?? `Date: ${date.key} ${shortDay(date.day, now?.year)}`;
}

const neverChanges = () => () => undefined;

/**
 * The day it is now in the browser, or none while the page is drawn on the server and hydrated:
 * the server's day can differ from the viewer's (another time zone, or midnight passing between
 * the two), so only the browser names it.
 */
export function useToday(): CalendarDay | undefined {
  const day = useSyncExternalStore(
    neverChanges,
    () => dayValue(today()),
    () => undefined,
  );
  return day === undefined ? undefined : (dayOf(day) ?? undefined);
}

/**
 * One choice of the Date menu's list: whether it is `checked`, whether picking it `adds` a date
 * word (not at the key word cap), and for a day choice, which opens the calendar, the `day` the
 * words hold for it (`null` for none).
 */
interface DateChoice {
  name: string;
  checked: boolean;
  adds: boolean;
  day?: string | null;
  pick: () => void;
}

/**
 * What the Date menu's parts work from: the date word the words hold (`ticked`) and whether they
 * hold any (`holdsAny`), the day it is `now`, and the menu's `change`.
 */
interface DateState extends Pick<Ticks<DateWord | undefined>, 'ticked' | 'holdsAny'> {
  now: CalendarDay;
  change: FilterChange;
}

/**
 * The Date menu's list: Any time, the periods, then On / Before / After a day, the one the words
 * hold (`ticked`) checked. A period writes its fixed day at once; a day choice opens the calendar
 * (`onPickDay`). ↑ and ↓ move, Enter or Space picks. At the key word cap, with no date word to
 * replace, it says so and adds none.
 */
function DateChoices({
  state: { ticked, holdsAny, now, change },
  onPickDay,
}: {
  state: DateState;
  onPickDay: (key: DateKey) => void;
}) {
  const { typed: boxText } = useSearchTyping();
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  // Full when a date word would be one key word too many: none is there to replace.
  const full = keyWordCount(setDate(boxText, { key: 'on', day: '2000-01-01' })) > keyWordsMost;
  const period = periodOf(ticked, now);

  const choices: DateChoice[] = [
    {
      name: 'Any time',
      checked: !holdsAny,
      adds: false,
      pick: () => {
        change((text) => setDate(text, undefined));
      },
    },
    ...periods.map((each) => ({
      name: each.name,
      checked: period === each,
      adds: true,
      pick: () => {
        change((text) => setDate(text, periodWord(each, now)));
      },
    })),
    ...dayChoices.map(({ key, name }) => {
      const holds = period === undefined && ticked?.key === key;
      return {
        name,
        checked: holds,
        adds: true,
        day: holds ? shortDay(ticked.day, now.year) : null,
        pick: () => {
          onPickDay(key);
        },
      };
    }),
  ];
  const pick = (index: number) => {
    const choice = choices[index];
    if (!choice || (full && choice.adds)) return;
    choice.pick();
  };

  return (
    <>
      {full && <p className="px-2.5 py-1.5 text-ink-3">{keyWordsFullNote}</p>}
      <ul
        id={listId}
        role="listbox"
        aria-label="Date"
        tabIndex={0}
        ref={focusOnShow}
        aria-activedescendant={optionId(active)}
        onKeyDown={(event) => {
          const next = arrowStep(event.key, active, choices.length);
          if (next !== undefined) setActive(next);
          else if (event.key === 'Enter') pick(active);
          else if (event.key !== ' ') return;
          event.preventDefault();
        }}
        onKeyUp={(event) => {
          // Space picks as it is let go: picked on its way down, a calendar's day focused in its
          // place would take the key up as a click.
          if (event.key !== ' ') return;
          event.preventDefault();
          pick(active);
        }}
        className="outline-none"
      >
        {choices.map((choice, index) => (
          <MenuOption
            key={choice.name}
            id={optionId(index)}
            active={index === active}
            checked={choice.checked}
            onActive={() => {
              setActive(index);
            }}
            onPick={() => {
              setActive(index);
              pick(index);
            }}
          >
            <Check
              aria-hidden
              className={cn('size-4 shrink-0 text-accent', !choice.checked && 'invisible')}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={cn('truncate', full && choice.adds && 'text-ink-3')}>
                {choice.name}
              </span>
              {typeof choice.day === 'string' && (
                <span className="text-label text-ink-3">{choice.day}</span>
              )}
            </span>
            {choice.day !== undefined && (
              <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
            )}
          </MenuOption>
        ))}
      </ul>
    </>
  );
}

/**
 * The Date menu's content: its list, or the calendar while a day is being picked for `picking`
 * (On, Before or After), starting from the day the words hold for that choice. A picked day writes
 * its word and goes back to the list; the calendar's Clear means "Any time"; Esc goes back. Leaving the menu
 * forgets the calendar (`onPicking(undefined)`).
 */
function DateMenu({
  state,
  picking,
  onPicking,
}: {
  state: DateState;
  picking: DateKey | undefined;
  onPicking: (key: DateKey | undefined) => void;
}) {
  const { ticked, now, change } = state;
  useEffect(
    () => () => {
      onPicking(undefined);
    },
    [onPicking],
  );
  // The day the words hold for this very choice, not a period's.
  const shown = ticked?.key === picking && !periodOf(ticked, now) ? ticked : undefined;
  if (picking === undefined) return <DateChoices state={state} onPickDay={onPicking} />;
  return (
    <div ref={focusDayOnShow}>
      <Calendar
        value={shown ? dayOf(shown.day) : null}
        onPick={(day) => {
          change((text) => setDate(text, { key: picking, day: dayValue(day) }));
          onPicking(undefined);
        }}
        onClear={() => {
          change((text) => setDate(text, undefined));
          onPicking(undefined);
        }}
        onClose={() => {
          onPicking(undefined);
        }}
      />
    </div>
  );
}

/**
 * The Date button of the search page's filter row, for the uploaded date: its tick read from the
 * search words of the search that last ran. One date word at a time; a period is written as a fixed
 * day and named while it still matches today ("Last 30 days"), else shown as written ("Date: after
 * 14 Sep").
 */
export function DateFilter() {
  const { ran } = useSearchTyping();
  const [picking, setPicking] = useState<DateKey>();
  const { ticked, onlyInBox, holdsAny } = readDate(ran);
  const now = useToday();
  return (
    <FilterMenu
      name="Date"
      label={dateLabel(ticked, now)}
      ticked={[]}
      active={holdsAny}
      onlyInBox={onlyInBox && picking === undefined}
      words="date words"
      onClear={holdsAny && picking === undefined ? clearDates : undefined}
    >
      {(change) => (
        <DateMenu
          state={{ ticked, holdsAny, now: now ?? today(), change }}
          picking={picking}
          onPicking={setPicking}
        />
      )}
    </FilterMenu>
  );
}
