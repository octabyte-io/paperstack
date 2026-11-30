'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { type FieldType, fieldTypeChoices } from '@/field-list';
import { fieldTypeIcons } from './field-type-badge';

/**
 * The new field's type as a segmented switch: every type in order. It wraps onto more lines on a
 * narrow screen.
 */
export function FieldTypeSwitch({
  value,
  onChange,
}: {
  value: FieldType;
  onChange: (type: FieldType) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Type"
      className="flex max-w-full flex-wrap rounded-ctl border border-line bg-surface p-0.5"
    >
      {fieldTypeChoices.map(({ type, label }) => {
        const Icon = fieldTypeIcons[type];
        return (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={value === type}
            onClick={() => {
              onChange(type);
            }}
            className={cn(
              'inline-flex h-6.5 items-center gap-1.5 rounded-[calc(var(--radius-ctl)-2px)] px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              value === type ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:text-ink',
            )}
          >
            <Icon aria-hidden className="size-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
