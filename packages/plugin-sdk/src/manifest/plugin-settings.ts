// The plugin settings list a manifest may carry (`settings`), as one Zod schema: the manifest
// check reads lists with it, and the published JSON Schema is made from it, so an editor and
// PaperStack agree on what a list may hold.
import { z } from 'zod';

import { entryAt, entryName, mustBe } from './list-entries.js';

/** At most this many settings in one list. */
const mostSettings = 50;

/** The setting kinds, in the order problems name them. */
const kinds = ['text', 'number', 'toggle', 'select', 'multi_select', 'secret'] as const;

const label = z
  .string({ error: mustBe('label', 'text') })
  .min(1, { error: '"label" must be 1 to 80 characters' })
  .max(80, { error: '"label" must be 1 to 80 characters' })
  .describe('What the form calls the setting, at most 80 characters.');

const helpMessage = '"help" must be one line of at most 300 characters';

/** What every setting has, whatever its kind. */
const shared = {
  key: z
    .string({ error: mustBe('key', 'text') })
    .regex(/^[a-z][a-zA-Z0-9]*$/u, {
      error: '"key" must be camelCase: a lowercase letter, then letters and digits',
    })
    .describe(
      'The name your code reads the setting by, in camelCase; never reuse it for another meaning.',
    ),
  label,
  help: z
    .string({ error: mustBe('help', 'text') })
    .max(300, { error: helpMessage })
    .regex(/^[^\r\n]*$/u, { error: helpMessage })
    .describe('One line of help under the label, at most 300 characters.')
    .optional(),
};

const required = z
  .boolean({ error: mustBe('required', 'true or false') })
  .describe('Whether the setting must be filled in before the plugin can be turned on.')
  .optional();

const wholeAtLeastZero = (name: string) =>
  z
    .int({ error: `"${name}" must be a whole number, 0 or more` })
    .min(0, { error: `"${name}" must be a whole number, 0 or more` })
    .optional();

const aNumber = (name: string) => z.number({ error: mustBe(name, 'a number') }).optional();

/** Adds a problem about the whole setting to `context`. */
const problem = (context: z.core.$RefinementCtx, message: string) => {
  context.addIssue({ code: 'custom', message, path: [] });
};

const text = z
  .strictObject({
    ...shared,
    type: z.literal('text'),
    required,
    default: z.string({ error: mustBe('default', 'text') }).optional(),
    minLength: wholeAtLeastZero('minLength'),
    maxLength: wholeAtLeastZero('maxLength'),
    pattern: z
      .string({ error: mustBe('pattern', 'text') })
      .describe('A regular expression every value must match.')
      .optional(),
    patternMessage: z
      .string({ error: mustBe('patternMessage', 'text') })
      .min(1, { error: '"patternMessage" must be text that is not empty' })
      .describe('What the form says when a value fails the pattern.')
      .optional(),
    multiline: z
      .boolean({ error: mustBe('multiline', 'true or false') })
      .describe('Whether the form shows a box of several lines.')
      .optional(),
  })
  .superRefine((setting, context) => {
    const { minLength, maxLength, pattern, patternMessage, default: start } = setting;
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength)
      problem(context, `minLength ${String(minLength)} is above maxLength ${String(maxLength)}`);
    let matcher: RegExp | undefined;
    if (pattern !== undefined) {
      try {
        matcher = new RegExp(pattern, 'u');
      } catch {
        problem(context, '"pattern" is not a valid regular expression');
      }
      if (patternMessage === undefined)
        problem(context, '"pattern" needs a "patternMessage" to show when a value fails it');
    } else if (patternMessage !== undefined) {
      problem(context, '"patternMessage" needs a "pattern"');
    }
    if (start === undefined) return;
    const shown = JSON.stringify(start);
    if (minLength !== undefined && start.length < minLength)
      problem(context, `default ${shown} is shorter than minLength ${String(minLength)}`);
    if (maxLength !== undefined && start.length > maxLength)
      problem(context, `default ${shown} is longer than maxLength ${String(maxLength)}`);
    if (matcher !== undefined && !matcher.test(start))
      problem(context, `default ${shown} fails the pattern`);
  });

