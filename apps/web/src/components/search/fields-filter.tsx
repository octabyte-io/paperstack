'use client';

import {
  addFieldCondition,
  clearFieldWords,
  type FieldWordCondition,
  fieldWordCount,
  fieldWordsMost,
  keyWordCount,
  keyWordsMost,
  readFieldWords,
  removeFieldCondition,
} from '@paperstack/search-words';
import { Plus } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { FieldOptions } from '@/components/documents/condition-steps';
import { ConditionChip } from '@/components/documents/condition-chip';
import { arrowStep } from '@/components/menu-option';
import { ConditionWalk, useConditionWalk } from '@/components/documents/condition-walk';
import { FilterInput } from '@/components/documents/filter-controls';
import { type FilterChange, FilterMenu, keyWordsFullNote } from '@/components/search/filter-menu';
import { useSearchTyping } from '@/components/search/search-typing';
import { matchingFields } from '@/condition-choices';
import { chipText } from '@/field-chip';
import type { Field } from '@/field-list';
import { drawnCondition, wordCondition, wordUsers } from '@/search-field-words';
import type { ListedUser } from '@/user-list';

/** The note when the search words hold as many field words as a search takes. */
const fieldWordsFullNote = `A search holds at most ${String(fieldWordsMost)} field words`;

/**
 * Why the search words `text` hold too many words: as many as a search takes (`reached`, so no
 * more can be added), or more than that; none when they don't.
 */
function capNote(text: string, reached: boolean): string | undefined {
  const over = (count: number, most: number) => (reached ? count >= most : count > most);
  if (over(keyWordCount(text), keyWordsMost)) return keyWordsFullNote;
  if (over(fieldWordCount(text), fieldWordsMost)) return fieldWordsFullNote;
  return undefined;
}

/**
 * The Fields menu's content: each drawn field word as a line with an × cutting it out of the box,
 * then "Add a condition", which lists the fields (narrowed as you type), then walks the field →
 * condition → value steps and writes the condition as field words at the end of the box. At the
 * caps it says so and adds no more, removing still allowed.
 */
function FieldConditions({
  fields,
  users,
  me,
  drawn,
  change,
}: {
  fields: readonly Field[];
  users: readonly ListedUser[];
  me: ListedUser | undefined;
  drawn: readonly FieldWordCondition<Field>[];
  change: FilterChange;
}) {
  const { typed: boxText } = useSearchTyping();
  const [adding, setAdding] = useState(false);
  const [narrow, setNarrow] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const wordNamed = wordUsers(users);
  // Why the last condition built was not added: it would go past a cap.
  const [refused, setRefused] = useState<string>();
  const full = capNote(boxText, true);
  const shown = matchingFields(fields, narrow);

  const walk = useConditionWalk({
    fields,
    focus: () => box.current?.focus(),
    onDone: (condition) => {
      setAdding(false);
      setNarrow('');
      const words = wordCondition(condition, fields, users);
      if (!words) return;
      const over = capNote(addFieldCondition(boxText, words), false);
      if (over === undefined) change((text) => addFieldCondition(text, words));
      else setRefused(over);
    },
    onLeave: () => {
      setActive(0);
      box.current?.focus();
    },
  });

  const onKey = (key: string): boolean => {
    if (walk.at) return walk.onKey(key, narrow);
    const field = shown[active];
    const next = arrowStep(key, active, shown.length);
    if (next !== undefined) setActive(next);
    else if (key === 'Enter' && field) walk.start(field);
    else return false;
    return true;
  };

  if (!adding) {
    return (
      <>
        {drawn.length > 0 && (
          <ul aria-label="Field words" className="py-0.5">
            {drawn.map((condition) => {
              const text = chipText(fields, drawnCondition(condition, users), users);
              return (
                <li key={text} className="px-2.5 py-1">
                  <ConditionChip
                    text={text}
                    className="max-w-full"
                    remove={{
                      label: `Remove ${text}`,
                      title: 'Remove',
                      onClick: () => {
                        change((typed) =>
                          removeFieldCondition(typed, condition, fields, wordNamed),
                        );
                      },
                    }}
                  >
                    {text}
                  </ConditionChip>
                </li>
              );
            })}
          </ul>
        )}
        {refused !== undefined && full === undefined && (
          <p className="px-2.5 py-1.5 text-ink-3">{refused}</p>
        )}
        {full === undefined ? (
          <button
            type="button"
            autoFocus
            onClick={() => {
              setAdding(true);
              setActive(0);
              setRefused(undefined);
            }}
            className="flex w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover"
          >
            <Plus aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
            Add a condition
          </button>
        ) : (
          <p className="px-2.5 py-1.5 text-ink-3">{full}</p>
        )}
      </>
    );
  }
  return (
    <>
      {!walk.at?.choice && (
        <div className="p-1.5">
          <FilterInput
            ref={box}
            autoFocus
            value={narrow}
            placeholder="Find a field…"
            aria-label="Find a field"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={
              walk.at ? optionId(walk.active) : active < shown.length ? optionId(active) : undefined
            }
            onChange={(event) => {
              setNarrow(event.target.value);
              setActive(0);
              walk.stop();
            }}
            onKeyDown={(event) => {
              if (onKey(event.key)) event.preventDefault();
            }}
          />
        </div>
      )}
      {walk.at ? (
        <ConditionWalk walk={walk} listId={listId} me={me} users={users} />
      ) : (
        <>
          <ul id={listId} role="listbox" aria-label="Fields">
            <FieldOptions
              fields={shown}
              places={{ first: 0, active, optionId, onActive: setActive }}
              onPick={walk.start}
            />
          </ul>
          {shown.length === 0 && (
            <p className="px-2.5 py-1.5 text-ink-3">
              {fields.length === 0 ? 'No fields yet.' : 'No field matches.'}
            </p>
          )}
        </>
      )}
    </>
  );
}

/**
 * The Fields button of the search page's filter row: the field words of the search that last ran
 * it can draw, matched by name against the organization's `fields` (`'failed'` when they could not
 * be loaded) and `users` (who user fields name; `me` is offered first in their walk). Labelled
 * by the fields they are on ("Fields: Customer +1"). A failed list says `tooManyRequests` when the
 * flood limit refused it.
 */
export function FieldsFilter({
  fields,
  users,
  me,
  tooManyRequests,
}: {
  fields: readonly Field[] | 'failed';
  users: readonly ListedUser[];
  me: ListedUser | undefined;
  tooManyRequests?: string | undefined;
}) {
  const { ran } = useSearchTyping();
  const ticks = readFieldWords(ran, fields === 'failed' ? [] : fields, wordUsers(users));
  return (
    <FilterMenu
      name="Fields"
      ticked={ticks.drawn.map(({ field }) => field.name)}
      active={ticks.holdsAny}
      onlyInBox={ticks.onlyInBox}
      words="field words"
      onClear={ticks.holdsAny ? clearFieldWords : undefined}
    >
      {(change) =>
        fields === 'failed' ? (
          <p className="px-2.5 py-1.5 text-danger">
            {tooManyRequests ?? 'Fields could not be loaded. Reload the page.'}
          </p>
        ) : (
          <FieldConditions
            fields={fields}
            users={users}
            me={me}
            drawn={ticks.drawn}
            change={change}
          />
        )
      }
    </FilterMenu>
  );
}
