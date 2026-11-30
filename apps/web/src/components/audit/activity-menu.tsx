'use client';

import { useState } from 'react';
import { activityMenu } from '@/audit-activities';
import { type Choice, ChoiceList, useChoiceKeys } from '@/components/audit/choice-list';
import { FilterButton } from '@/components/filter-button';
import { MenuClear } from '@/components/search/filter-menu';
import type { AuditFilter } from '@/audit-log-filter';

type Activities = AuditFilter['activities'];

/**
 * The Activity drop-down of the audit log's filter bar, labelled `label`: each area (Documents,
 * Folders, People...) with its activities under it. Ticking an area ticks every activity in it
 * (and unticking it, all of them); ticking one activity ticks just that. Each tick asks `onChange`
 * for the new list at once and the menu stays open; "Clear" takes them all out. `activities` are
 * the ones ticked now.
 */
export function ActivityMenu({
  activities,
  label,
  onChange,
}: {
  activities: Activities;
  label: string;
  onChange: (activities: Activities) => void;
}) {
  const [open, setOpen] = useState(false);
  const ticked = new Set(activities);
  const choices: Choice[] = activityMenu.flatMap(({ area, activities: inArea }) => {
    const names = inArea.map(({ name }) => name);
    const count = names.filter((name) => ticked.has(name)).length;
    const all = count === names.length;
    return [
      {
        key: `area:${area}`,
        checked: all ? true : count > 0 ? 'some' : false,
        pick: () => {
          const others = activities.filter((name) => !names.includes(name));
          onChange(all ? others : [...others, ...names]);
        },
        children: <span className="truncate font-medium">{area}</span>,
      },
      ...inArea.map(({ name, text }) => ({
        key: name,
        checked: ticked.has(name),
        inner: true,
        pick: () => {
          onChange(
            ticked.has(name) ? activities.filter((each) => each !== name) : [...activities, name],
          );
        },
        children: <span className="truncate">{text}</span>,
      })),
    ];
  });
  const keys = useChoiceKeys(choices);

  return (
    <FilterButton
      name="Activity"
      label={label}
      active={activities.length > 0}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="max-h-96 overflow-y-auto max-md:max-h-none">
        <ChoiceList label="Activities" choices={choices} keys={keys} focused several />
      </div>
      {activities.length > 0 && (
        <MenuClear
          onClick={() => {
            onChange([]);
          }}
        />
      )}
    </FilterButton>
  );
}
