// A select field's value in the "AI suggestions" card: an option drawn as its coloured pill, as
// the app draws options, and Edit's picker of the field's own options (never a new one). Option
// names are always plain text, never HTML. Styled inline on the app's colour variables, as the
// app's Tailwind build never sees this file.
import type { CSSProperties } from 'react';

import { chipStyle, nameStyle } from './tag-chips.js';
import type { FieldLook, ShownField, ShownOption } from './use-suggestions.js';

/** Whether `field` is one with options, a select field. */
export const hasOptions = (
  field: ShownField,
): field is ShownField & { options: readonly ShownOption[] } => field.options !== undefined;

/** The option of `field` whose id is `id`; none when it has no such option. */
export const optionOf = (field: FieldLook, id: string) =>
  field.options?.find((option) => option.id === id);

/** Option `option` as its pill, in its colour. */
export function OptionPill({ option }: { readonly option: ShownOption }) {
  return (
    <span title={option.name} style={chipStyle(option)}>
      <span style={nameStyle}>{option.name}</span>
    </span>
  );
}

/**
 * Edit's picker for select field `field`, drawn as `style` (the row's Edit box): its options only,
 * `draft` (an option's id) chosen.
 */
export function OptionPicker({
  field,
  draft,
  setDraft,
  style,
}: {
  readonly field: ShownField & { options: readonly ShownOption[] };
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  readonly style: CSSProperties;
}) {
  return (
    <select
      aria-label={field.name}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      style={style}
    >
      {field.options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </select>
  );
}
