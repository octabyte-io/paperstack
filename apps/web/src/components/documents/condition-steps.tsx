'use client';

import { Button } from '@paperstack/ui/components/button';
import { Calendar } from '@paperstack/ui/components/calendar';
import { IconButton } from '@paperstack/ui/components/icon-button';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, ChevronLeft, ListFilter, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { FilterInput } from '@/components/documents/filter-controls';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { TagChip } from '@/components/tags/tag-chip';
import {
  type ConditionChoice,
  choiceKey,
  conditionChoices,
  conditionFrom,
  type ValueChoice,
} from '@/condition-choices';
import { timeZoneName } from '@/date-time-value';
import { dayOf, dayValue, showDay } from '@/date-value';
import { type Field, hasOptions } from '@/field-list';
import { optionsFound } from '@/field-values';
import type { FieldCondition } from '@/filter-address';

// The steps of building a condition in the filter field's drop-down, after the suggestions: the
// conditions the picked field's type offers, then a value box fitting the type. Each type's input
// plugs in here: a text box, a number box (two for "between"), the calendar (two days for
// "between"), an option checklist, a teammate search (its own file).

/** Where an option sits in the drop-down's list, and how the list's options are named and moved through. */
interface OptionPlaces {
  /** The place of the list's first option among every option in the drop-down. */
  first: number;
  active: number;
  optionId: (index: number) => string;
  onActive: (index: number) => void;
}

/** The fields offered for what is typed, under "Fields"; picking one starts a condition on it. */
export function FieldOptions({
  fields,
  places,
  onPick,
}: {
  fields: readonly Field[];
  places: OptionPlaces;
  onPick: (field: Field) => void;
}) {
  return fields.map((field, index) => {
    const place = places.first + index;
    return (
      <MenuOption
        key={field.id}
        id={places.optionId(place)}
        active={place === places.active}
        onActive={() => {
          places.onActive(place);
        }}
        onPick={() => {
          onPick(field);
        }}
      >
        <ListFilter aria-hidden className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.75} />
        <span className="min-w-0 truncate" title={field.name}>
          {field.name}
        </span>
      </MenuOption>
    );
  });
}

/** The step's heading: a back button and what is being built, such as "Vendor contains". */
function StepHeading({ text, onBack }: { text: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-1 px-1 pt-0.5 pb-1">
      <IconButton
        aria-label="Back"
        title="Back"
        onMouseDown={(event) => {
          event.preventDefault(); // Keeps the focus where it is.
        }}
        onClick={onBack}
      >
        <ChevronLeft aria-hidden className="size-4" />
      </IconButton>
      <p className="min-w-0 truncate font-medium">{text}</p>
    </div>
  );
}

/** The conditions `field` offers, as options; picking one goes on to its value (or adds it). */
export function ConditionOptions({
  field,
  listId,
  places,
  onPick,
  onBack,
}: {
  field: Field;
  listId: string;
  places: OptionPlaces;
  onPick: (choice: ConditionChoice) => void;
  onBack: () => void;
}) {
  return (
    <>
      <StepHeading text={field.name} onBack={onBack} />
      <ul id={listId} role="listbox" aria-label={`Conditions on ${field.name}`}>
        {conditionChoices(field).map((choice, index) => (
          <MenuOption
            key={choiceKey(choice)}
            id={places.optionId(index)}
            active={index === places.active}
            onActive={() => {
              places.onActive(index);
            }}
            onPick={() => {
              onPick(choice);
            }}
          >
            {choice.label}
          </MenuOption>
        ))}
      </ul>
    </>
  );
}

/**
 * The form of a value step: its heading ("Vendor contains", with a back button), the inputs
 * (`children`), the `problem` with the `values` given, and `confirm`. Confirming makes the
 * condition `choice` on `field` from `values` (`onAdd`), or says why not (`onProblem`); Esc goes
 * back (`onBack`).
 */
export function ValueForm({
  field,
  choice,
  values,
  problem,
  confirm,
  onProblem,
  onAdd,
  onBack,
  children,
}: {
  field: Field;
  choice: ConditionChoice;
  values: readonly string[];
  problem: string | undefined;
  confirm: string;
  onProblem: (problem: string) => void;
  onAdd: (condition: FieldCondition) => void;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const made = conditionFrom(field, choice, values);
        if ('problem' in made) onProblem(made.problem);
        else onAdd(made.condition);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onBack();
      }}
    >
      <StepHeading text={`${field.name} ${choice.label}`} onBack={onBack} />
      {children}
      {problem !== undefined && (
        <p role="alert" className="px-2.5 pb-1.5 text-danger">
          {problem}
        </p>
      )}
      <div className="flex justify-end px-2.5 pt-1 pb-1.5">
        <Button type="submit" variant="primary" size="sm">
          {confirm}
        </Button>
      </div>
    </form>
  );
}

