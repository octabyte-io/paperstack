// The kinds of line in the "Filled in automatically" card (see `filled-card.tsx`): a title, a
// description, a tag and a field's value. Each kind says its label (Title, Description, Tag, or the
// field's name), the line's one name, which its accessible name, its Undo and "Undo all"'s summary
// all say ("Title", "tag acme", "Total"), how its value shows (a tag as its coloured dot and name,
// a field's value in the field's own format, as the waiting card draws it), and what its Undo
// writes to put the value back on the document as the person (ADR 0123): a title to the one it
// replaced, a description or a field emptied, a tag taken off. Styled inline on the app's colour
// variables, a tag's colour the theme's `--tag-<name>`, as the app's Tailwind build never sees
// this file.
import type { SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import type { ReactNode } from 'react';

import { shownValue } from './field-row-kinds.js';
import { tagColourNames } from './tag-chips.js';
import type { ShownFill } from './use-suggestions.js';

/** A filled title or description. */
type ValueFill = Extract<ShownFill, { kind: 'title' | 'description' }>;

/** A filled tag. */
type TagFill = Extract<ShownFill, { kind: 'tag' }>;

/** A filled field value. */
type FieldFill = Extract<ShownFill, { kind: 'field' }>;

/** One kind of filled line, for its fills `F`, as above. */
interface FillKind<F extends ShownFill> {
  /** The line's label, in small capitals. */
  label(fill: F): string;
  /** The line's one name: its accessible name, and what its Undo and "Undo all" call it. */
  name(fill: F): string;
  /** The value written, for a person reading `language`. */
  value(fill: F, language: string): ReactNode;
  /** Puts the value back on document `documentId` through the section's `api`, as the person. */
  putBack(api: SectionProps['api'], documentId: string, fill: F): Promise<void>;
}

/** Tag `name` as its dot in `color` (grey once the tag is gone), then its name. */
function TagDot({ name, color }: { name: string; color: string | null }) {
  const colour =
    color !== null && tagColourNames.has(color) ? `var(--tag-${color})` : 'var(--ink-3)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
      <span
        aria-hidden
        data-dot=""
        style={{
          width: '0.5rem',
          height: '0.5rem',
          borderRadius: '999px',
          background: colour,
          flexShrink: 0,
        }}
      />
      <span style={{ fontWeight: 500 }}>{name}</span>
    </span>
  );
}

/** A value drawn as plain text, never HTML. */
const plain = (value: ReactNode) => <span style={{ fontWeight: 500 }}>{value}</span>;

const title: FillKind<ValueFill> = {
  label: () => 'Title',
  name: () => 'Title',
  value: (fill) => plain(fill.value),
  putBack: async (api, id, fill) => {
    await api.documents.update({ path: { id }, body: { title: fill.was ?? '' } });
  },
};

const description: FillKind<ValueFill> = {
  label: () => 'Description',
  name: () => 'Description',
  value: (fill) => plain(fill.value),
  putBack: async (api, id) => {
    await api.documents.update({ path: { id }, body: { description: '' } });
  },
};

const tag: FillKind<TagFill> = {
  label: () => 'Tag',
  name: (fill) => `tag ${fill.value}`,
  value: (fill) => <TagDot name={fill.value} color={fill.color} />,
  putBack: async (api, id, fill) => {
    if (fill.tagId !== null) await api.documents.removeTag({ path: { id, tagId: fill.tagId } });
  },
};

const field: FillKind<FieldFill> = {
  label: (fill) => fill.name,
  name: (fill) => fill.name,
  value: (fill, language) => plain(shownValue(fill, fill.value, language)),
  putBack: async (api, id, fill) => {
    await api.documents.clearFieldValue({ path: { id, fieldId: fill.fieldId } });
  },
};

const kinds = { title, description, tag, field };

/** The kind of filled line `fill` is. */
export const fillKindOf = (fill: ShownFill): FillKind<ShownFill> => kinds[fill.kind];

/** A filled line's one name, as its Undo and "Undo all"'s summary say it. */
export const fillName = (fill: ShownFill) => fillKindOf(fill).name(fill);
