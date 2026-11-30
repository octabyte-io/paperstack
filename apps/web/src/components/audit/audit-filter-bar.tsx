'use client';

import { type FilterChip, filterChips, type KnownNames } from '@/audit-filter-chips';
import { pluginOfDoer } from '@/audit-entry';
import { type AuditFilter, isFiltered, noFilter, tidyFilter } from '@/audit-log-filter';
import { ActivityMenu } from '@/components/audit/activity-menu';
import { DatesMenu } from '@/components/audit/dates-menu';
import { PersonMenu } from '@/components/audit/person-menu';
import { ConditionChip } from '@/components/documents/condition-chip';
import { dayValue } from '@/date-value';
import { useToday } from '@/components/search/date-filter';

/** The Activity button's label: "Activity", or with the first chip's words and how many more. */
function activityLabel(chips: readonly FilterChip[]): string {
  const [first] = chips;
  if (first === undefined) return 'Activity';
  const more = chips.length > 1 ? ` +${String(chips.length - 1)}` : '';
  return `${first.text}${more}`;
}

/**
 * The audit log's filter bar: the Person (people and plugins), Activity and Dates drop-downs (bottom sheets on phones),
 * then each chosen filter as a chip with an × (a subject or a starting entry too, set from an
 * entry's details), and "Clear filters" once anything is chosen. Every change asks `onChange` for
 * the new filter; `onPickDoer` hears the name of a person or plugin picked in the menu, for the chip.
 */
export function AuditFilterBar({
  filter,
  names,
  onChange,
  onPickDoer,
}: {
  filter: AuditFilter;
  names: KnownNames;
  onChange: (filter: AuditFilter) => void;
  onPickDoer: (id: string, name: string) => void;
}) {
  const now = useToday();
  const chips = filterChips(filter, names, now && dayValue(now));
  const activityChips = chips.filter(({ key }) => /^(area|activity):/.test(key));
  const person = chips.find(({ key }) => key === 'doer');
  const plugins = [...names.doers].flatMap(([doer, displayName]) => {
    const name = pluginOfDoer(doer);
    return name === undefined ? [] : [{ name, displayName }];
  });
  return (
    <div className="space-y-2 px-4 pb-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <PersonMenu
          doer={filter.doer}
          label={person?.text ?? 'Person'}
          plugins={plugins}
          onPick={(doer, name) => {
            if (doer !== undefined && name !== undefined) onPickDoer(doer, name);
            onChange(tidyFilter({ ...filter, doer }));
          }}
        />
        <ActivityMenu
          activities={filter.activities}
          label={activityLabel(activityChips)}
          onChange={(activities) => {
            onChange({ ...filter, activities });
          }}
        />
        <DatesMenu filter={filter} onChange={onChange} />
      </div>
      {chips.length > 0 && (
        <ul aria-label="Filtered by" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <li key={chip.key} className="inline-flex max-w-full">
              <ConditionChip
                text={chip.text}
                className="max-w-full"
                remove={{
                  label: `Remove ${chip.text} from the filter`,
                  title: 'Remove from the filter',
                  onClick: () => {
                    onChange(chip.without);
                  },
                }}
              >
                {chip.text}
              </ConditionChip>
            </li>
          ))}
          {isFiltered(filter) && (
            <li>
              <button
                type="button"
                onClick={() => {
                  onChange(noFilter);
                }}
                className="rounded-ctl px-1.5 text-xs font-medium text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                Clear filters
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
