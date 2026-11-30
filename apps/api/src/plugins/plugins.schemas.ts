import { nameLength, namePattern } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { z } from 'zod';
import { AccessTokenScope } from '../access-tokens/access-tokens.schemas.js';
import { UserRef } from '../documents/user-ref.js';
import { KeptPluginData } from './plugin-data-size.schemas.js';
import { UnmetPluginNeed } from './plugin-needs.schemas.js';

/**
 * A plugin's fixed name, as its manifest must give it: 2 to 40 lowercase letters, digits and
 * single dashes, starting with a letter. Plugin names aren't secret, so a malformed one is a 400.
 */
const PluginName = z
  .string()
  .min(nameLength.min)
  .max(nameLength.max)
  .regex(new RegExp(namePattern, 'u'), 'Must be lowercase letters, digits and single dashes.');

/**
 * The key of one of a plugin's commands, calls or list actions, as its manifest must give it: up
 * to 40 lowercase letters, digits and single dashes, starting with a letter.
 */
export const PluginKey = z
  .string()
  .max(40)
  .regex(new RegExp(namePattern, 'u'), 'Must be lowercase letters, digits and dashes.');

/** The path of an endpoint on one plugin: its fixed name. */
export const PluginParams = z.strictObject({ name: PluginName });
export type PluginParams = z.infer<typeof PluginParams>;

/**
 * Where a plugin stands in the caller's organization: `available` (in the plugins folder, not
 * installed), `installed` (and off), `enabled` (installed and on) or `doesnt_fit` (needs another
 * PaperStack version, so it can't be installed). An installed plugin is held off, kept as it was
 * but never run, while it doesn't fit, its folder is `missing` or its folder `cant_be_read`, the
 * update of its data at the last start failed (`update_failed`, its data as it was), or its data
 * is newer than its folder (`data_newer`); its problems say why.
 */
const PluginState = z
  .enum([
    'available',
    'installed',
    'enabled',
    'doesnt_fit',
    'missing',
    'cant_be_read',
    'update_failed',
    'data_newer',
  ])
  .meta({ id: 'PluginState' });

/** Whether a plugin is official (ADR 0090). */
const PluginOfficial = z
  .enum(['yes', 'not_the_official_copy', 'no'])
  .meta({ id: 'PluginOfficial' });

/** A required plugin setting that is empty: its key and its label. */
const MissingPluginSetting = z
  .object({ key: z.string(), label: z.string() })
  .meta({ id: 'MissingPluginSetting' });

/** What is saved of a plugin installed in the caller's organization (ADR 0077). */
const InstalledPlugin = z
  .object({
    /** The version taken in. */
    version: z.string(),
    /** Whether it is on. */
    enabled: z.boolean(),
    installedAt: z.iso.datetime(),
    installedBy: UserRef,
    /** When and by whom it was last turned on or off; empty until it first is. */
    switchedAt: z.iso.datetime().nullable(),
    switchedBy: UserRef.nullable(),
    /** The scopes approved for it, with when and by whom; empty until they first are. */
    approvedScopes: z.array(AccessTokenScope),
    approvedAt: z.iso.datetime().nullable(),
    approvedBy: UserRef.nullable(),
    /**
     * Each required setting that is empty now (a required secret that can't be unlocked counts),
     * in the settings list's order: while any is, it can't be turned on, and one that is on is held
     * off as "Needs settings" until they are filled in.
     */
    missingSettings: z.array(MissingPluginSetting),
  })
  .meta({ id: 'InstalledPlugin' });

export type InstalledPlugin = z.infer<typeof InstalledPlugin>;

/** A button on the plugin's page (a plugin command), as its manifest lists it now. */
const PluginCommand = z
  .object({
    /** The command's key, fixed in the plugin. */
    key: z.string(),
    /** The button's words. */
    label: z.string(),
    /** One line under the button saying what it does. */
    description: z.string(),
    /** The question an “are you sure?” dialog asks first; empty when it starts at once. */
    confirm: z.string().nullable(),
  })
  .meta({ id: 'PluginCommand' });

/** A plugin another one needs, as the needing plugin's manifest `requires` it. */
const RequiredPlugin = z
  .object({
    /** The needed plugin's fixed name. */
    name: z.string(),
    /**
     * Its display name: its manifest's, else the last one an entry in the caller's organization
     * gave it, else its fixed name.
     */
    displayName: z.string(),
    /** The versions of it that will do, as an npm-style range exactly as the manifest writes it. */
    range: z.string(),
  })
  .meta({ id: 'RequiredPlugin' });

