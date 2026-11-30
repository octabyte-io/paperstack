'use client';

import { Avatar } from '@paperstack/ui/components/avatar';
import {
  type Choice,
  ChoiceFinder,
  ChoiceList,
  useChoiceKeys,
  useFinderMenu,
} from '@/components/audit/choice-list';
import { FilterButton } from '@/components/filter-button';
import { MenuClear } from '@/components/search/filter-menu';
import type { TokenPerson } from '@/organization-access-tokens';

/**
 * The Person drop-down of Settings → Access tokens: everyone on the team (`people`), narrowed by
 * the box at the top as you type. Picking one asks `onPick` to show only their tokens; "Clear"
 * shows everyone's again. `picked` is the one shown now.
 */
export function TokenPersonMenu({
  people,
  picked,
  onPick,
}: {
  people: readonly TokenPerson[];
  picked: TokenPerson | undefined;
  onPick: (person: TokenPerson | undefined) => void;
}) {
  const menu = useFinderMenu();
  const pick = (person: TokenPerson | undefined) => {
    menu.close();
    onPick(person);
  };
  const looked = menu.typed.trim().toLowerCase();
  const choices: Choice[] = people
    .filter(({ name, email }) => `${name} ${email}`.toLowerCase().includes(looked))
    .map((person) => ({
      key: person.membershipId,
      checked: picked?.membershipId === person.membershipId,
      pick: () => {
        pick(person);
      },
      children: (
        <span className="flex min-w-0 items-center gap-2">
          <Avatar name={person.name} size="sm" />
          <span className="min-w-0">
            <span className="block truncate">{person.name}</span>
            <span className="block truncate text-xs text-ink-3">{person.email}</span>
          </span>
        </span>
      ),
    }));
  const keys = useChoiceKeys(choices, true);

  return (
    <FilterButton
      name="Person"
      label={picked ? `Person: ${picked.name}` : 'Person'}
      active={picked !== undefined}
      open={menu.open}
      onOpenChange={menu.onOpenChange}
    >
      <ChoiceFinder
        typed={menu.typed}
        onType={menu.setTyped}
        keys={keys}
        placeholder="Find a person…"
        label="Find a person"
      />
      <div className="max-h-72 overflow-y-auto">
        <ChoiceList label="People" choices={choices} keys={keys} />
      </div>
      {choices.length === 0 && <p className="px-2.5 py-1.5 text-ink-3">No matching people</p>}
      {picked !== undefined && (
        <MenuClear
          onClick={() => {
            pick(undefined);
          }}
        />
      )}
    </FilterButton>
  );
}
