'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { NamedUser } from '@/components/named-user';
import type { UserField, ValueUser } from '@/field-values';
import { useTeammates } from '@/components/documents/use-teammates';
import type { ListedUser } from '@/user-list';
import { asValueUser, type UserOption, userOptions, withPicked } from '@/user-values';

/** What the box hints at: adding to a many-user field, picking for an empty one, or changing its user. */
function placeholder(field: UserField, on: readonly ValueUser[]) {
  if (field.allowMultiple) return 'Add a teammate…';
  return on.length === 0 ? 'Pick a teammate…' : 'Change user…';
}

/**
 * The typing box of a user field's line, after its chips. Focusing it opens a glass drop-down under
 * the line (a bottom sheet on phones): "Me" first, then the active teammates from the user list, A
 * to Z, narrowed by what is typed; users already `on` the field never show, and more load as the
 * list scrolls. ↑ ↓ move, Enter or a click picks (the field's new full list goes to `onPick`), Esc
 * closes, and Backspace in the empty box asks `onRemoveLast` to remove the last user.
 */
export function UserPicker({
  field,
  on,
  me,
  onPick,
  onRemoveLast,
}: {
  field: UserField;
  on: readonly ValueUser[];
  me: ListedUser | undefined;
  onPick: (users: readonly ValueUser[]) => void;
  onRemoveLast: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { users, problem, answered, more, loadMore, onScroll } = useTeammates(typed, { open });
  const options = answered ? userOptions(users, on, typed, me) : [];
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const shownActive = Math.min(active, Math.max(0, options.length - 1));

  // Every teammate loaded so far is on the field already: the next page may hold more.
  useEffect(() => {
    if (open && answered && options.length === 0 && more) loadMore();
  });

  const pick = (option: UserOption) => {
    onPick(withPicked(field, on, option.user));
    setTyped('');
    setActive(0);
    if (!field.allowMultiple) setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && typed === '' && on.length > 0) {
      event.preventDefault();
      onRemoveLast();
      return;
    }
    if (event.key === 'Escape') {
      if (!open) return; // Esc on a closed box closes the panel, as anywhere else in it.
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation(); // The panel hears Esc on the document.
      setOpen(false);
      return;
    }
    const next = arrowStep(event.key, shownActive, options.length);
    if (next !== undefined) {
      event.preventDefault();
      setOpen(true);
      setActive(next);
      return;
    }
    const chosen = options[shownActive];
    if (event.key === 'Enter' && open && chosen) {
      event.preventDefault();
      pick(chosen);
    }
  };

  /** Narrows the drop-down to what is now typed, from its first option. */
  const search = (text: string) => {
    setTyped(text);
    setActive(0);
    setOpen(true);
  };

  return (
    <>
      <input
        value={typed}
        placeholder={placeholder(field, on)}
        aria-label={`Pick a user for ${field.name}`}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && options.length > 0 ? optionId(shownActive) : undefined}
        autoComplete="off"
        spellCheck={false}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        onChange={(event) => {
          search(event.target.value);
        }}
        onKeyDown={onKeyDown}
        className="h-7 min-w-24 flex-1 rounded-ctl bg-transparent px-1.5 text-right text-sm outline-none placeholder:text-ink-3 focus:text-left"
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 flex max-h-72 flex-col rounded-pop glass-strong p-1 text-sm shadow-xl max-md:fixed max-md:top-auto max-md:bottom-0 max-md:mt-0 max-md:max-h-[60dvh] max-md:rounded-b-none max-md:pb-[max(0.25rem,env(safe-area-inset-bottom))] max-md:shadow-2xl">
          <ul
            id={listId}
            role="listbox"
            aria-label={`Users for ${field.name}`}
            onScroll={onScroll}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            {options.map((option, index) => (
              <MenuOption
                key={option.user.id}
                id={optionId(index)}
                active={index === shownActive}
                onActive={() => {
                  setActive(index);
                }}
                onPick={() => {
                  pick(option);
                }}
              >
                <NamedUser user={asValueUser(option.user)} />
                {option.me && (
                  <span className="ml-auto shrink-0 rounded-full bg-hover px-2 py-0.5 text-xs text-ink-2">
                    Me
                  </span>
                )}
              </MenuOption>
            ))}
          </ul>
          {options.length === 0 && answered && !more && (
            <p className={cn('px-2.5 py-1.5', problem ? 'text-danger' : 'text-ink-3')}>
              {problem ?? 'No matching teammates'}
            </p>
          )}
        </div>
      )}
    </>
  );
}
