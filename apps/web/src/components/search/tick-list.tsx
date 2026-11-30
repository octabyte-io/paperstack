'use client';

import {
  clearKey,
  keyWordCount,
  keyWordsMost,
  type MenuKey,
  readTicks,
  tickValue,
  untickValue,
} from '@paperstack/search-words';
import { cn } from '@paperstack/ui/lib/cn';
import { Check } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { FilterInput } from '@/components/documents/filter-controls';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { type FilterChange, FilterMenu, keyWordsFullNote } from '@/components/search/filter-menu';
import { useSearchTyping } from '@/components/search/search-typing';

/** A choice of a menu: how it is told apart in the list, and the `name` it is shown by. */
export interface TickChoice {
  id: string;
  name: string;
}

/** The box narrowing a long list as you type: its hint and its name. */
interface FindBox {
  placeholder: string;
  label: string;
  /** What the list says when nothing matches what is typed. */
  noMatch: string;
}

/** How a menu's list of choices is drawn and written. */
interface ListShape<Choice extends TickChoice> {
  /** The value a choice's word writes (its `name` when left out). */
  wordOf?: (choice: Choice) => string;
  /** With it, a box at the top narrows the list as you type; without, the list takes the focus. */
  find?: FindBox | undefined;
  /** The text the find box narrows by (its `name` when left out). */
  textOf?: (choice: Choice) => string;
  /** Draws a choice, `dimmed` when ticking it would go past the key word cap. */
  children: (choice: Choice, dimmed: boolean) => ReactNode;
}

const byName = (choice: TickChoice) => choice.name;

/**
 * A menu's list of `choices` for its `menuKey`, named `label`, each drawn by `children` and ticked
 * when in `ticked`. With `find`, a box at the top narrows the list as you type (by `textOf`);
 * without, the list itself takes the focus. ↑ and ↓ move, Enter (or Space, in an empty box) or a
 * click ticks or unticks: a word written into the box, or cut out (see the search-words package).
 * At the key word cap it says so and adds no new key word, unticking and joining a value to a
 * comma word still allowed.
 */
function TickList<Choice extends TickChoice>({
  menuKey,
  label,
  choices,
  ticked,
  change,
  find,
  wordOf = byName,
  textOf = byName,
  children,
}: ListShape<Choice> & {
  menuKey: MenuKey;
  label: string;
  choices: readonly Choice[];
  ticked: readonly Choice[];
  change: FilterChange;
}) {
  const { typed: boxText } = useSearchTyping();
  const [narrow, setNarrow] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const looked = narrow.trim().toLowerCase();
  const shown = choices.filter((choice) => textOf(choice).toLowerCase().includes(looked));
  const isTicked = (choice: Choice) => ticked.some((each) => each.id === choice.id);
  // Whether ticking `choice` would be one key word too many (joining a comma word adds none).
  const blocked = (choice: Choice) =>
    !isTicked(choice) && keyWordCount(tickValue(boxText, menuKey, wordOf(choice))) > keyWordsMost;
  const full = choices.some(blocked);
  const activeId = active < shown.length ? optionId(active) : undefined;
  const list = useRef<HTMLUListElement>(null);
  const focusList = !find;
  useEffect(() => {
    // Without a box, the list takes the focus and the keys itself.
    if (focusList) list.current?.focus();
  }, [focusList]);

  const toggle = (choice: Choice) => {
    if (isTicked(choice)) change((text) => untickValue(text, menuKey, wordOf(choice)));
    else if (!blocked(choice)) change((text) => tickValue(text, menuKey, wordOf(choice)));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const at = shown[active];
    const next = arrowStep(event.key, active, shown.length);
    if (next !== undefined) setActive(next);
    else if ((event.key === 'Enter' || (event.key === ' ' && narrow === '')) && at) toggle(at);
    else return;
    event.preventDefault();
  };

  return (
    <>
      {find && (
        <div className="p-1.5">
          <FilterInput
            autoFocus
            value={narrow}
            placeholder={find.placeholder}
            aria-label={find.label}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={activeId}
            onChange={(event) => {
              setNarrow(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
      )}
      {full && <p className="px-2.5 py-1.5 text-ink-3">{keyWordsFullNote}</p>}
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-label={label}
        aria-multiselectable
        {...(focusList && {
          tabIndex: 0,
          'aria-activedescendant': activeId,
          onKeyDown,
        })}
        className="rounded-ctl outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        {shown.map((choice, index) => (
          <MenuOption
            key={choice.id}
            id={optionId(index)}
            active={index === active}
            checked={isTicked(choice)}
            onActive={() => {
              setActive(index);
            }}
            onPick={() => {
              toggle(choice);
            }}
          >
            {children(choice, blocked(choice))}
            <Check
              aria-hidden
              className={cn('size-4 shrink-0 text-accent', !isTicked(choice) && 'invisible')}
            />
          </MenuOption>
        ))}
      </ul>
      {find && shown.length === 0 && choices.length > 0 && (
        <p className="px-2.5 py-1.5 text-ink-3">{find.noMatch}</p>
      )}
    </>
  );
}

/**
 * The button of the search page's filter row for the built-in key `menuKey`, named `name`: its
 * ticks read from the search words of the search that last ran, matched by the word each of
 * `choices` writes, ignoring case; labelled by the ticked choices' names. Its menu is the list of
 * `choices` (see {@link TickList}), then `below`; `instead` takes the list's place (the choices
 * could not be loaded). `words` names the key's words in the "only in the search box" line.
 */
export function KeyFilter<Choice extends TickChoice>({
  name,
  menuKey,
  words,
  choices,
  below,
  instead,
  ...shape
}: ListShape<Choice> & {
  name: string;
  menuKey: MenuKey;
  words: string;
  choices: readonly Choice[];
  below?: ReactNode;
  instead?: ReactNode;
}) {
  const { ran } = useSearchTyping();
  const wordOf = shape.wordOf ?? byName;
  const written = choices.map((choice) => ({ name: wordOf(choice), choice }));
  const ticks = readTicks(ran, menuKey, written);
  const ticked = ticks.ticked.map(({ choice }) => choice);
  return (
    <FilterMenu
      name={name}
      ticked={ticked.map(byName)}
      active={ticks.holdsAny}
      onlyInBox={ticks.onlyInBox}
      words={words}
      onClear={ticks.holdsAny ? (text) => clearKey(text, menuKey) : undefined}
    >
      {(change) =>
        instead ?? (
          <>
            <TickList
              menuKey={menuKey}
              label={name}
              choices={choices}
              ticked={ticked}
              change={change}
              {...shape}
            />
            {below}
          </>
        )
      }
    </FilterMenu>
  );
}
