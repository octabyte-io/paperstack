// What a plugin's settings may hold, judged from the settings list its manifest gives (already
// checked by the manifest check): the strict schema a save is judged by, and the value a run gets.
// PaperStack's api and the SDK's test environment both judge settings with these. A left-out key
// stays as saved, `null` clears a value back to its default, and every message names the setting
// by its label.
import { z } from 'zod';

import type { PluginSettingValue } from '../plugin.js';
import { type PluginSetting, type TickedProblem, tickedProblems } from './plugin-settings.js';

/** A secret longer than this is refused. */
const longestSecret = 4096;

const counted = (count: number) => count.toLocaleString('en');

/** Text that is empty or only spaces counts as not set. */
const blankAsNotSet = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? null : value;

function textOf(setting: Extract<PluginSetting, { type: 'text' }>) {
  const { label, minLength, maxLength, pattern, patternMessage } = setting;
  let text = z.string({ error: `${label} must be text` });
  if (minLength !== undefined)
    text = text.min(minLength, {
      error: `${label} must be at least ${counted(minLength)} characters`,
    });
  if (maxLength !== undefined)
    text = text.max(maxLength, {
      error: `${label} must be at most ${counted(maxLength)} characters`,
    });
  if (pattern !== undefined) text = text.regex(new RegExp(pattern, 'u'), { error: patternMessage });
  return text;
}

function numberOf(setting: Extract<PluginSetting, { type: 'number' }>) {
  const { label, min, max, integer } = setting;
  let number = z.number({ error: `${label} must be a number` });
  if (integer === true) number = number.int({ error: `${label} must be a whole number` });
  if (min !== undefined)
    number = number.min(min, { error: `${label} must be at least ${String(min)}` });
  if (max !== undefined)
    number = number.max(max, { error: `${label} must be at most ${String(max)}` });
  return number;
}

type MultiSelectSetting = Extract<PluginSetting, { type: 'multi_select' }>;

/** A multi_select value: a list of distinct options, at most `max`, put in the options' order. */
function ticksOf(setting: MultiSelectSetting) {
  const { label, options, max } = setting;
  const values = options.map(({ value }) => value);
  const labels = options.map(({ label: shown }) => shown).join(', ');
  const error = `${label} must be a list of its options`;
  return z
    .array(z.string({ error }), { error })
    .superRefine((items, context) => {
      const messageOf = (found: TickedProblem) => {
        if (found.kind === 'over_max')
          return `${label} can have at most ${counted(found.max)} ticked`;
        const item = JSON.stringify(found.item);
        return found.kind === 'twice'
          ? `${label} lists ${item} twice`
          : `${label} can’t hold ${item}: pick from ${labels}`;
      };
      for (const found of tickedProblems(items, values, max))
        context.addIssue({ code: 'custom', message: messageOf(found) });
    })
    .transform((items) => values.filter((value) => items.includes(value)));
}

/** What one setting's saved value must be, before `null` (clear) is added. */
export function settingValueSchema(setting: PluginSetting): z.ZodType {
  switch (setting.type) {
    case 'text':
      return textOf(setting);
    case 'number':
      return numberOf(setting);
    case 'toggle':
      return z.boolean({ error: `${setting.label} must be on or off` });
    case 'select': {
      const values = setting.options.map(({ value }) => value);
      const labels = setting.options.map(({ label }) => label).join(', ');
      const error = `${setting.label} must be one of ${labels}`;
      return z.string({ error }).refine((value) => values.includes(value), { error });
    }
    case 'multi_select':
      return ticksOf(setting);
    case 'secret':
      return z.string({ error: `${setting.label} must be text` }).max(longestSecret, {
        error: `${setting.label} must be at most ${counted(longestSecret)} characters`,
      });
  }
}

/** The schema a save of `settings`' values is judged by: `{ key: value | null }`, keys optional. */
export function settingsSaveSchema(settings: readonly PluginSetting[]) {
  const shape = Object.fromEntries(
    settings.map((setting) => [
      setting.key,
      z.preprocess(blankAsNotSet, settingValueSchema(setting).nullable()).optional(),
    ]),
  );
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((key) => `"${key}" is not a setting of this plugin`).join('; ')
        : undefined,
  });
}

/** Whether `setting` must be filled in before its plugin can run. */
export const isRequired = (setting: PluginSetting): boolean =>
  'required' in setting && setting.required === true;

