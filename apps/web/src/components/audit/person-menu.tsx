'use client';

import { cn } from '@paperstack/ui/lib/cn';
import {
  type Choice,
  ChoiceFinder,
  ChoiceList,
  useChoiceKeys,
  useFinderMenu,
} from '@/components/audit/choice-list';
import {
  type InstalledPlugin,
  useInstalledPlugins,
} from '@/components/audit/use-installed-plugins';
import { useTeammates } from '@/components/documents/use-teammates';
import { FilterButton } from '@/components/filter-button';
import { NamedUser } from '@/components/named-user';
import { MenuClear } from '@/components/search/filter-menu';
import { pluginDoer } from '@/audit-entry';

/** The doers that aren't a person in the user list, by what the address writes and their name. */
const fixedDoers = [
  { doer: 'me', name: 'Me' },
  { doer: 'system', name: 'System' },
  { doer: 'not_signed_in', name: 'Not signed in' },
] as const;

/** The plugins installed now, then those `named` by the entries loaded, each once. */
function pluginsOf(
  installed: readonly InstalledPlugin[] | undefined,
  named: readonly InstalledPlugin[],
): InstalledPlugin[] {
  const all = [...(installed ?? []), ...named];
  return all.filter(({ name }, index) => all.findIndex((plugin) => plugin.name === name) === index);
}

/**
 * The Person drop-down of the audit log's filter bar, labelled `label` ("Person", or "Person: Sara
 * Hill"): "Me", System and Not signed in, then everyone in the user list by their current name,
 * deactivated people marked (more load as the list scrolls), then a Plugins group: the plugins
 * installed now and any others the loaded entries name (`plugins`), so an uninstalled plugin's
 * work can still be found. The box at the top narrows them all as you type. Picking one asks
 * `onPick` to show only what they did (with their name, for the chip) and closes; "Clear" takes
 * the filter out. `doer` is the one picked now.
 */
export function PersonMenu({
  doer,
  label,
  plugins,
  onPick,
}: {
  doer: string | undefined;
  label: string;
  plugins: readonly InstalledPlugin[];
  onPick: (doer: string | undefined, name?: string) => void;
}) {
  const menu = useFinderMenu();
  const { typed } = menu;
  const installed = useInstalledPlugins(menu.open);
  const { users, problem, answered, onScroll } = useTeammates(typed, {
    open: menu.open,
    withDeactivated: true,
  });
  const pick = (picked: string | undefined, name?: string) => {
    menu.close();
    onPick(picked, name);
  };
  const looked = typed.trim().toLowerCase();
  const choices: Choice[] = [
    ...fixedDoers
      .filter(({ name }) => name.toLowerCase().includes(looked))
      .map(({ doer: fixed, name }) => ({
        key: fixed,
        checked: doer === fixed,
        pick: () => {
          pick(fixed, name);
        },
        children: <span className="truncate">{name}</span>,
      })),
    ...users.map((user) => ({
      key: user.id,
      checked: doer === user.id,
      pick: () => {
        pick(user.id, user.name);
      },
      children: <NamedUser user={user} />,
    })),
  ];
  const pluginChoices: Choice[] = pluginsOf(installed, plugins)
    .filter(({ displayName }) => displayName.toLowerCase().includes(looked))
    .map(({ name, displayName }) => ({
      key: pluginDoer(name),
      checked: doer === pluginDoer(name),
      pick: () => {
        pick(pluginDoer(name), displayName);
      },
      children: <span className="truncate">{displayName}</span>,
    }));
  const keys = useChoiceKeys([...choices, ...pluginChoices], true);

  return (
    <FilterButton
      name="Person"
      label={label}
      active={doer !== undefined}
      open={menu.open}
      onOpenChange={menu.onOpenChange}
    >
      <ChoiceFinder
        typed={typed}
        onType={menu.setTyped}
        keys={keys}
        placeholder="Find a person…"
        label="Find a person"
      />
      <div className="max-h-72 overflow-y-auto" onScroll={onScroll}>
        <ChoiceList label="People" choices={choices} keys={keys} />
      </div>
      {pluginChoices.length > 0 && (
        <div className="mt-1 border-t border-line pt-1">
          <p aria-hidden className="px-2.5 py-1 text-xs font-medium text-ink-3">
            Plugins
          </p>
          <ChoiceList label="Plugins" choices={pluginChoices} keys={keys} start={choices.length} />
        </div>
      )}
      {answered && (problem ?? choices.length + pluginChoices.length === 0) && (
        <p className={cn('px-2.5 py-1.5', problem ? 'text-danger' : 'text-ink-3')}>
          {problem ?? 'No matching people'}
        </p>
      )}
      {doer !== undefined && (
        <MenuClear
          onClick={() => {
            pick(undefined);
          }}
        />
      )}
    </FilterButton>
  );
}
