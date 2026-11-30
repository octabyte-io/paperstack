'use client';

import { Button } from '@paperstack/ui/components/button';
import { type KeyboardEvent, useId, useState } from 'react';
import { LevelMenu } from '@/components/folders/level-menu';
import { arrowStep, MenuOption } from '@/components/menu-option';
import { NamedUser } from '@/components/named-user';
import { type FolderAccess, peopleToAdd, type NameablePerson } from '@/folder-access';
import { type FolderLevel, reaches } from '@/levels';

/**
 * The add line at the top of the "Who has access" panel: a person box, a level menu (Can view to
 * start with) and Add. Focusing or typing in the box lists, right under it on the panel's solid
 * content, the people it may add ({@link peopleToAdd}), narrowed by what is typed. ↑ ↓ move, Enter
 * or a click picks one, Esc closes the list; Add names the person picked at the level (`onAdd`).
 */
export function AddPeople({
  access,
  disabled,
  onAdd,
}: {
  access: FolderAccess;
  disabled: boolean;
  onAdd: (user: NameablePerson['user'], level: FolderLevel) => void;
}) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<NameablePerson>();
  const [level, setLevel] = useState<FolderLevel>('view');
  const listId = useId();
  const options = peopleToAdd(access, typed);
  const shownActive = Math.min(active, Math.max(0, options.length - 1));
  const optionId = (index: number) => `${listId}-${String(index)}`;
  // Someone picked after choosing a level past their role's reach gets the most it allows.
  const shownLevel = picked && !reaches(picked.maxLevel, level) ? picked.maxLevel : level;

  const pick = (seer: NameablePerson) => {
    setPicked(seer);
    setTyped(seer.user.name);
    setOpen(false);
    setActive(0);
  };
  const add = () => {
    if (!picked) return;
    onAdd(picked.user, shownLevel);
    setPicked(undefined);
    setTyped('');
    setLevel('view');
  };
  // ↑ ↓ move, Enter picks the active one, Esc closes the list (and not the panel, which hears Esc too).
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = arrowStep(event.key, shownActive, options.length);
    const chosen = options[shownActive];
    if (next !== undefined) {
      setOpen(true);
      setActive(next);
    } else if (event.key === 'Enter' && open && chosen) pick(chosen);
    else if (event.key === 'Enter' && picked) add();
    else if (event.key === 'Escape' && open) {
      setOpen(false);
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
    } else return;
    event.preventDefault();
  };

  return (
    <div>
      <div className="flex items-center gap-1.5">
        <input
          value={typed}
          placeholder="Add people…"
          aria-label="Add people"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && options.length > 0 ? optionId(shownActive) : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => {
            setTyped(event.target.value);
            setPicked(undefined);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
          }}
          className="h-10 min-w-0 flex-1 rounded-ctl border border-line bg-surface px-3 text-sm outline-none placeholder:text-ink-3 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60 md:h-9"
        />
        <LevelMenu
          level={shownLevel}
          maxLevel={picked?.maxLevel}
          label="Level to give"
          disabled={disabled}
          onPick={setLevel}
        />
        <Button disabled={disabled || !picked} onClick={add}>
          Add
        </Button>
      </div>
      {open && (
        <div className="mt-1 rounded-panel border border-line bg-surface p-1 text-sm shadow-sm">
          <ul
            id={listId}
            role="listbox"
            aria-label="People to add"
            className="max-h-60 overflow-y-auto"
          >
            {options.map((seer, index) => (
              <MenuOption
                key={seer.user.id}
                id={optionId(index)}
                active={index === shownActive}
                onActive={() => {
                  setActive(index);
                }}
                onPick={() => {
                  pick(seer);
                }}
              >
                <NamedUser user={seer.user} />
              </MenuOption>
            ))}
          </ul>
          {options.length === 0 && (
            <p className="px-2.5 py-1.5 text-ink-3">
              {typed.trim() === '' ? 'No one else can be added here.' : 'No matching people'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
