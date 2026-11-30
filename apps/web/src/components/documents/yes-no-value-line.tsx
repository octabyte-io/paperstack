'use client';

import { SegmentedControl } from '@paperstack/ui/components/segmented-control';
import { showYesNo, yesNoParts, type YesNoLine } from '@/field-values';

/**
 * One yes/no line of the Fields card: the field's name on the left and, for someone who may edit
 * (`canEdit`), an always-visible three-part switch Not set / Yes / No on the right; one tap
 * answers (`onChange`, `null` for Not set). An untouched document shows Not set, never No. Anyone
 * else sees only the answer as plain text.
 */
export function YesNoValueLine({
  line: { field, value },
  canEdit,
  onChange,
}: {
  line: YesNoLine;
  canEdit: boolean;
  onChange: (answer: boolean | null) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-ink-3">{field.name}</dt>
      <dd className="min-w-0 text-right">
        {canEdit ? (
          <SegmentedControl
            label={field.name}
            parts={yesNoParts}
            value={value ?? null}
            onChange={onChange}
          />
        ) : (
          value !== undefined && showYesNo(value)
        )}
      </dd>
    </div>
  );
}
