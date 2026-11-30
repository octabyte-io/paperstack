'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Check, X } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { ValueForm } from '@/components/documents/condition-steps';
import { useTeammates } from '@/components/documents/use-teammates';
import { FilterInput } from '@/components/documents/filter-controls';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { NamedUser, type UserRef } from '@/components/named-user';
import type { ValueChoice } from '@/condition-choices';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import type { ListedUser } from '@/user-list';
import { type UserOption, userOptions } from '@/user-values';

/** What a condition holds for a teammate option: `me` for the signed-in user, else their id. */
const pickOf = (option: UserOption) => (option.me ? 'me' : option.user.id);

/** A picked user as their chip shows them: "Me", or by name from `known` ("A teammate" if unknown). */
function pickedUser(pick: string, known: ReadonlyMap<string, ListedUser>): UserRef {
  if (pick === 'me') return { id: pick, name: 'Me', deactivated: false };
  return known.get(pick) ?? { id: pick, name: 'A teammate', deactivated: false };
}

/**
 * The value of a user condition (`choice`) on `field`: the users picked so far as chips, each
 * with an × removing them, then a teammate search over the organization's users, deactivated
 * ones too (greyed and marked "Deactivated"): "Me" (`me`) first, then the users whose names hold
 * what is typed, A to Z, more loading as the list scrolls. A click or Enter picks or unpicks one;
 * several can be picked. "Me" is kept as `me`, meaning whoever reads the filter. `confirm` ("Add
 * to filter", or "Save" when changing a chip, which starts from the users it names, `start`)
 * makes the condition; Esc goes back to the conditions. `users` names the users `start` holds.
 */
export function UsersStep({
  field,
  choice,
  start = [],
  me,
  users,
  confirm = 'Add to filter',
  onAdd,
  onBack,
}: {
  field: Field;
  choice: ValueChoice;
  start?: readonly string[];
  me: ListedUser | undefined;
  users: readonly ListedUser[];
  confirm?: string;
  onAdd: (condition: FieldCondition) => void;
  onBack: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<readonly string[]>(start);
  const [problem, setProblem] = useState<string>();
  // Everyone the step can name: the user list, and each user found since.
  const [known, setKnown] = useState<ReadonlyMap<string, ListedUser>>(
    () => new Map(users.map((user) => [user.id, user])),
  );
  const {
    users: found,
    problem: unlisted,
    answered,
    more,
    onScroll,
  } = useTeammates(typed, { open: true, withDeactivated: true });
  const options = answered ? userOptions(found, [], typed, me) : [];
  const shownActive = Math.min(active, Math.max(0, options.length - 1));
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;

  const toggle = (option: UserOption) => {
    const pick = pickOf(option);
    setKnown((last) => new Map(last).set(option.user.id, option.user));
    setPicked((last) => (last.includes(pick) ? last.filter((p) => p !== pick) : [...last, pick]));
    setProblem(undefined);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = arrowStep(event.key, shownActive, options.length);
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
      return;
    }
    const option = options[shownActive];
    if (event.key === 'Enter' && option) {
      event.preventDefault();
      toggle(option);
    }
  };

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
      {picked.length > 0 && (
        <ul aria-label="Picked" className="flex flex-wrap gap-1 px-2.5 pb-1.5">
          {picked.map((pick) => {
            const user = pickedUser(pick, known);
            return (
              <li
                key={pick}
                className="inline-flex max-w-full items-center gap-0.5 rounded-full bg-hover py-0.5 pr-0.5 pl-0.5"
              >
                <NamedUser user={user} compact />
                <button
                  type="button"
                  aria-label={`Remove ${user.name}`}
                  title="Remove"
                  onMouseDown={(event) => {
                    event.preventDefault(); // Keeps the focus in the search box.
                  }}
                  onClick={() => {
                    setPicked((last) => last.filter((p) => p !== pick));
                  }}
                  className="grid size-5 shrink-0 place-items-center rounded-full text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="px-2.5 pb-1.5">
        <FilterInput
          value={typed}
          placeholder="Find a teammate…"
          aria-label="Find a teammate"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={options.length > 0 ? optionId(shownActive) : undefined}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={`Users for ${field.name}`}
        aria-multiselectable
        onScroll={onScroll}
        className="max-h-56 overflow-y-auto"
      >
        {options.map((option, index) => (
          <MenuOption
            key={option.user.id}
            id={optionId(index)}
            active={index === shownActive}
            checked={picked.includes(pickOf(option))}
            onActive={() => {
              setActive(index);
            }}
            onPick={() => {
              toggle(option);
            }}
          >
            <Check
              aria-hidden
              className={cn(
                'size-3.5 shrink-0 text-accent',
                !picked.includes(pickOf(option)) && 'invisible',
              )}
            />
            <NamedUser user={option.user} />
            {option.me && (
              <span className="ml-auto shrink-0 rounded-full bg-hover px-2 py-0.5 text-xs text-ink-2">
                Me
              </span>
            )}
          </MenuOption>
        ))}
      </ul>
      {options.length === 0 && answered && !more && (
        <p className={cn('px-2.5 py-1.5', unlisted ? 'text-danger' : 'text-ink-3')}>
          {unlisted ?? 'No matching teammates'}
        </p>
      )}
    </ValueForm>
  );
}