/** An installed plugin in the caller's organization whose manifest needs another one. */
const DependentPlugin = z
  .object({
    name: z.string(),
    displayName: z.string(),
    /** Whether it is on. */
    enabled: z.boolean(),
  })
  .meta({ id: 'DependentPlugin' });

/**
 * One thing a plugin adds to PaperStack, as its manifest's `ui` block lists it (ADR 0101, ADR 0111):
 * where it sits, its words, and who sees it, worked out from its call's action and kind (a section
 * with no call needs only `documents.view`) or a list action's `needs`. It shows only while the
 * plugin runs, and never on a limited document.
 */
const PluginAddition = z
  .object({
    /** The extension point it sits at. */
    point: z.enum([
      'document.toolbar',
      'document.actions',
      'document.sections',
      'document.tabs',
      'document.facts',
      'document.list.actions',
      'document.row-menu',
      'settings.sections',
    ]),
    /** Its key, fixed in the plugin. */
    key: z.string(),
    /** A button's or menu item's words, or a section's title. */
    label: z.string(),
    /**
     * The lowest role that sees it: that role and every role above it. `viewer` is everyone,
     * `member` Members and up, `admin` the Owner and Admins.
     */
    seenFrom: z.enum(['viewer', 'member', 'admin']),
    /**
     * The level that person needs on the document as well (on each selected document, for a list
     * action): `view` for a read call, `edit` for a change call, the level a list action's `needs`
     * implies; `null` for a settings section, which is about no document.
     */
    level: z.enum(['view', 'download', 'delete', 'edit']).nullable(),
  })
  .meta({ id: 'PluginAddition' });

/**
 * A plugin's settings section (ADR 0109): the plugin-drawn part of its page under Settings →
 * Plugins, below its settings form, for the Owner and Admins. Only this read names it, never
 * `listPluginUI`.
 */
const PluginSettingsSection = z
  .object({
    /** Its key, under which the plugin's UI file exports it. */
    key: z.string(),
    title: z.string(),
    /** The settings read call it names for its data, if any. */
    call: z.string().nullable(),
    /** The keys of the plugin's settings calls, the only calls it may run, in the manifest's order. */
    settingsCalls: z.array(z.string()),
    /**
     * The address of its plugin's UI file, which draws it natively: only for an official plugin;
     * `null` otherwise.
     */
    file: z.string().nullable(),
    /** The address of its plugin's UI CSS file: only for an official plugin that has one. */
    css: z.string().nullable(),
    /**
     * The address of its plugin's frame page, which draws it in a sandboxed frame: only for a
     * plugin that isn't official; `null` otherwise.
     */
    frame: z.string().nullable(),
  })
  .meta({ id: 'PluginSettingsSection' });

/**
 * A plugin in the plugins folder, as its manifest describes it, with where it stands. A plugin
 * installed in the caller's organization whose folder is missing or can't be read is answered
 * too, from what is saved of it: its last display name and the version taken in, with no
 * description, range, scopes, events or commands.
 */
export const Plugin = z
  .object({
    /** The plugin's fixed name, which never changes. */
    name: z.string(),
    displayName: z.string(),
    description: z.string().nullable(),
    version: z.string(),
    /**
     * The PaperStack versions it fits, as an npm-style range such as `^0.9.0`; empty while its
     * folder is missing or can't be read.
     */
    paperstack: z.string().nullable(),
    /** The scopes it asks for. */
    scopes: z.array(AccessTokenScope),
    /** The events it wants to hear. */
    events: z.array(z.string()),
    /** Its commands, in the order its page shows their buttons. */
    commands: z.array(PluginCommand),
    /**
     * The plugins it needs, in its manifest's order; a needed plugin that isn't in the plugins
     * folder is listed too. Empty while its folder is missing or can't be read.
     */
    requires: z.array(RequiredPlugin),
    /**
     * Each plugin it needs that isn't running in the caller's organization now, in `requires`'
     * order, worked out live (for a plugin not installed too): while any is, it can't be turned
     * on. Empty while its folder is missing or can't be read.
     */
    unmetNeeds: z.array(UnmetPluginNeed),
    /** The plugins installed in the caller's organization, on or off, that need it, by name. */
    neededBy: z.array(DependentPlugin),
    /**
     * Whether it is an official plugin (ADR 0090), whose sections show directly in the page: `yes`
     * (its name is on PaperStack's list and its UI files are the ones this PaperStack was built
     * with, or it has none); `not_the_official_copy` (an official name with other UI files, treated
     * like any other plugin); or `no`. Always `no` while its folder is missing or can't be read.
     * It changes nothing about its scopes, approval or what it may do.
     */
    official: PluginOfficial,
    /**
     * What it adds to PaperStack: its toolbar button, actions-menu items, sections, tab, fact
     * lines, list actions, row-menu items and settings section, in that order, each list in its
     * manifest's order. Empty while its folder is missing or can't be read.
     */
    adds: z.array(PluginAddition),
    /** Its settings section, if it has one; empty while its folder is missing or can't be read. */
    settingsSection: PluginSettingsSection.nullable(),
    state: PluginState,
    /**
     * Whether it runs in the caller's organization now: it is on and nothing holds it off (its
     * folder, an empty required setting, or a plugin it needs that isn't running). A plugin waiting
     * on "Needs approval" still runs, on what was approved. Worked out live, never saved.
     */
    runs: z.boolean(),
    /** What is saved of it once installed in the caller's organization; empty while it isn't. */
    installed: InstalledPlugin.nullable(),
    /** Why it can't be used here, one sentence each; empty when nothing is wrong. */
    problems: z.array(z.string()),
  })
  .meta({ id: 'Plugin' });