const number = z
  .strictObject({
    ...shared,
    type: z.literal('number'),
    required,
    default: aNumber('default'),
    min: aNumber('min'),
    max: aNumber('max'),
    integer: z
      .boolean({ error: mustBe('integer', 'true or false') })
      .describe('Whether only whole numbers are taken.')
      .optional(),
  })
  .superRefine(({ min, max, integer, default: start }, context) => {
    if (min !== undefined && max !== undefined && min > max)
      problem(context, `min ${String(min)} is above max ${String(max)}`);
    if (start === undefined) return;
    if (min !== undefined && start < min)
      problem(context, `default ${String(start)} is below min ${String(min)}`);
    if (max !== undefined && start > max)
      problem(context, `default ${String(start)} is above max ${String(max)}`);
    if (integer === true && !Number.isInteger(start))
      problem(context, `default ${String(start)} is not a whole number`);
  });

const toggle = z.strictObject({
  ...shared,
  type: z.literal('toggle'),
  default: z
    .boolean({ error: mustBe('default', 'true or false') })
    .describe('Whether it starts on; off when left out.')
    .optional(),
});

const option = z.strictObject({
  value: z
    .string({ error: mustBe('value', 'text') })
    .min(1, { error: '"value" must be text that is not empty' })
    .describe('What your code gets when this option is picked.'),
  label,
});

const optionsOf = (what: string) =>
  z
    .array(option, { error: mustBe('options', 'a list of options') })
    .min(1, { error: '"options" must list at least one option' })
    .describe(`The options to pick ${what} from, in the order the form shows them.`);

/** The values of `options`, after a problem for each one used twice. */
function optionValues(options: readonly { value: string }[], context: z.core.$RefinementCtx) {
  const values = options.map(({ value }) => value);
  for (const [index, value] of values.entries())
    if (values.indexOf(value) < index) problem(context, `option value "${value}" is used twice`);
  return values;
}

const select = z
  .strictObject({
    ...shared,
    type: z.literal('select'),
    required,
    default: z.string({ error: mustBe('default', 'text') }).optional(),
    options: optionsOf('one'),
  })
  .superRefine(({ options, default: start }, context) => {
    const values = optionValues(options, context);
    if (start !== undefined && !values.includes(start))
      problem(context, `default ${JSON.stringify(start)} is not one of its options`);
  });

const mostTickedMessage = '"max" must be a whole number, 1 or more';

/** What is wrong with a list of ticked options: an item no option has, one ticked twice, too many. */
export type TickedProblem =
  | { readonly kind: 'not_option' | 'twice'; readonly item: string }
  | { readonly kind: 'over_max'; readonly count: number; readonly max: number };

/**
 * What is wrong with `items` as ticks of a `multi_select` setting whose option values are `values`,
 * at most `max`, in the items' order: the manifest check of its default and a save of its value
 * both judge a list by this, each in its own words.
 */
export function tickedProblems(
  items: readonly string[],
  values: readonly string[],
  max: number | undefined,
): TickedProblem[] {
  const problems: TickedProblem[] = [];
  for (const [index, item] of items.entries()) {
    if (!values.includes(item)) problems.push({ kind: 'not_option', item });
    else if (items.indexOf(item) < index) problems.push({ kind: 'twice', item });
  }
  if (max !== undefined && items.length > max)
    problems.push({ kind: 'over_max', count: items.length, max });
  return problems;
}

const multiSelect = z
  .strictObject({
    ...shared,
    type: z.literal('multi_select'),
    required: z
      .boolean({ error: mustBe('required', 'true or false') })
      .describe('Whether at least one option must be ticked before the plugin can be turned on.')
      .optional(),
    max: z
      .int({ error: mostTickedMessage })
      .min(1, { error: mostTickedMessage })
      .describe('How many options may be ticked at most; no more than there are options.')
      .optional(),
    default: z
      .array(z.string(), { error: mustBe('default', 'a list of option values') })
      .describe('The options ticked while nothing is saved, each once.')
      .optional(),
    options: optionsOf('several'),
  })
  .superRefine(({ options, max, required: needed, default: start }, context) => {
    const values = optionValues(options, context);
    if (max !== undefined && max > values.length)
      problem(
        context,
        `max ${String(max)} is above the number of options, ${String(values.length)}`,
      );
    if (start === undefined) return;
    if (needed === true && start.length === 0)
      problem(context, 'default must tick at least one option, as it is required');
    for (const found of tickedProblems(start, values, max)) {
      if (found.kind === 'over_max')
        problem(context, `default lists ${String(found.count)} options, above max ${String(max)}`);
      else
        problem(
          context,
          `default item ${JSON.stringify(found.item)} ${found.kind === 'twice' ? 'is used twice' : 'is not one of its options'}`,
        );
    }
  });

