import { Problem, troubleText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import type { Plugin } from '@/plugin-list';

// A plugin's settings on its details in Settings → Plugins (see the glossary's Plugin setting):
// what each box shows, what the form would save, and reading and saving them through the api. The
// api is the judge: the browser never refuses a value itself.

/** A plugin's settings as the api answers them. */
export type PluginSettings = components['schemas']['PluginSettings'];

/** One setting as the api answers it: plain, or a secret. */
export type PluginSetting = components['schemas']['PluginSettingValue'];

/** One plain setting the form shows, with its saved value (`null` when the default applies). */
export type PlainSetting = Exclude<PluginSetting, { type: 'secret' }>;

/** One pick-several setting: its saved value is a list of option values. */
export type MultiSelectSetting = Extract<PluginSetting, { type: 'multi_select' }>;

/** One secret setting: never its value, only whether it is set, by whom and when. */
export type SecretSetting = Extract<PluginSetting, { type: 'secret' }>;

/** The plain settings among `settings` the form shows, in their order. */
export const plainOf = (settings: readonly PluginSetting[]): PlainSetting[] =>
  settings.filter((setting): setting is PlainSetting => setting.type !== 'secret');

/** The secrets among `settings`, in their order. */
export const secretsOf = (settings: readonly PluginSetting[]): SecretSetting[] =>
  settings.filter((setting): setting is SecretSetting => setting.type === 'secret');

/**
 * What a setting's control holds: the text typed (for text, number and select), on or off (for a
 * toggle), the option values ticked (for multi_select, where an empty list means none ticked), or
 * `null` for nothing of the person's own, so the default applies. An emptied box counts as `null`
 * too.
 */
export type DraftValue = string | boolean | readonly string[] | null;

/** Every setting's control, by key. */
export type Draft = Record<string, DraftValue>;

/** A setting's saved value as its control holds it. */
function draftOf(value: PlainSetting['value']): DraftValue {
  return typeof value === 'number' ? String(value) : value;
}

/** The controls as saved: each setting's saved value, or `null` where the default applies. */
export const savedDraft = (settings: readonly PlainSetting[]): Draft =>
  Object.fromEntries(settings.map((setting) => [setting.key, draftOf(setting.value)]));

/** `null` for an emptied box, so it reads as "nothing of my own" like an untouched one. */
const plain = (value: DraftValue | undefined): DraftValue =>
  value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value;

/** Whether two values a control holds are the same, ticked lists by their items. */
const same = (one: DraftValue, other: DraftValue) =>
  Array.isArray(one) && Array.isArray(other)
    ? one.length === other.length && one.every((item, at) => item === other[at])
    : one === other;

/** What a pick-several setting's boxes show ticked: the person's ticks, else the default, else none. */
export const tickedOf = (setting: MultiSelectSetting, value: DraftValue): readonly string[] =>
  typeof value === 'object' && value !== null ? value : (setting.default ?? []);

/**
 * `values` ticked on `setting`, as its manifest orders the options, whatever order they were
 * ticked in.
 */
export const inOptionOrder = (setting: MultiSelectSetting, values: Iterable<string>): string[] => {
  const picked = new Set(values);
  return setting.options.map(({ value }) => value).filter((value) => picked.has(value));
};

/** What a text, number, toggle or select setting's control shows: the person's value, else the default, else empty. */
export function shownValue(
  setting: Exclude<PlainSetting, MultiSelectSetting>,
  value: DraftValue,
): string | boolean {
  if (setting.type === 'toggle') return typeof value === 'boolean' ? value : setting.default;
  if (typeof value === 'string') return value;
  return setting.default === null ? '' : String(setting.default);
}

/** How a setting's line is tagged: following the default, changed, or with neither. */
export type SettingTag = 'Default' | 'Changed' | 'Not set';

/** `setting`'s tag for `value`: "Changed" when it holds a value of its own. */
export function tagOf(setting: PlainSetting, value: DraftValue): SettingTag {
  if (plain(value) !== null) return 'Changed';
  return setting.type === 'toggle' || setting.default !== null ? 'Default' : 'Not set';
}

/** Whether `setting` has a default for "Use default" to go back to. */
export const hasDefault = (setting: PlainSetting) =>
  setting.type === 'toggle' || setting.default !== null;

/** The value the api is sent for `value`: a number for a number box that reads as one. */
function sentValue(setting: PlainSetting, value: DraftValue): unknown {
  if (setting.type !== 'number' || typeof value !== 'string') return value;
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : value;
}

/**
 * Only the settings `draft` changes from `settings`' saved values, as the save sends them: a
 * value, or `null` to clear it back to the default.
 */
export function changesOf(
  settings: readonly PlainSetting[],
  draft: Draft,
): Record<string, unknown> {
  return Object.fromEntries(
    settings.flatMap((setting) => {
      const now = plain(draft[setting.key]);
      if (same(now, plain(draftOf(setting.value)))) return [];
      return [[setting.key, now === null ? null : sentValue(setting, now)]];
    }),
  );
}

/** The line under a control saying its limits ("10 to 100, whole numbers", "Up to 3"). */
export function limitsOf(setting: PlainSetting): string | undefined {
  if (setting.type === 'multi_select')
    return setting.max === null ? undefined : `Up to ${String(setting.max)}`;
  if (setting.type === 'number') {
    const { min, max } = setting;
    const range =
      min !== null && max !== null
        ? `${String(min)} to ${String(max)}`
        : min !== null
          ? `At least ${String(min)}`
          : max !== null
            ? `At most ${String(max)}`
            : undefined;
    if (!setting.integer) return range;
    return range === undefined ? 'Whole numbers' : `${range}, whole numbers`;
  }
  if (setting.type === 'text') {
    const { minLength, maxLength } = setting;
    if (minLength !== null && maxLength !== null)
      return `${String(minLength)} to ${String(maxLength)} characters`;
    if (minLength !== null) return `At least ${String(minLength)} characters`;
    if (maxLength !== null) return `Up to ${String(maxLength)} characters`;
  }
  return undefined;
}

/**
 * What the form will do to each secret, by key: a new value typed in (to set or replace it), or
 * `null` to clear it. A secret left out stays as it is.
 */
export type SecretDraft = Record<string, string | null>;

/** Only the secrets `draft` really changes: a value typed in (not blank), or `null` to clear one. */
export const secretChangesOf = (draft: SecretDraft): Record<string, string | null> =>
  Object.fromEntries(
    Object.entries(draft).filter(([, value]) => value === null || value.trim() !== ''),
  );

/**
 * The line saying how a secret stands, never showing it: "Set 12 Oct by Sara Lind" (with the
 * year when it isn't this one), "Not set", or that it can't be read and must be entered again.
 */
export function secretLine(
  secret: SecretSetting,
  { now = new Date(), timeZone }: { now?: Date; timeZone?: string } = {},
): string {
  if (secret.state === 'unreadable') return 'Can’t be read, enter it again';
  if (secret.state === 'notSet' || secret.setAt === null) return 'Not set';
  const at = new Date(secret.setAt);
  const yearOf = (date: Date) =>
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric' }).format(date);
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    ...(yearOf(at) === yearOf(now) ? {} : { year: 'numeric' }),
  }).format(at);
  return secret.setBy === null ? `Set ${day}` : `Set ${day} by ${secret.setBy.name}`;
}

