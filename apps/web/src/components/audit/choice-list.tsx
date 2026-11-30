'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Check, Minus } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, type UIEvent, useId, useState } from 'react';
import { focusOnShow } from '@/components/documents/condition-steps';
import { FilterInput } from '@/components/documents/filter-controls';
import { arrowStep, MenuOption } from '@/components/menu-option';

/** One choice of a filter menu's list: drawn by `children`, ticked or not, picked by `pick`. */
export interface Choice {
  key: string;
  /** Ticked, not ticked, or `'some'` (an area with only some of its activities ticked). */
  checked: boolean | 'some';
  pick: () => void;
  children: ReactNode;
  /** A choice under a heading choice, set in a little. */
  inner?: boolean;
}

/**
 * The keys of a filter menu's list of `choices`: ↑ and ↓ move the active choice, Enter (or Space,
 * unless `typing` in a box) picks it. Put `onKeyDown` on whatever has the focus: the list, or the
 * box narrowing it.
 */
export function useChoiceKeys(choices: readonly Choice[], typing = false) {
  const [active, setActive] = useState(0);
  const listId = useId();
  const shown = Math.min(active, Math.max(choices.length - 1, 0));
  return {
    listId,
    active: shown,
    setActive,
    activeId: choices.length === 0 ? undefined : `${listId}-${String(shown)}`,
    onKeyDown: (event: KeyboardEvent) => {
      const next = arrowStep(event.key, shown, choices.length);
      if (next !== undefined) setActive(next);
      else if (event.key === 'Enter' || (event.key === ' ' && !typing)) choices[shown]?.pick();
      else return;
      event.preventDefault();
    },
  };
}

/**
 * A filter menu's list of `choices`, named `label`, each with its tick after it. Without a box
 * narrowing it (`focused`), the list takes the focus and the keys itself; `several` says more than
 * one choice can be ticked. `onScroll` hears the list scroll (to load more). A menu with a second
 * list after the first sends `start`, where its choices begin in `keys`.
 */
export function ChoiceList({
  label,
  choices,
  keys,
  focused = false,
  several = false,
  onScroll,
  start = 0,
}: {
  label: string;
  choices: readonly Choice[];
  keys: ReturnType<typeof useChoiceKeys>;
  focused?: boolean;
  several?: boolean;
  onScroll?: (event: UIEvent<HTMLElement>) => void;
  start?: number;
}) {
  return (
    <ul
      id={start === 0 ? keys.listId : undefined}
      role="listbox"
      aria-label={label}
      aria-multiselectable={several || undefined}
      onScroll={onScroll}
      {...(focused && {
        ref: focusOnShow,
        tabIndex: 0,
        'aria-activedescendant': keys.activeId,
        onKeyDown: keys.onKeyDown,
      })}
      className="rounded-ctl outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {choices.map((choice, at) => {
        const index = start + at;
        return (
          <MenuOption
            key={choice.key}
            id={`${keys.listId}-${String(index)}`}
            active={index === keys.active}
            checked={choice.checked === true}
            onActive={() => {
              keys.setActive(index);
            }}
            onPick={() => {
              keys.setActive(index);
              choice.pick();
            }}
          >
            <span className={cn('flex min-w-0 flex-1 items-center gap-2', choice.inner && 'pl-4')}>
              {choice.children}
            </span>
            {choice.checked === 'some' ? (
              <Minus aria-hidden className="size-4 shrink-0 text-accent" />
            ) : (
              <Check
                aria-hidden
                className={cn('size-4 shrink-0 text-accent', !choice.checked && 'invisible')}
              />
            )}
          </MenuOption>
        );
      })}
    </ul>
  );
}

/**
 * Whether a filter menu with a {@link ChoiceFinder} is `open`, and what is `typed` in its box:
 * opening or closing it (`onOpenChange`) empties the box; `close` closes it after a pick.
 */
export function useFinderMenu() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  return {
    open,
    typed,
    setTyped,
    onOpenChange: (opening: boolean) => {
      setTyped('');
      setOpen(opening);
    },
    close: () => {
      setOpen(false);
    },
  };
}

/**
 * The box at the top of a filter menu that narrows its {@link ChoiceList} (`keys`) as you type
 * (`typed`, changed through `onType`): it takes the focus and the list's keys.
 */
export function ChoiceFinder({
  typed,
  onType,
  keys,
  placeholder,
  label,
}: {
  typed: string;
  onType: (typed: string) => void;
  keys: ReturnType<typeof useChoiceKeys>;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="p-1.5">
      <FilterInput
        autoFocus
        value={typed}
        placeholder={placeholder}
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded
        aria-controls={keys.listId}
        aria-activedescendant={keys.activeId}
        onChange={(event) => {
          onType(event.target.value);
          keys.setActive(0);
        }}
        onKeyDown={keys.onKeyDown}
      />
    </div>
  );
}
