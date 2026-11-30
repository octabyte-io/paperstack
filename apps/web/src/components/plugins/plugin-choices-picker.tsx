'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Search, X } from 'lucide-react';
import { useState } from 'react';
import { type MultiSelectSetting, inOptionOrder } from '@/plugin-settings';

/** Up to this many options are plain checkboxes; more get a search box and chips. */
const fewOptions = 8;

const boxClass = 'size-4 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed';

/** One option's checkbox with its label, greyed when it can't be ticked. */
function OptionBox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'flex min-w-0 cursor-pointer items-center gap-2 rounded-ctl px-2 py-1.5 text-sm hover:bg-hover',
        disabled && 'cursor-not-allowed opacity-60 hover:bg-transparent',
      )}
    >
      <input
        type="checkbox"
        className={boxClass}
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="min-w-0 truncate">{label}</span>
    </label>
  );
}

/**
 * The control for a pick-several (`multi_select`) setting: plain checkboxes for up to 8 options, else
 * a search box over the options (in the manifest's order) with the ticked ones shown above as
 * removable chips. Ticks go out in the manifest's option order, whatever order they were ticked in,
 * and once `max` are ticked the rest can't be. `id` is the search box's, or the group's when there
 * is none, so the form's list of problems can focus it.
 */
export function ChoicesPicker({
  setting,
  id,
  labelId,
  describedBy,
  ticked,
  invalid,
  disabled,
  onChange,
}: {
  setting: MultiSelectSetting;
  id: string;
  labelId: string;
  describedBy: string;
  ticked: readonly string[];
  invalid: boolean;
  disabled: boolean;
  onChange: (ticked: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const full = setting.max !== null && ticked.length >= setting.max;
  const tick = (value: string, on: boolean) => {
    onChange(
      inOptionOrder(setting, on ? [...ticked, value] : ticked.filter((item) => item !== value)),
    );
  };
  const box = (option: MultiSelectSetting['options'][number]) => {
    const checked = ticked.includes(option.value);
    return (
      <OptionBox
        key={option.value}
        label={option.label}
        checked={checked}
        disabled={disabled || (full && !checked)}
        onChange={(on) => {
          tick(option.value, on);
        }}
      />
    );
  };

  if (setting.options.length <= fewOptions)
    return (
      <div
        id={id}
        role="group"
        tabIndex={-1}
        aria-labelledby={labelId}
        aria-describedby={describedBy || undefined}
        className={cn(
          '-mx-2 grid gap-0.5 rounded-ctl outline-none sm:grid-cols-2',
          invalid && 'ring-1 ring-danger',
        )}
      >
        {setting.options.map(box)}
      </div>
    );

  const words = query.trim().toLowerCase();
  const found = setting.options.filter(({ label }) => label.toLowerCase().includes(words));
  const chips = setting.options.filter(({ value }) => ticked.includes(value));
  return (
    <div
      className={cn(
        'rounded-ctl border border-line bg-surface transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20',
        invalid && 'border-danger focus-within:border-danger focus-within:ring-danger/20',
        disabled && 'opacity-60',
      )}
    >
      {chips.length > 0 && (
        <ul aria-label={`${setting.label} ticked`} className="flex flex-wrap gap-1.5 px-2 pt-2">
          {chips.map((option) => (
            <li
              key={option.value}
              className="inline-flex h-6 items-center gap-0.5 rounded-full bg-accent/12 pr-0.5 pl-2.5 text-xs font-medium text-accent"
            >
              {option.label}
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${option.label}`}
                onClick={() => {
                  tick(option.value, false);
                }}
                className="grid size-5 cursor-pointer place-items-center rounded-full hover:bg-accent/15 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed"
              >
                <X aria-hidden className="size-3" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search aria-hidden className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.75} />
        <input
          id={id}
          type="search"
          value={query}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search"
          aria-invalid={invalid}
          aria-describedby={describedBy || undefined}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="h-10 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-ink-3"
        />
      </div>
      <div
        role="group"
        aria-labelledby={labelId}
        className="max-h-56 overflow-y-auto overscroll-contain p-1"
      >
        {found.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-ink-3">No matches</p>
        ) : (
          found.map(box)
        )}
      </div>
    </div>
  );
}
