// The kinds of row in the Fields block of AI's "AI suggestions" card, picked once per field (see
// `field-rows.tsx`): a field of one value (see `field-values.tsx`), a select field, whose option is
// its coloured pill and whose Edit picks one of its options (see `select-value.tsx`), and a
// multi-select field, whose options are pills, beside options picked by hand only the ones it adds,
// whose Accept only adds them and whose Edit picks several (see `multi-select-value.tsx`). Each
// kind says how its value shows, what Accept does, what Edit opens and first holds, and whether an
// edited value is checked by the field's rule before Accept writes it.
import type { CSSProperties, ReactNode } from 'react';

import { FieldValue, ValueInput } from './field-values.js';
import { isMomentField, momentDraftOf } from './moment-value.js';
import {
  addsAny,
  hasPicked,
  isMultiSelect,
  OptionsChange,
  OptionsPicker,
  OptionsValue,
} from './multi-select-value.js';
import { hasOptions, OptionPicker, OptionPill, optionOf } from './select-value.js';
import type { FieldLook, ShownField } from './use-suggestions.js';

/** What Edit's input is told: its field, the draft it holds, and how it is marked. */
interface EditorProps {
  readonly field: ShownField;
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  /** The id of the message under the input refusing its value; undefined when there is none. */
  readonly messageId: string | undefined;
  readonly style: CSSProperties;
}

/** One kind of field row, as above. */
export interface RowKind {
  /** Value `value` of `field`, as the field shows it, for a person reading `language`. */
  readonly shown: (field: ShownField, value: string, language: string) => ReactNode;
  /** The document's value now beside the suggestion, struck through, if the kind shows it. */
  readonly now: (field: ShownField, language: string) => ReactNode;
  /** The suggestion's own value, as the waiting row shows it. */
  readonly suggested: (field: ShownField, language: string) => ReactNode;
  /** What Accept does, as its tooltip says: "Use", "Replace" or "Add". */
  readonly effect: (field: ShownField) => string;
  /** What Edit's input first holds. */
  readonly draftOf: (field: ShownField) => string;
  /** Edit's input. */
  readonly Editor: (props: EditorProps) => ReactNode;
  /** Whether Edit's `draft` leaves Accept nothing to do. */
  readonly empty: (field: ShownField, draft: string) => boolean;
  /** Whether an edited value is checked by the field's rule before Accept writes it. */
  readonly checked: boolean;
  /** Whether Accept only adds the suggestion's options, one at a time, beside those picked. */
  readonly addsOptions: boolean;
}

/** "Use" for an empty field, "Replace" beside a value. */
const useOrReplace = (field: ShownField) => (field.now === null ? 'Use' : 'Replace');

const oneValue: RowKind = {
  shown: (field, value, language) => (
    <FieldValue type={field.type} value={value} language={language} />
  ),
  now: (field, language) =>
    field.now === null ? null : oneValue.shown(field, field.now, language),
  suggested: (field, language) => oneValue.shown(field, field.value, language),
  effect: useOrReplace,
  draftOf: (field) => (isMomentField(field) ? momentDraftOf(field.value) : field.value),
  Editor: ({ field, ...props }) => <ValueInput type={field.type} name={field.name} {...props} />,
  empty: () => false,
  checked: true,
  addsOptions: false,
};

/** Option `id` of `field` as its pill; its id as text when the field no longer has it. */
const pillOf = (field: FieldLook, id: string) => {
  const option = optionOf(field, id);
  return option === undefined ? id : <OptionPill option={option} />;
};

const select: RowKind = {
  shown: pillOf,
  now: (field) => (field.now === null ? null : (optionOf(field, field.now)?.name ?? field.now)),
  suggested: (field) => pillOf(field, field.value),
  effect: useOrReplace,
  draftOf: (field) => field.value,
  Editor: ({ field, draft, setDraft, style }) =>
    hasOptions(field) ? (
      <OptionPicker field={field} draft={draft} setDraft={setDraft} style={style} />
    ) : null,
  empty: () => false,
  checked: false,
  addsOptions: false,
};

const multiSelect: RowKind = {
  shown: (field, value) => <OptionsValue field={field} value={value} />,
  now: () => null,
  suggested: (field) => <OptionsChange field={field} />,
  effect: (field) => (hasPicked(field) ? 'Add' : 'Use'),
  draftOf: (field) => field.value,
  Editor: ({ field, draft, setDraft, style }) => (
    <OptionsPicker field={field} draft={draft} setDraft={setDraft} style={style} />
  ),
  empty: (field, draft) => !addsAny(field, draft),
  checked: false,
  addsOptions: true,
};

/**
 * Value `value` of a field like `field` (its type and options), as its kind of row shows it, for a
 * person reading `language`: for a line that only shows a value, such as an Automatic fill's.
 */
export function shownValue(field: FieldLook, value: string, language: string): ReactNode {
  if (isMultiSelect(field)) return <OptionsValue field={field} value={value} />;
  if (field.options !== undefined) return pillOf(field, value);
  return <FieldValue type={field.type} value={value} language={language} />;
}

/** The kind of row of field suggestion `field`. */
export function rowKindOf(field: ShownField): RowKind {
  if (isMultiSelect(field)) return multiSelect;
  return hasOptions(field) ? select : oneValue;
}
