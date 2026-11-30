// Accepting and rejecting the AI field value suggestions of the "AI suggestions" section (ADR
// 0123), on the steps the section's decisions share (see `decision-steps.ts`). Accept writes the
// value with the field's own call as the person, then records it with the `decide` call, with the
// value as the document answered the write. One PaperStack refuses to save (the value doesn't
// fit, or the field is gone) is removed with a note saying so, while any other failure leaves it
// waiting. A multi-select Accept only adds, one option at a time, the suggested options the
// document hasn't got, never removing one picked by hand; an option found gone is skipped and the
// rest added, and when every one to add was gone it is removed with the note. Reject only records.
// "Accept all" takes, one by one, every waiting suggestion whose field is still empty, never one
// beside a value typed or an option picked by hand, each as its own Accept, an open Edit box's
// value in place of the suggestion's, checked by the field's rule first as Accept checks it; one
// that can't be saved is removed, and named in the summary note instead of a note of its own.
import type { Taken } from './accept-all-summary.js';
import {
  type DecisionSteps,
  done,
  messageOf,
  problem,
  refusalOf,
  type Step,
  stopsAll,
  type TakenAll,
  whyRefused,
} from './decision-steps.js';
import type { SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';

import { apiValueOf, textValueOf } from './api-values.js';
import { rowKindOf } from './field-row-kinds.js';
import { valueToSend } from './moment-value.js';
import { formatOptionIds, optionIdsOf } from './option-ids.js';
import type { ShownField, Suggestions } from './use-suggestions.js';

/** The note after PaperStack refused to save a field value, which removes its suggestion. */
const couldNotSave = 'This value couldn’t be saved, so the suggestion was removed.';

/** The api's refusals of a field value that mean it can never be saved as it is. */
const unsaveable = new Set(['validation_failed', 'field_not_found', 'option_not_found']);

/**
 * What accepting a field value suggestion came to: saved and recorded; removed, as PaperStack
 * refused to save it; or the step it failed at, leaving it waiting.
 */
type Written =
  | { readonly kind: 'saved' }
  | { readonly kind: 'unsaveable' }
  | { readonly kind: 'failed'; readonly step: Step };

/** The written outcome of recording step `step`. */
const writtenOf = (step: Step, kind: 'saved' | 'unsaveable'): Written =>
  step.kind === 'done' ? { kind } : { kind: 'failed', step };

/** A value to accept, checked by its field's rule, or the rule's message refusing it. */
type ToAccept = { readonly value: string } | { readonly problem: string };

/**
 * What the `check-value` call answered for an edited value: the value to write, or the rule's
 * message refusing it.
 */
const checkedOf = (answer: unknown): ToAccept | undefined => {
  if (typeof answer !== 'object' || answer === null) return undefined;
  if ('value' in answer && typeof answer.value === 'string') return { value: answer.value };
  if ('problem' in answer && typeof answer.problem === 'string') return { problem: answer.problem };
  return undefined;
};

/**
 * What field suggestion `field` is accepted with: its suggestion, or the open Edit box's `draft`;
 * a field's options as picked, any other value once its field's rule takes it (the `check-value`
 * call, through `call`), or why not.
 */
export async function valueToAccept(
  call: SectionProps['call'],
  field: ShownField,
  draft: string | undefined,
): Promise<ToAccept> {
  if (draft === undefined || !rowKindOf(field).checked) {
    return { value: valueToSend(field, draft ?? field.value) };
  }
  const outcome = await call('check-value', { id: field.id, value: valueToSend(field, draft) });
  const checked = outcome.ok ? checkedOf(outcome.answer) : { problem: outcome.message };
  return checked ?? { problem: 'Couldn’t check this value.' };
}

/** What the field decisions give the section. */
export interface FieldDecisions {
  /**
   * Writes `value` (the suggestion's, or the Edit box's, already checked) to field suggestion
   * `field`'s field as the person, then records it accepted.
   */
  readonly acceptField: (field: ShownField, value: string) => Promise<void>;
  readonly rejectField: (field: ShownField) => Promise<void>;
}

/** The field decisions, and "Accept all" its field part, as the section's decisions hook takes them. */
export interface FieldDecisionsAll extends FieldDecisions {
  /**
   * "Accept all"'s field values: every suggestion waiting in `now` whose field is empty, one by
   * one, an open Edit box's value of `drafts` (by suggestion id) in place of the suggestion's.
   * Answers what was taken, or the step that stopped them all.
   */
  readonly acceptEmpty: (
    now: Suggestions,
    drafts: Readonly<Record<string, string | undefined>>,
  ) => Promise<TakenAll>;
}

/** Deciding field value suggestions on the section's shared `steps`. */
export function useFieldDecisions(steps: DecisionSteps): FieldDecisionsAll {
  const { props, alone, record, stillWaiting, refusedWrite, noteThat } = steps;
  const { document, api, refresh } = props;

  /** Removes field suggestion `field`, which can't be saved. */
  const dropUnsaveable = async (field: ShownField): Promise<Written> =>
    writtenOf(await record({ drop: [field.id] }), 'unsaveable');

  /** What the field write refused with `error` came to; one that can't be saved is removed. */
  const fieldProblem = async (field: ShownField, error: unknown): Promise<Written> => {
    const code = refusalOf(error)?.code ?? '';
    if (unsaveable.has(code)) return dropUnsaveable(field);
    const step = await refusedWrite(error, () =>
      code === 'level_too_low' || code === 'not_allowed'
        ? { kind: 'cantEdit' }
        : problem(`Couldn’t save ${field.name}: ${whyRefused(error)}`),
    );
    return { kind: 'failed', step };
  };

  /**
   * Adds the options of `value` that multi-select `field` hasn't got to the document as the
   * person, one at a time, skipping one found gone; answers those it had to add, those it added,
   * and the options of `value` now on the document.
   */
  const addOptions = async (field: ShownField, value: string) => {
    const picked = field.now === null ? [] : optionIdsOf(field.now);
    const ids = optionIdsOf(value);
    const toAdd = ids.filter((id) => !picked.includes(id));
    const added: string[] = [];
    for (const optionId of toAdd) {
      try {
        await api.documents.addFieldOption({
          path: { id: document.id, fieldId: field.fieldId, optionId },
        });
        added.push(optionId);
      } catch (error) {
        if (refusalOf(error)?.code !== 'option_not_found') throw error;
      }
    }
    return { toAdd, added, kept: ids.filter((id) => picked.includes(id) || added.includes(id)) };
  };

  /** Accepts multi-select suggestion `field` with the options of `value`, as above. */
  const acceptOptions = async (field: ShownField, value: string): Promise<Written> => {
    let options: Awaited<ReturnType<typeof addOptions>>;
    try {
      options = await addOptions(field, value);
    } catch (error) {
      return fieldProblem(field, error);
    }
    if (options.added.length === 0 && options.toAdd.length > 0) return dropUnsaveable(field);
    refresh();
    const kept = formatOptionIds(options.kept);
    return writtenOf(await record({ accept: [{ id: field.id, value: kept }] }), 'saved');
  };

  /** Writes `value` to `field`'s field as the person, then records it accepted. */
  const writeField = async (field: ShownField, value: string): Promise<Written> => {
    if (rowKindOf(field).addsOptions) return acceptOptions(field, value);
    let written: unknown;
    try {
      const answered = await api.documents.setFieldValue({
        path: { id: document.id, fieldId: field.fieldId },
        body: { value: apiValueOf(field.type, value) },
      });
      written = answered.values.find(({ fieldId }) => fieldId === field.fieldId)?.value;
    } catch (error) {
      return fieldProblem(field, error);
    }
    refresh();
    const kept = textValueOf(written) ?? value;
    return writtenOf(await record({ accept: [{ id: field.id, value: kept }] }), 'saved');
  };

  const acceptField = (field: ShownField, value: string) =>
    alone(async () => {
      const checked = await stillWaiting([field.id], 'fields');
      if (checked.kind !== 'waiting') return checked;
      const written = await writeField(field, value);
      if (written.kind === 'failed') return written.step;
      if (written.kind === 'unsaveable') noteThat(couldNotSave);
      return done;
    });

  const rejectField = (field: ShownField) => alone(() => record({ reject: [field.id] }));

  const acceptEmpty = async (
    now: Suggestions,
    drafts: Readonly<Record<string, string | undefined>>,
  ): Promise<TakenAll> => {
    const taken: Taken[] = [];
    const empty = (now.fields ?? []).filter(
      (field) => field.state === 'suggested' && field.now === null,
    );
    for (const field of empty) {
      const draft = drafts[field.id];
      // An Edit box of options with none picked has nothing to accept: it stays as it is.
      if (draft !== undefined && rowKindOf(field).empty(field, draft)) continue;
      const toAccept = await valueToAccept(props.call, field, draft);
      if ('problem' in toAccept) {
        taken.push({
          what: field.name,
          problem: `Couldn’t save ${field.name}: ${toAccept.problem}`,
        });
        continue;
      }
      const written = await writeField(field, toAccept.value);
      if (written.kind === 'saved') taken.push({ what: field.name });
      else if (written.kind === 'unsaveable') {
        taken.push({ what: field.name, problem: `'${field.name}' couldn't be saved.` });
      } else if (stopsAll(written.step)) return written.step;
      else taken.push({ what: field.name, problem: messageOf(written.step) ?? '' });
    }
    return { kind: 'taken', taken };
  };

  return { acceptField, rejectField, acceptEmpty };
}
