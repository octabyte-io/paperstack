import { runApiAction } from '@/components/api-action';
import { type FieldOption, hasOptions } from './field-list';
import { listFields } from './field-values';
import { Problem, troubleText } from './form-problem';
import { documentsCount, tidyName } from './named-items';

/** Most options one field may have, as the api holds it. */
const optionsMax = 200;

/** The address of field `id`'s options page, under Settings › Fields. */
export const fieldOptionsAddress = (id: string) => `/settings/fields/${id}`;

/** How many options a field has, in words: "No options", "1 option", "3 options". */
export function optionCountLabel(count: number): string {
  if (count === 0) return 'No options';
  return `${String(count)} ${count === 1 ? 'option' : 'options'}`;
}

/**
 * What came of adding or changing an option: the option as saved, or why not, worded to show by the
 * add box or in its row.
 */
type SaveOptionOutcome = { kind: 'saved'; option: FieldOption } | { kind: 'refused'; note: string };

/** The problems the add box and the rows say in the api's own words. */
const sayAsIs = new Set([
  'option_name_taken',
  'option_not_found',
  'field_not_found',
  'not_allowed',
]);

/**
 * Turns the answer to `POST /api/v1/fields/:id/options` or `PATCH
 * /api/v1/fields/:id/options/:optionId` (status 0 when the api didn't answer) into what the box or
 * row does next.
 */
function saveOptionOutcome(status: number, body: unknown): SaveOptionOutcome {
  const problem = Problem.safeParse(body).data;
  if ((status === 200 || status === 201) && !problem) {
    return { kind: 'saved', option: body as FieldOption };
  }
  if (problem?.code === 'validation_failed') {
    return { kind: 'refused', note: problem.errors?.[0]?.message ?? problem.detail };
  }
  if (problem?.code === 'too_many_options') {
    return {
      kind: 'refused',
      note: `This field has the most options allowed (${String(optionsMax)}). Remove one to add another.`,
    };
  }
  if (problem && sayAsIs.has(problem.code)) return { kind: 'refused', note: problem.detail };
  return { kind: 'refused', note: troubleText(body) };
}

/**
 * Adds an option named `name` (tidied as the api saves it) at the end of field `fieldId`'s options,
 * with a color the api picks, and says what came of it.
 */
export const addOption = (fieldId: string, name: string) =>
  runApiAction(
    (api) =>
      api.POST('/api/v1/fields/{id}/options', {
        params: { path: { id: fieldId } },
        body: { name: tidyName(name) },
      }),
    saveOptionOutcome,
  );

/**
 * Changes option `optionId` of field `fieldId`, sending only what changes: a new name (tidied as
 * the api saves it) and/or color, or `before`, the option it should now sit above (`null` for the
 * bottom); says what came of it.
 */
export const changeOption = (
  fieldId: string,
  optionId: string,
  change: { name?: string; color?: FieldOption['color'] } | { before: string | null },
) =>
  runApiAction(
    (api) =>
      api.PATCH('/api/v1/fields/{id}/options/{optionId}', {
        params: { path: { id: fieldId, optionId } },
        body:
          'name' in change && change.name !== undefined
            ? { ...change, name: tidyName(change.name) }
            : change,
      }),
    saveOptionOutcome,
  );

/**
 * The question asked before removing an option documents have: "Remove HR?", and how many have it
 * ("12 documents have it."). An option no document has is removed without asking.
 */
export function removeOptionConfirm(option: Pick<FieldOption, 'name' | 'documentCount'>): {
  question: string;
  description: string;
} {
  const count = option.documentCount;
  return {
    question: `Remove ${option.name}?`,
    description: `${documentsCount(count)} ${count === 1 ? 'has' : 'have'} it.`,
  };
}

/**
 * Option `option` of field `fieldId` as the api lists it now (`GET /api/v1/fields`), so a remove
 * asks from how many documents have it now, not when the page opened: as given when the list
 * didn't answer, and `undefined` when it is gone.
 */
export async function optionNow(
  fieldId: string,
  option: FieldOption,
): Promise<FieldOption | undefined> {
  const fields = await listFields();
  if (!Array.isArray(fields)) return option;
  const field = fields.find((item) => item.id === fieldId);
  return field && hasOptions(field)
    ? field.options.find((item) => item.id === option.id)
    : undefined;
}

/** What came of removing an option: gone (also when someone removed it first), or not, with why. */
type RemoveOptionOutcome = { kind: 'removed' } | { kind: 'refused'; note: string };

/**
 * Turns the answer to `DELETE /api/v1/fields/:id/options/:optionId` (status 0 when the api didn't
 * answer) into what the options page does next.
 */
function removeOptionOutcome(status: number, body: unknown): RemoveOptionOutcome {
  if (status === 204) return { kind: 'removed' };
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'option_not_found') return { kind: 'removed' };
  return {
    kind: 'refused',
    note: `Not removed. ${problem && sayAsIs.has(problem.code) ? problem.detail : troubleText(body)}`,
  };
}

/**
 * Removes option `optionId` of field `fieldId` for good, clearing it from every document that has
 * it, and says what came of it.
 */
export const removeOption = (fieldId: string, optionId: string) =>
  runApiAction(
    (api) =>
      api.DELETE('/api/v1/fields/{id}/options/{optionId}', {
        params: { path: { id: fieldId, optionId } },
      }),
    removeOptionOutcome,
  );