/** Whether `setting` has a default that fills it while nothing is saved (a secret never has). */
export const hasDefault = (setting: PluginSetting): boolean =>
  'default' in setting && setting.default !== undefined;

const isEmpty = (value: unknown) =>
  value === null || (typeof value === 'string' && value.trim() === '');

/** One problem with a save: the key it is about (a setting's, or one that isn't) and why. */
export interface SettingProblem {
  readonly key: string;
  readonly message: string;
}

/** A save judged: the values to save (`null` clears one), or every problem it has. */
export type SettingsSaveCheck =
  | { readonly ok: true; readonly values: Readonly<Record<string, PluginSettingValue | null>> }
  | { readonly ok: false; readonly problems: readonly SettingProblem[] };

/**
 * Judges a save of `values` against `settings`: values that don't fit, keys that aren't a setting,
 * and required settings it would leave empty (that have no default to fall back to), each problem
 * in the list's order, keys that aren't a setting last.
 */
export function checkSettingsSave(
  settings: readonly PluginSetting[],
  values: Readonly<Record<string, unknown>>,
): SettingsSaveCheck {
  const read = settingsSaveSchema(settings).safeParse(values);
  const problems: SettingProblem[] = (read.error?.issues ?? []).flatMap((issue) =>
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => ({ key, message: `"${key}" is not a setting of this plugin` }))
      : [{ key: String(issue.path[0]), message: issue.message }],
  );
  for (const setting of settings) {
    if (!isRequired(setting)) continue;
    const value = values[setting.key];
    if (setting.type === 'multi_select' && Array.isArray(value) && value.length === 0) {
      problems.push({ key: setting.key, message: `${setting.label} needs at least one ticked` });
      continue;
    }
    if (hasDefault(setting)) continue;
    if (setting.key in values && isEmpty(value)) {
      problems.push({ key: setting.key, message: `${setting.label} can’t be left empty` });
    }
  }
  if (read.success && problems.length === 0) {
    return { ok: true, values: read.data as Record<string, PluginSettingValue | null> };
  }
  const place = (key: string) => {
    const index = settings.findIndex((setting) => setting.key === key);
    return index === -1 ? settings.length : index;
  };
  return { ok: false, problems: problems.sort((a, b) => place(a.key) - place(b.key)) };
}

/** Whether `value` is something `setting` may hold now: of its kind, within its limits, never "". */
const fits = (setting: PluginSetting, value: unknown): value is PluginSettingValue =>
  value !== '' && value !== null && settingValueSchema(setting).safeParse(value).success;

/**
 * Whether `value`, saved for `setting`, is kept when a new version of the plugin brings `setting`
 * (ADR 0077): while it still fits it. A multi_select list is kept while it is a list of text, even with
 * items no longer among the options, so they come back if the options do (ADR 0113).
 */
export function keepsSavedValue(setting: PluginSetting, value: unknown): boolean {
  if (setting.type === 'multi_select')
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
  return settingValueSchema(setting).safeParse(value).success;
}

/**
 * A multi_select setting's value in a run with `saved` saved for it (ADR 0113): the saved items still
 * among the options, in their order. When that leaves nothing of a non-empty list, or a required
 * setting empty, or more than `max`, the default; else missing.
 */
function multiSelectRunValue(setting: MultiSelectSetting, saved: unknown): string[] | undefined {
  const fallback = setting.default === undefined ? undefined : [...setting.default];
  if (!keepsSavedValue(setting, saved)) return fallback;
  const items = saved as string[];
  const kept = setting.options.map(({ value }) => value).filter((value) => items.includes(value));
  const emptied = kept.length === 0 && (items.length > 0 || isRequired(setting));
  const tooMany = setting.max !== undefined && kept.length > setting.max;
  return emptied || tooMany ? fallback : kept;
}

/**
 * The value `setting` holds in a run with `saved` saved for it (`undefined` when nothing is): the
 * saved value while it still fits, else the default, else missing (`undefined`); a toggle with
 * neither is `false`. A multi_select list keeps the saved items still among the options. A secret is its saved text, never empty, and has no default.
 */
export function runValueOf(setting: PluginSetting, saved: unknown): PluginSettingValue | undefined {
  if (setting.type === 'secret') {
    return typeof saved === 'string' && saved !== '' ? saved : undefined;
  }
  if (setting.type === 'multi_select') return multiSelectRunValue(setting, saved);
  if (fits(setting, saved)) return saved;
  if (setting.type === 'toggle') return setting.default ?? false;
  return fits(setting, setting.default) ? setting.default : undefined;
}
