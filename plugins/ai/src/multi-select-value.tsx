// A multi-select field's value in the "AI suggestions" card: its options drawn as coloured pills,
// as the app draws options; beside options picked by hand only the ones the suggestion adds, each
// after a "+" ("+ Consulting + Hosting"), as Accept only ever adds; and Edit's picker of several of
// the field's own options (never a new one), those picked by hand ticked and kept. Its value is
// the JSON list of option ids the `suggestions` call answers. Option names are always plain text,
// never HTML. Styled inline on the app's colour variables, as the app's Tailwind build never sees
// this file.
import { type CSSProperties, Fragment } from 'react';

import { formatOptionIds, optionIdsOf } from './option-ids.js';
import { OptionPill } from './select-value.js';
import type { FieldLook, ShownField, ShownOption } from './use-suggestions.js';

/** Whether `field` is a multi-select field, whose value is a list of options. */
export const isMultiSelect = (field: FieldLook) => field.type === 'multi_select';

/** The options of `field` that `value` lists, in option order. */
const optionsIn = (field: FieldLook, value: string | null) => {
  const ids = value === null ? [] : optionIdsOf(value);
  return (field.options ?? []).filter(({ id }) => ids.includes(id));
};

/** Whether multi-select `field` already has options picked on the document. */
export const hasPicked = (field: ShownField) => optionsIn(field, field.now).length > 0;

/** The options `value` lists, among `field`'s, as pills; after a "+" each when `adding`. */
function Pills({ options, adding }: { options: readonly ShownOption[]; adding: boolean }) {
  return options.map((option, index) => (
    <Fragment key={option.id}>
      {index > 0 && ' '}
      {adding && '+ '}
      <OptionPill option={option} />
    </Fragment>
  ));
}

/** Multi-select `field`'s value `value`, as its options' pills. */
export function OptionsValue({ field, value }: { field: FieldLook; value: string }) {
  return <Pills options={optionsIn(field, value)} adding={false} />;
}

/** What waiting multi-select suggestion `field` does: beside picked options, only what it adds. */
export function OptionsChange({ field }: { field: ShownField }) {
  if (!hasPicked(field)) return <OptionsValue field={field} value={field.value} />;
  const picked = optionsIn(field, field.now).map(({ id }) => id);
  const added = optionsIn(field, field.value).filter(({ id }) => !picked.includes(id));
  return <Pills options={added} adding />;
}

/** Whether Edit's draft `draft` of multi-select `field` has any option it hasn't got yet. */
export function addsAny(field: ShownField, draft: string): boolean {
  const picked = optionsIn(field, field.now).map(({ id }) => id);
  return optionIdsOf(draft).some((id) => !picked.includes(id));
}

const choice: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.375rem' };

/**
 * Edit's picker for multi-select field `field`, drawn as `style` (the row's Edit box): its options
 * only, those of `draft` (a JSON list of option ids) ticked, those picked by hand ticked and kept.
 */
export function OptionsPicker({
  field,
  draft,
  setDraft,
  style,
}: {
  readonly field: ShownField;
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  readonly style: CSSProperties;
}) {
  const chosen = optionIdsOf(draft);
  const picked = optionsIn(field, field.now).map(({ id }) => id);
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((each) => each !== id) : [...chosen, id];
    setDraft(
      formatOptionIds(
        (field.options ?? []).filter((option) => next.includes(option.id)).map(({ id }) => id),
      ),
    );
  };
  return (
    <fieldset
      aria-label={field.name}
      style={{ ...style, display: 'grid', gap: '0.25rem', margin: '0.25rem 0 0' }}
    >
      {(field.options ?? []).map((option) => {
        const kept = picked.includes(option.id);
        return (
          <label key={option.id} style={{ ...choice, color: kept ? 'var(--ink-3)' : 'var(--ink)' }}>
            <input
              type="checkbox"
              checked={kept || chosen.includes(option.id)}
              disabled={kept}
              onChange={() => {
                toggle(option.id);
              }}
            />
            {option.name}
          </label>
        );
      })}
    </fieldset>
  );
}