/** The boxes each kind of value shows, by their names. */
const boxNames = { one: ['Value'], range: ['From', 'To'] } as const;

/**
 * The value of `choice` on `field`: a box fitting the field's type (two for a range), the problem
 * with what is typed, and "Add to filter". Enter adds; Esc goes back to the conditions. Changing a
 * chip's value starts from what it holds (`start`), and saving reads `confirm` ("Save").
 */
export function ValueStep({
  field,
  choice,
  start = [],
  confirm = 'Add to filter',
  onAdd,
  onBack,
}: {
  field: Field;
  choice: ConditionChoice & { takes: 'one' | 'range' };
  start?: readonly string[];
  confirm?: string;
  onAdd: (condition: FieldCondition) => void;
  onBack: () => void;
}) {
  const names = boxNames[choice.takes];
  const [typed, setTyped] = useState<string[]>(names.map((_, index) => start[index] ?? ''));
  const [problem, setProblem] = useState<string>();
  const number = field.type === 'number';
  return (
    <ValueForm
      field={field}
      choice={choice}
      values={typed}
      problem={problem}
      confirm={confirm}
      onProblem={setProblem}
      onAdd={onAdd}
      onBack={onBack}
    >
      <div className="flex items-center gap-2 px-2.5 pb-1.5">
        {names.map((name, index) => (
          <input
            key={name}
            aria-label={name}
            placeholder={number ? (choice.takes === 'range' ? name : 'Number') : 'Text'}
            inputMode={number ? 'decimal' : 'text'}
            autoFocus={index === 0}
            value={typed[index] ?? ''}
            onChange={(event) => {
              const { value } = event.target;
              setTyped((last) => last.map((text, at) => (at === index ? value : text)));
              setProblem(undefined);
            }}
            className={cn(
              'h-8 min-w-0 flex-1 rounded-ctl border border-line bg-surface px-2.5 outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/25',
              number && 'tabular-nums',
            )}
          />
        ))}
      </div>
    </ValueForm>
  );
}

/** Above this many options, the checklist has a search box. */
const optionsSearchedAbove = 10;

/** Focuses an element as it shows (React's `autoFocus` only reaches form controls). */
export const focusOnShow = (element: HTMLElement | null) => {
  element?.focus();
};

/**
 * The value of an option condition (`choice`) on the select or multi-select `field`: the options
 * picked so far as chips in their colors, each with an × taking it out, then a checklist of the
 * field's options as chips in their colors, in the admin's order (a search box over it once there
 * are more than 10). A click, Enter or Space ticks or unticks one; at least one is needed.
 * `confirm` ("Add to filter", or "Save" when changing a chip, which starts from the options it
 * picks, `start`) makes the condition; Esc goes back to the conditions.
 */
export function OptionsStep({
  field,
  choice,
  start = [],
  confirm = 'Add to filter',
  onAdd,
  onBack,
}: {
  field: Field;
  choice: ValueChoice;
  start?: readonly string[];
  confirm?: string;
  onAdd: (condition: FieldCondition) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<readonly string[]>(start);
  const [problem, setProblem] = useState<string>();
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const all = hasOptions(field) ? field.options : [];
  const searched = all.length > optionsSearchedAbove;
  const shown = hasOptions(field) && searched ? optionsFound(field, query) : all;
  const shownActive = Math.min(active, Math.max(0, shown.length - 1));
  const empty =
    all.length === 0
      ? 'This field has no options yet.'
      : shown.length === 0
        ? 'No matching options'
        : undefined;

  const toggle = (optionId: string) => {
    setPicked((last) =>
      last.includes(optionId) ? last.filter((p) => p !== optionId) : [...last, optionId],
    );
    setProblem(undefined);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const next = arrowStep(event.key, shownActive, shown.length);
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
      return;
    }
    const option = shown[shownActive];
    const ticks = event.key === 'Enter' || (event.key === ' ' && !searched);
    if (ticks && option) {
      event.preventDefault();
      toggle(option.id);
    }
  };
  // The search box takes the keys when there is one, else the checklist itself.
  const keys = {
    'aria-activedescendant': shown.length > 0 ? optionId(shownActive) : undefined,
    onKeyDown,
  };
  const chosen = picked.flatMap((pick) => all.filter(({ id }) => id === pick));

  return (
    <ValueForm
      field={field}
      choice={choice}
      values={picked}
      problem={problem}
      confirm={confirm}
      onProblem={setProblem}
      onAdd={onAdd}
      onBack={onBack}
    >
      {chosen.length > 0 && (
        <ul aria-label="Picked" className="flex flex-wrap gap-1 px-2.5 pb-1.5">
          {chosen.map((option) => (
            <li key={option.id} className="max-w-full min-w-0">
              <TagChip name={option.name} color={option.color} className="pr-0.5">
                <button
                  type="button"
                  aria-label={`Remove ${option.name}`}
                  title={`Remove ${option.name}`}
                  onMouseDown={(event) => {
                    event.preventDefault(); // Keeps the focus where it is.
                  }}
                  onClick={() => {
                    toggle(option.id);
                  }}
                  className="ml-0.5 grid size-4 shrink-0 place-items-center rounded-full hover:bg-hover"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </TagChip>
            </li>
          ))}
        </ul>
      )}
      {searched && (
        <div className="px-2.5 pb-1.5">
          <FilterInput
            value={query}
            placeholder="Find an option…"
            aria-label="Find an option"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            autoComplete="off"
            spellCheck={false}
            aria-controls={listId}
            autoFocus
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            {...keys}
          />
        </div>
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={`Options for ${field.name}`}
        aria-multiselectable
        {...(!searched && { tabIndex: 0, ref: focusOnShow, ...keys })}
        className="max-h-56 overflow-y-auto rounded-ctl outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        {shown.map((option, index) => (
          <MenuOption
            key={option.id}
            id={optionId(index)}
            active={index === shownActive}
            checked={picked.includes(option.id)}
            onActive={() => {
              setActive(index);
            }}
            onPick={() => {
              toggle(option.id);
            }}
          >
            <Check
              aria-hidden
              className={cn(
                'size-3.5 shrink-0 text-accent',
                !picked.includes(option.id) && 'invisible',
              )}
            />
            <TagChip name={option.name} color={option.color} />
          </MenuOption>
        ))}
      </ul>
      {empty !== undefined && <p className="px-2.5 py-1.5 text-ink-3">{empty}</p>}
    </ValueForm>
  );
}