/** Plugin `name`'s settings, or `undefined` when the api can't say. */
export async function loadPluginSettings(name: string): Promise<PluginSettings | undefined> {
  try {
    const { data } = await createApiClient().GET('/api/v1/plugins/{name}/settings', {
      params: { path: { name } },
    });
    return data;
  } catch {
    return undefined;
  }
}

/** How a save came out: the settings as now saved, or why not. */
export type SaveOutcome =
  | { kind: 'saved'; settings: PluginSettings }
  | { kind: 'refused'; fieldErrors: Record<string, string> }
  | { kind: 'failed'; problem: string };

/** The statuses whose problem says in words why the save was refused. */
const worded = new Set([403, 404, 409]);

/** The setting a `validation_failed` error names, from its field (`settings.<key>`). */
const keyOf = (field: string) => field.replace(/^settings\./u, '');

/** Saves `changes` to plugin `name`'s settings, all or nothing. */
export async function savePluginSettings(
  name: string,
  changes: Record<string, unknown>,
): Promise<SaveOutcome> {
  try {
    const { data, error, response } = await createApiClient().PATCH(
      '/api/v1/plugins/{name}/settings',
      { params: { path: { name } }, body: { settings: changes } },
    );
    if (data) return { kind: 'saved', settings: data };
    const problem = Problem.safeParse(error).data;
    if (problem?.code === 'validation_failed' && problem.errors) {
      const fieldErrors: Record<string, string> = {};
      for (const { field, message } of problem.errors) fieldErrors[keyOf(field)] ??= message;
      return { kind: 'refused', fieldErrors };
    }
    return {
      kind: 'failed',
      problem: problem && worded.has(response.status) ? problem.detail : troubleText(error),
    };
  } catch {
    return { kind: 'failed', problem: troubleText(undefined) };
  }
}

/**
 * `plugin` as a save of its settings (`saved`) leaves it: its required settings still empty are
 * those the save answered, so the list's "Needs settings" pill, the row's missing labels and the
 * turn-on checklist follow it without reading the list again.
 */
export function withSavedSettings(plugin: Plugin, saved: PluginSettings): Plugin {
  if (plugin.installed === null) return plugin;
  const missingSettings = saved.settings
    .filter(({ key }) => saved.missingRequired.includes(key))
    .map(({ key, label }) => ({ key, label }));
  return { ...plugin, installed: { ...plugin.installed, missingSettings } };
}
