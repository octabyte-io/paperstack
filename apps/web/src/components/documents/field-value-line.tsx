'use client';

import { Plus } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { EditButton, InPlaceFrame } from '@/components/documents/edit-in-place';
import { LinkValue } from '@/components/documents/link-value';
import {
  type BoxField,
  showValue,
  valueDigitsAligned,
  valueHint,
  valueInputMode,
} from '@/field-values';

/** A line's open box: what is typed, and why it can't be saved yet. */
export interface OpenBox {
  draft: string;
  problem?: string;
}

/** What the user does on a line: open its box, type, save (Enter or clicking away) or cancel (Esc). */
interface LineActions {
  onOpen: () => void;
  onType: (draft: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * One line of the Fields card: the field's name on the left, its value on the right (wrapping when
 * long). For someone who may edit (`canEdit`) the value, or a faint "+ Add" when empty, opens a box
 * right there; Enter or clicking away saves, Esc cancels and only closes the box, never the panel. A
 * saved link instead opens in a new tab, with a pencil beside it to open the box.
 */
export function FieldValueLine({
  field,
  value,
  canEdit,
  box,
  onOpen,
  onType,
  onCommit,
  onCancel,
}: LineActions & {
  /** A field typed in a box, and its value, if it has one. */
  field: BoxField;
  value: string | undefined;
  canEdit: boolean;
  /** The open box, when this line is being edited. */
  box: OpenBox | undefined;
}) {
  const shown = value === undefined ? undefined : showValue(field, value);
  const numeric = valueDigitsAligned(field) ? 'tabular-nums' : '';

  if (box) {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      if (event.key === 'Enter') onCommit();
      else onCancel();
    };
    const hint = valueHint(field, box.draft);
    return (
      <div className="py-1.5">
        <dt className="text-ink-3">{field.name}</dt>
        <dd className="mt-1">
          <InPlaceFrame
            state={{ kind: 'editing', ...box }}
            footer={
              hint && (
                <span aria-live="polite" className="shrink-0 text-ink-3 tabular-nums">
                  {hint}
                </span>
              )
            }
            box={(invalid) => (
              <input
                // The box opens on the user's own click, so taking the focus is expected.
                autoFocus
                aria-label={field.name}
                {...invalid}
                inputMode={valueInputMode(field)}
                value={box.draft}
                onChange={(event) => {
                  onType(event.target.value);
                }}
                onKeyDown={onKeyDown}
                onBlur={onCommit}
                className={`h-9 min-w-0 flex-1 bg-transparent text-sm outline-none ${numeric}`}
              />
            )}
          />
        </dd>
      </div>
    );
  }

  if (field.type === 'link' && value !== undefined) {
    return (
      <div className="flex items-center justify-between gap-4 py-1">
        <dt className="shrink-0 text-ink-3">{field.name}</dt>
        <dd className="min-w-0 flex-1">
          <LinkValue name={field.name} address={value} onEdit={canEdit ? onOpen : undefined} />
        </dd>
      </div>
    );
  }

  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-ink-3">{field.name}</dt>
      <dd className={`min-w-0 flex-1 text-right break-words ${numeric}`}>
        {canEdit ? (
          <EditButton label={field.name} alignEnd onOpen={onOpen}>
            {shown ?? (
              <span className="inline-flex items-center gap-1 text-ink-3">
                <Plus aria-hidden className="size-3.5" />
                Add
              </span>
            )}
          </EditButton>
        ) : (
          shown
        )}
      </dd>
    </div>
  );
}