/** Focuses the calendar's day that Tab reaches as it shows, so the arrow keys move at once. */
export const focusDayOnShow = (element: HTMLElement | null) => {
  element?.querySelector<HTMLButtonElement>('[role="grid"] button[tabindex="0"]')?.focus();
};

/**
 * The value of a day condition (`choice`) on the date or date and time `field`: the calendar, for
 * one day, or for "between" two days, a From and a To each showing its day in full, the calendar
 * picking the one chosen (From, then To). A date and time field's days run midnight to midnight in
 * the viewer's time zone, which is named. `confirm` ("Add to filter", or "Save" when changing a
 * chip, which starts from its days, `start`) makes the condition; Esc goes back to the conditions.
 */
export function DaysStep({
  field,
  choice,
  start = [],
  confirm = 'Add to filter',
  onAdd,
  onBack,
}: {
  field: Field;
  choice: ValueChoice & { takes: 'day' | 'days' };
  start?: readonly string[];
  confirm?: string;
  onAdd: (condition: FieldCondition) => void;
  onBack: () => void;
}) {
  const ends = choice.takes === 'day' ? (['Day'] as const) : (['From', 'To'] as const);
  const [days, setDays] = useState<string[]>(ends.map((_, index) => start[index] ?? ''));
  const [at, setAt] = useState(0);
  const [problem, setProblem] = useState<string>();
  const set = (index: number, value: string) => {
    setDays((last) => last.map((day, place) => (place === index ? value : day)));
    setProblem(undefined);
  };
  return (
    <ValueForm
      field={field}
      choice={choice}
      values={days}
      problem={problem}
      confirm={confirm}
      onProblem={setProblem}
      onAdd={onAdd}
      onBack={onBack}
    >
      {field.type === 'date_time' && (
        <p className="px-2.5 pb-1 text-label text-ink-3">Days in {timeZoneName()}</p>
      )}
      {ends.length > 1 && (
        <div className="flex gap-2 px-2.5 pb-1">
          {ends.map((end, index) => (
            <button
              key={end}
              type="button"
              aria-pressed={index === at}
              onClick={() => {
                setAt(index);
              }}
              className={cn(
                'flex min-w-0 flex-1 flex-col rounded-ctl border border-line bg-surface px-2.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                index === at && 'border-accent/60 ring-2 ring-accent/25',
              )}
            >
              <span className="text-label text-ink-3">{end}</span>
              <span className="truncate">{days[index] ? showDay(days[index]) : 'Pick a day'}</span>
            </button>
          ))}
        </div>
      )}
      <div ref={focusDayOnShow}>
        <Calendar
          key={at}
          value={dayOf(days[at] ?? '')}
          onPick={(day) => {
            set(at, dayValue(day));
            if (at + 1 < ends.length) setAt(at + 1);
          }}
          onClear={() => {
            set(at, '');
          }}
          onClose={onBack}
        />
      </div>
    </ValueForm>
  );
}
