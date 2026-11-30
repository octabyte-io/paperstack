'use client';

import type { ReactNode } from 'react';
import { useDocumentFilter } from '@/components/documents/document-filter';
import { NamedUser } from '@/components/named-user';
import { TagChip } from '@/components/tags/tag-chip';
import type { Document } from '@/document-list';
import type { Field, FieldType } from '@/field-list';
import { chosenOption, chosenOptions, showValue, showYesNo, type TypedField } from '@/field-values';

/**
 * A value as a document carries it: text (a number, a day, an option's id), a yes/no answer, a list
 * of users, or a multi-select's list of option ids.
 */
type CarriedValue = Document['values'][number]['value'];

/**
 * How each field type shows its value in a row's pill, as the details panel shows it: the pill's
 * content, or nothing when the value can't be shown (which leaves the pill out). Each type plugs in
 * its own.
 */
const pillKinds: {
  [Type in FieldType]: (value: CarriedValue, field: Extract<Field, { type: Type }>) => ReactNode;
} = {
  text: typedValue,
  number: typedValue,
  date: typedValue,
  date_time: typedValue,
  link: typedValue,
  select: (value, field) => {
    const option = typeof value === 'string' ? chosenOption(field, value) : undefined;
    return option && <TagChip name={option.name} color={option.color} className="h-4.5 px-1.5" />;
  },
  yes_no: (value) =>
    typeof value === 'boolean' ? <span className="text-ink">{showYesNo(value)}</span> : undefined,
  multi_select: (value, field) => {
    const options = Array.isArray(value)
      ? chosenOptions(
          field,
          value.filter((id) => typeof id === 'string'),
        )
      : [];
    return options.length > 0 ? (
      <span className="flex min-w-0 items-center gap-1">
        {options.map((option) => (
          <TagChip
            key={option.id}
            name={option.name}
            color={option.color}
            className="h-4.5 px-1.5"
          />
        ))}
      </span>
    ) : undefined;
  },
  user: (value) => {
    const users = Array.isArray(value) ? value.filter((user) => typeof user !== 'string') : [];
    return users.length > 0 ? (
      <span className="flex min-w-0 items-center gap-2">
        {users.map((user) => (
          <NamedUser key={user.id} user={user} compact />
        ))}
      </span>
    ) : undefined;
  },
};

/** A typed field's value as text, shown as the details panel shows it. */
function typedValue(value: CarriedValue, field: TypedField): ReactNode {
  if (typeof value !== 'string') return undefined;
  return <span className="truncate text-ink tabular-nums">{showValue(field, value)}</span>;
}

/** The pill's content for `value` of `field`, by the field's type. */
const pillOf = (value: CarriedValue, field: Field): ReactNode =>
  // Each kind takes the field of its own type; TypeScript can't pair the two through the index.
  (pillKinds[field.type] as (value: CarriedValue, field: Field) => ReactNode)(value, field);

/**
 * The document's value for each field in the filter, as a small pill under its name, in filter
 * order: the field's name, then its value as the details panel shows it. A field the document has
 * no value for, or one the field list doesn't name, shows no pill; nothing shows when no field is
 * in the filter.
 */
export function RowValuePills({ document }: { document: Document }) {
  const { conditions, fields } = useDocumentFilter();
  const pills = conditions.flatMap(({ condition }) => {
    const field = fields.find(({ id }) => id === condition.fieldId);
    const carried = document.values.find(({ fieldId }) => fieldId === condition.fieldId)?.value;
    if (!field || carried === undefined) return [];
    const shown = pillOf(carried, field);
    return shown === undefined ? [] : [{ field, shown }];
  });
  if (pills.length === 0) return null;
  return (
    <ul aria-label="Filtered field values" className="mt-1 flex min-w-0 flex-wrap gap-1">
      {pills.map(({ field, shown }) => (
        <li
          key={field.id}
          className="inline-flex h-5.5 max-w-64 min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2 text-xs"
        >
          <span className="shrink-0 text-ink-3">{field.name}</span>
          {shown}
        </li>
      ))}
    </ul>
  );
}
