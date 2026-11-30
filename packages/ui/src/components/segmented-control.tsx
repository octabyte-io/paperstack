'use client';

import { cn } from 'cn';

/** One part of a {@link SegmentedControl}: the value it gives and its label. */
export interface Segment<Value> {
  value: Value;
  label: string;
}

/**
 * A small always-visible switch of a few parts side by side (Not set / Yes / No), named `label`,
 * with `value` the chosen part; one tap on another part calls `onChange`. Without `onChange` it is
 * only a picture of the switch, as a preview shows it: hidden from assistive tech and not reachable.
 */
export function SegmentedControl<Value>({
  label,
  parts,
  value: current,
  onChange,
}: {
  label: string;
  parts: readonly Segment<Value>[];
  value: Value;
  onChange?: (value: Value) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      {...(!onChange && { 'aria-hidden': true, inert: true })}
      className="inline-flex shrink-0 rounded-ctl border border-line bg-surface p-0.5"
    >
      {parts.map(({ value, label: part }) => (
        <button
          key={part}
          type="button"
          role="radio"
          aria-checked={current === value}
          onClick={() => {
            onChange?.(value);
          }}
          className={cn(
            'inline-flex h-6 items-center rounded-md px-2 text-xs whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
            current === value ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:text-ink',
          )}
        >
          {part}
        </button>
      ))}
    </div>
  );
}
