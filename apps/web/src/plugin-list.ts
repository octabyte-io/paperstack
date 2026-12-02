import { paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { misfitWhy } from '@octabyte-io/paperstack-plugin-sdk/core';
import type { PillTone } from '@paperstack/ui/components/pill';
import { andList } from '@/and-list';
import { type Scope, scopeReach, scopeWords } from '@/access-tokens';
import type { components } from '@/lib/api/schema.gen';

// Plugins as Settings → Plugins shows them (see the glossary's Plugin and Scope): the state pills,
// which scopes are strong, and which plugins can't run here. What a plugin may do is still decided
// by the api; the web only words what it answers.

/** Every plugin PaperStack found in its plugins folder at start-up, as `GET /api/v1/plugins` answers. */
export type PluginList = components['schemas']['PluginList'];

/** One readable plugin, as its manifest describes it, with where it stands. */
export type Plugin = components['schemas']['Plugin'];

/**
 * The data a plugin uninstalled keeping its data still keeps in the organization (a "Kept" row),
 * listed even when the plugin's folder is gone.
 */
export type KeptPluginData = components['schemas']['KeptPluginData'];

/**
 * The plugin that "Install again" on `kept`'s row installs: the one of its name in `list` that can
 * be installed now; none when its folder is gone, doesn't fit or can't be read.
 */
export const installableAgain = (list: PluginList, kept: KeptPluginData): Plugin | undefined =>
  list.plugins.find(({ name, state }) => name === kept.name && state === 'available');

const pluginPageTabs = ['settings', 'jobs', 'scopes'] as const;

/** A tab of a plugin's own page that an address can open it on. */
export type PluginPageTab = (typeof pluginPageTabs)[number];

/**
 * Where an address's `tab` and `needs` open a plugin's page: the tab it names, if one, and the
 * settings to mark as needed.
 */
export function pluginPageOpening(query: Record<string, string | string[] | undefined>): {
  tab: PluginPageTab | undefined;
  needs: string[];
} {
  const { tab, needs } = query;
  return {
    tab: pluginPageTabs.find((each) => each === tab),
    needs: typeof needs === 'string' ? needs.split(',').filter((key) => key !== '') : [],
  };
}

/**
 * The address of plugin `name`'s own page, under Settings › Plugins; opened on `tab`, with the
 * settings `needs` names marked on its settings form when given.
 */
export function pluginPageAddress(
  name: string,
  { tab, needs = [] }: { tab?: PluginPageTab; needs?: readonly string[] } = {},
): string {
  const query = new URLSearchParams();
  if (tab) query.set('tab', tab);
  if (needs.length > 0) query.set('needs', needs.join(','));
  const search = query.toString();
  return `/settings/plugins/${encodeURIComponent(name)}${search === '' ? '' : `?${search}`}`;
}

/** A folder in the plugins folder that isn't a working plugin ("Can't be read"). */
export type UnreadablePluginFolder = components['schemas']['UnreadablePluginFolder'];

/** A pill: its text and colour. */
interface PillFacts {
  label: string;
  tone: PillTone;
}

/**
 * How each state shows: its pill, and for a state that can't run here, why not (after the plugin's
 * name, given the running PaperStack's version).
 */
const stateFacts: Record<
  Plugin['state'],
  PillFacts & { whyNot?: (plugin: Plugin, running: string) => string }
> = {
  available: { label: 'Not installed', tone: 'neutral' },
  installed: { label: 'Installed', tone: 'accent' },
  enabled: { label: 'Enabled', tone: 'success' },
  doesnt_fit: {
    label: 'Doesn’t fit',
    tone: 'warning',
    whyNot: (plugin, running) => {
      // The api's words: a 0.x plugin on a 1.x PaperStack is named as such.
      const fit = plugin.paperstack === null ? null : paperstackFit(plugin.paperstack, running);
      return fit && !fit.fits ? misfitWhy(fit) : 'doesn’t fit this PaperStack';
    },
  },
  missing: {
    label: 'Missing',
    tone: 'warning',
    whyNot: () => 'is held off: its folder is missing from the plugins folder',
  },
  cant_be_read: {
    label: 'Can’t be read',
    tone: 'danger',
    whyNot: () => 'is held off: its folder can’t be read',
  },
  update_failed: {
    label: 'Update failed',
    tone: 'danger',
    whyNot: () => 'is held off: the update of its data failed',
  },
  data_newer: {
    label: 'Data is newer than this plugin',
    tone: 'warning',
    whyNot: () => 'is held off: its data is newer than this plugin',
  },
};

/**
 * The scopes `plugin`'s manifest asks for that aren't approved yet: on turning it on, those it
 * asks to approve (none when it is turned back on with the same scopes); while it is on, those a
 * newer version asks for more ("Needs approval", worked out, never saved).
 */
export const scopesToApprove = (plugin: Plugin): Scope[] =>
  plugin.scopes.filter((scope) => !plugin.installed?.approvedScopes.includes(scope));

/**
 * Whether `plugin` is on while its version asks for scopes not approved yet ("Needs approval"): it
 * keeps running on what was approved until they are.
 */
export const needsApproval = (plugin: Plugin): boolean =>
  plugin.state === 'enabled' && scopesToApprove(plugin).length > 0;

/** A required setting of an installed plugin that is empty: its key and label. */
export type MissingSetting = components['schemas']['MissingPluginSetting'];

/**
 * The required settings of `plugin` that are empty, in its settings list's order (a required
 * secret that can't be unlocked counts): it can't be turned on until they are filled in.
 */
export const missingSettings = (plugin: Plugin): MissingSetting[] =>
  plugin.installed?.missingSettings ?? [];

/**
 * Whether `plugin` is on while a required setting is empty ("Needs settings", worked out, never
 * saved): it is held off, hearing no events and running nothing, until they are filled in.
 */
export const needsSettings = (plugin: Plugin): boolean =>
  plugin.state === 'enabled' && missingSettings(plugin).length > 0;

/** What one item of the "before turning it on" checklist says: "Fill in API key first". */
export const fillInLine = (setting: MissingSetting): string => `Fill in ${setting.label} first`;

/** A needed plugin with the versions of it that will do, as the api gives them: "OCR >=1.2.0". */
export const needLabel = ({ displayName, range }: { displayName: string; range: string }): string =>
  `${displayName} ${range}`;

/**
 * Whether `plugin` is on while a plugin it needs isn't running (a dependent plugin held off): it
 * hears no events and runs nothing until each of its `unmetNeeds` is met, then comes back by itself.
 */
export const waitsOnPlugins = (plugin: Plugin): boolean =>
  plugin.state === 'enabled' && plugin.unmetNeeds.length > 0;

/**
 * Whether `plugin` runs in the organization now, as the api answers: on, and not held off by its
 * folder, an empty required setting or a plugin it needs.
 */
export const runsNow = (plugin: Plugin): boolean => plugin.runs;

/**
 * The pill `plugin`'s state shows as ("Not installed", "Doesn’t fit", "Needs OCR >=1.2.0 and
 * Auto-tag >=1.0.0", "Needs settings", "Needs approval").
 */
export const statePill = (plugin: Plugin): PillFacts =>
  waitsOnPlugins(plugin)
    ? { label: `Needs ${andList(plugin.unmetNeeds.map(needLabel))}`, tone: 'warning' }
    : needsSettings(plugin)
      ? { label: 'Needs settings', tone: 'warning' }
      : needsApproval(plugin)
        ? { label: 'Needs approval', tone: 'warning' }
        : stateFacts[plugin.state];

/**
 * The badge saying a plugin is official (ADR 0090): "Official", or "Not the official copy" for an
 * official name whose UI files aren't the ones this PaperStack was built with; none for the rest.
 */
export const officialBadge = (plugin: Plugin): PillFacts | undefined =>
  ({
    yes: { label: 'Official', tone: 'accent' } as const,
    not_the_official_copy: { label: 'Not the official copy', tone: 'warning' } as const,
    no: undefined,
  })[plugin.official];

/**
 * The strong scopes of `scopes`, in their order: those that let a plugin change things (documents,
 * folders, tags, fields, who has access) or do what can't be undone (delete for good), rather than
 * only see them; their count is marked.
 */
export const strongOf = (scopes: readonly Scope[]): Scope[] =>
  scopes.filter((scope) => scopeReach(scope) !== 'see');

/** "No scopes", "1 scope", "3 scopes". */
export const scopeCountLabel = (count: number): string =>
  count === 0 ? 'No scopes' : count === 1 ? '1 scope' : `${String(count)} scopes`;

/** What `scopes` let a plugin do, one sentence each ("See and download documents."). */
export const scopeSentences = (scopes: readonly Scope[]): string =>
  scopes.map((scope) => `${scopeWords(scope)}.`).join(' ');

/** One line of the "Can't run here" strip: the plugin, and why. */
export interface CantRunHere {
  name: string;
  displayName: string;
  /** Why, after the name ("needs PaperStack ^1.2.0, this is 0.9.0"). */
  why: string;
}

/** The plugins of `list` that can't run here, in its order, each with why. */
export function cantRunHere(list: PluginList): CantRunHere[] {
  return list.plugins.flatMap((plugin) => {
    const { whyNot } = stateFacts[plugin.state];
    if (!whyNot) return [];
    return [
      {
        name: plugin.name,
        displayName: plugin.displayName,
        why: whyNot(plugin, list.paperstackVersion),
      },
    ];
  });
}

/** One line of the "Waiting on another plugin" strip: the held-off plugin, and what it waits on. */
export interface WaitingOnPlugins {
  name: string;
  displayName: string;
  /**
   * What it waits on, after its name ("is held off: it needs OCR >=1.2.0 (it is off)").
   */
  why: string;
}

/** The plugins of `plugins` held off because a plugin they need isn't running, in their order. */
export const waitingOnPlugins = (plugins: readonly Plugin[]): WaitingOnPlugins[] =>
  plugins.filter(waitsOnPlugins).map(({ name, displayName, unmetNeeds }) => ({
    name,
    displayName,
    why: `is held off: it needs ${andList(
      unmetNeeds.map((need) => `${needLabel(need)} (${need.why})`),
    )}`,
  }));