const secret = z.strictObject({ ...shared, type: z.literal('secret'), required });

export const settingSchema = z.discriminatedUnion('type', [
  text,
  number,
  toggle,
  select,
  multiSelect,
  secret,
]);

/**
 * One plugin setting as a manifest lists it: every kind has a camelCase `key` the code reads it by,
 * a `label` and an optional one-line `help`.
 */
export type PluginSetting =
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'text';
      required?: boolean | undefined;
      default?: string | undefined;
      minLength?: number | undefined;
      maxLength?: number | undefined;
      /** A regular expression every value must match. */
      pattern?: string | undefined;
      /** What the form says when a value fails the pattern. */
      patternMessage?: string | undefined;
      /** Whether the form shows a box of several lines. */
      multiline?: boolean | undefined;
    }
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'number';
      required?: boolean | undefined;
      default?: number | undefined;
      min?: number | undefined;
      max?: number | undefined;
      integer?: boolean | undefined;
    }
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'toggle';
      default?: boolean | undefined;
    }
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'select';
      required?: boolean | undefined;
      default?: string | undefined;
      options: { value: string; label: string }[];
    }
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'multi_select';
      required?: boolean | undefined;
      /** At most this many options may be ticked. */
      max?: number | undefined;
      default?: string[] | undefined;
      options: { value: string; label: string }[];
    }
  | {
      key: string;
      label: string;
      help?: string | undefined;
      type: 'secret';
      required?: boolean | undefined;
    };

/** The settings list: flat, ordered as the form shows it, each key used once. */
export const pluginSettingsSchema = z
  .array(settingSchema, { error: '"settings" must be a list of settings' })
  .max(mostSettings, {
    error: `"settings" may list at most ${String(mostSettings)} settings`,
  })
  .superRefine((settings, context) => {
    const keys = settings.map(({ key }) => key);
    for (const [index, key] of keys.entries())
      if (keys.indexOf(key) < index)
        context.addIssue({
          code: 'custom',
          message: '"key" is used by an earlier setting',
          path: [index, 'key'],
        });
  })
  .describe(
    "The plugin's settings, in the order the form shows them: text, number, toggle, select, multi_select or secret.",
  );

/** What a property that doesn't belong says: two of them are rules of their own. */
function notAProperty(kind: unknown, property: string, inOption: boolean): string {
  if (inOption) return `"${property}" is not a property of an option`;
  if (kind === 'secret' && property === 'default') return 'a secret can’t have a default';
  if (kind === 'toggle' && property === 'required') return 'a toggle can’t be required';
  return `"${property}" is not a property of a ${String(kind)} setting`;
}

/** One issue as plain sentences, each naming the setting (and option) it is about. */
function problemsOfIssue(list: unknown, issue: z.core.$ZodIssue): string[] {
  const [index, ...rest] = issue.path;
  if (typeof index !== 'number') return [issue.message];
  const entry = entryAt(list, index);
  if (entry === undefined) return [`Setting ${String(index + 1)} must be an object`];
  const name = entryName('Setting', entry, index);
  const optionIndex = rest[0] === 'options' ? rest[1] : undefined;
  const where = typeof optionIndex === 'number' ? `option ${String(optionIndex + 1)}'s ` : '';
  const messages =
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => notAProperty(entry.type, key, where !== ''))
      : issue.code === 'invalid_union'
        ? [`"type" must be ${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1) ?? ''}`]
        : [issue.message];
  return messages.map((message) => `${name}: ${where}${message}`);
}

/** The problems with a settings list, each naming its entry; none when the list is good. */
export function settingsProblems(list: unknown): string[] {
  const read = pluginSettingsSchema.safeParse(list);
  return read.success ? [] : read.error.issues.flatMap((issue) => problemsOfIssue(list, issue));
}