export type Plugin = z.infer<typeof Plugin>;

/** A folder in the plugins folder that isn't a working plugin ("Can't be read"). */
const UnreadablePluginFolder = z
  .object({
    /** The folder's name inside the plugins folder. */
    folder: z.string(),
    /** Every problem with it, one sentence each. */
    problems: z.array(z.string()),
  })
  .meta({ id: 'UnreadablePluginFolder' });

/** Every plugin PaperStack found in its plugins folder at start-up. */
export const PluginList = z
  .object({
    /** The running PaperStack's version, every plugin's `paperstack` range is checked against. */
    paperstackVersion: z.string(),
    /** Every readable plugin, fitting or not, by name. */
    plugins: z.array(Plugin),
    /** Every folder that can't be read, by folder name. */
    unreadable: z.array(UnreadablePluginFolder),
    /**
     * Each plugin not installed in the caller's organization that still keeps data there, having
     * been uninstalled keeping it, by name: its folder may be there or gone.
     */
    kept: z.array(KeptPluginData),
  })
  .meta({ id: 'PluginList' });

export type PluginList = z.infer<typeof PluginList>;

/**
 * Turning a plugin on (ADR 0073): the approval of the scopes it asks for that aren't approved yet,
 * all of them at once. Scopes approved already may be sent again; with nothing new to approve,
 * `[]` will do.
 */
export const EnablePluginInput = z.strictObject({
  approvedScopes: z.array(AccessTokenScope),
});

export type EnablePluginInput = z.infer<typeof EnablePluginInput>;

/**
 * Approving the new scopes a plugin's version asks for ("Needs approval", ADR 0073): every scope it
 * asks for that isn't approved yet, all of them at once. Scopes approved already may be sent again.
 */
export const ApprovePluginScopesInput = z.strictObject({
  approvedScopes: z.array(AccessTokenScope),
});

export type ApprovePluginScopesInput = z.infer<typeof ApprovePluginScopesInput>;

/**
 * Turning a plugin off. While plugins running in the organization need it, `holdOffDependents`
 * must be sent as `true` to turn it off anyway, holding every one of them off; sent when none
 * does, it changes nothing. The body may be left out, as it was before this could be sent.
 */
export const DisablePluginInput = z
  .strictObject({
    holdOffDependents: z.boolean().optional(),
  })
  .optional();

export type DisablePluginInput = z.infer<typeof DisablePluginInput>;

/** A plugin just turned off, and whether its clean-up step went wrong. */
export const DisabledPlugin = z
  .object({
    plugin: Plugin,
    /**
     * "Turned off, but the plugin's clean-up step failed", with why, when its `onDisable` failed,
     * took too long or couldn't run; empty when it went well. The plugin is off either way.
     */
    warning: z.string().nullable(),
  })
  .meta({ id: 'DisabledPlugin' });

export type DisabledPlugin = z.infer<typeof DisabledPlugin>;

/**
 * What uninstalling a plugin does with its plugin data (ADR 0082): `keep` it, untouched and
 * unread (the default), or `delete` the organization's rows, for good. A plugin that keeps no data
 * has nothing to keep or delete, whichever is asked.
 */
export const UninstallPluginQuery = z.strictObject({
  data: z.enum(['keep', 'delete']).default('keep'),
});

export type UninstallPluginQuery = z.infer<typeof UninstallPluginQuery>;
