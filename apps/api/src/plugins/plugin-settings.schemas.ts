import { z } from 'zod';
import { UserRef } from '../documents/user-ref.js';

/** What every plugin setting has, whatever its kind. */
const settingBase = {
  /** The fixed name the plugin reads the setting by. */
  key: z.string(),
  label: z.string(),
  /** One line of help under the label; empty when the manifest gives none. */
  help: z.string().nullable(),
  /** Whether it must be filled in before the plugin can be turned on. */
  required: z.boolean(),
};

/** A text setting: its limits, empty where the manifest sets none. */
const TextPluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('text'),
    default: z.string().nullable(),
    minLength: z.number().int().nullable(),
    maxLength: z.number().int().nullable(),
    /** A regular expression every value must match, with what is said when one doesn't. */
    pattern: z.string().nullable(),
    patternMessage: z.string().nullable(),
    /** Whether the form shows a box of several lines. */
    multiline: z.boolean(),
    /** The saved value; empty when none is, so the default applies. */
    value: z.string().nullable(),
  })
  .meta({ id: 'TextPluginSetting' });

/** A number setting: its limits, empty where the manifest sets none. */
const NumberPluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('number'),
    default: z.number().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    /** Whether only whole numbers are taken. */
    integer: z.boolean(),
    /** The saved value; empty when none is, so the default applies. */
    value: z.number().nullable(),
  })
  .meta({ id: 'NumberPluginSetting' });

/** An on/off setting, off by default unless the manifest says otherwise; never required. */
const TogglePluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('toggle'),
    default: z.boolean(),
    /** The saved value; empty when none is, so the default applies. */
    value: z.boolean().nullable(),
  })
  .meta({ id: 'TogglePluginSetting' });

/** One option of a choice or multi_select setting: the value the plugin gets, and what the form shows. */
const PluginSettingOption = z
  .object({ value: z.string(), label: z.string() })
  .meta({ id: 'PluginSettingOption' });

/** A select setting: one of its options, by value. */
const ChoicePluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('select'),
    default: z.string().nullable(),
    options: z.array(PluginSettingOption),
    /** The saved option's value; empty when none is, so the default applies. */
    value: z.string().nullable(),
  })
  .meta({ id: 'ChoicePluginSetting' });

/**
 * A multi_select setting: several of its options, by value, kept in the options' order. An empty list
 * means none ticked; required means at least one must be.
 */
const ChoicesPluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('multi_select'),
    /** The options ticked while nothing is saved; empty when the manifest gives none. */
    default: z.array(z.string()).nullable(),
    /** How many options may be ticked at most; empty when there is no limit. */
    max: z.number().int().nullable(),
    options: z.array(PluginSettingOption),
    /** The saved options' values; empty when none is saved, so the default applies. */
    value: z.array(z.string()).nullable(),
  })
  .meta({ id: 'ChoicesPluginSetting' });

/** Whether a secret is saved: `unreadable` when a stored value can't be opened, never empty. */
const PluginSecretState = z.enum(['set', 'notSet', 'unreadable']).meta({ id: 'PluginSecretState' });

/**
 * Who last set a secret, with their email: the Owner and Admins who read settings see everyone's,
 * and the `paperstack` command names people by it.
 */
export const SecretSetter = UserRef.extend({ email: z.email() }).meta({ id: 'SecretSetter' });

export type SecretSetter = z.infer<typeof SecretSetter>;

/**
 * A secret setting: never its value, not even in part, only whether one is saved, with who last
 * set it and when (both empty while none is).
 */
const SecretPluginSetting = z
  .object({
    ...settingBase,
    type: z.literal('secret'),
    state: PluginSecretState,
    setAt: z.iso.datetime().nullable(),
    setBy: SecretSetter.nullable(),
  })
  .meta({ id: 'SecretPluginSetting' });

/**
 * One of a plugin's settings, as its manifest describes it: a plain one with the value saved in
 * the caller's organization kept apart from the default, or a secret with only whether it is set.
 */
const PluginSettingValue = z
  .discriminatedUnion('type', [
    TextPluginSetting,
    NumberPluginSetting,
    TogglePluginSetting,
    ChoicePluginSetting,
    ChoicesPluginSetting,
    SecretPluginSetting,
  ])
  .meta({ id: 'PluginSettingValue' });

export type PluginSettingValue = z.infer<typeof PluginSettingValue>;

/** A plugin's settings in the caller's organization. */
export const PluginSettings = z
  .object({
    /**
     * The keys of the required settings that have neither a saved value nor a default, and of
     * the required secrets that aren't set or can't be read.
     */
    missingRequired: z.array(z.string()),
    /** Its settings, in the order its manifest lists them. */
    settings: z.array(PluginSettingValue),
  })
  .meta({ id: 'PluginSettings' });

export type PluginSettings = z.infer<typeof PluginSettings>;

/**
 * A save of a plugin's settings: `settings` maps each key to save to its new value, or to `null`
 * to clear it back to its default (a secret: to clear it). Keys left out stay as they are.
 */
export const SavePluginSettingsInput = z
  .strictObject({
    /** Each value is checked against its setting's kind and limits, so any JSON is taken here. */
    settings: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'SavePluginSettingsInput' });

export type SavePluginSettingsInput = z.infer<typeof SavePluginSettingsInput>;
