'use client';

/** One tab of a {@link FilterTabs} row. */
export interface FilterTab<Value extends string> {
  value: Value;
  label: string;
  /** How many rows the tab shows, drawn after its label. */
  count?: number;
}

/** One tab's look, marked when `chosen`. */
export const tabClass = (chosen: boolean) =>
  `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-ctl px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${chosen ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink'}`;

/**
 * A row of tabs choosing which rows a list shows ("All", "People", "Invites"). Clicking a tab
 * calls `onChange` with its value; the chosen one is `value`.
 */
export function FilterTabs<Value extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  /** The row's accessible name ("Show"). */
  label: string;
  tabs: FilterTab<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto">
      {tabs.map((tab) => {
        const chosen = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={chosen}
            onClick={() => {
              onChange(tab.value);
            }}
            className={tabClass(chosen)}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="text-xs text-ink-3 tabular-nums">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
