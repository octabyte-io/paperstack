// The manifest check PaperStack reads each plugin folder's `manifest.json` with, before any of
// the plugin's code runs. It lists every problem at once, so an author fixes them in one go.
import type { EventEntry } from '../plugin.js';
import { readEventEntry, type SentVersions, sentVersions } from './event-entries.js';
import {
  type ExperimentalFeature,
  experimentalFeatures,
  experimentalListProblems,
  unlistedFeatures,
} from './experimental-features.js';
import { openRangeWarnings } from './paperstack-fit.js';
import { callsProblems, type PluginCall, readCalls } from './plugin-calls.js';
import { hearableEvents, scopesHear } from './plugin-events.js';
import {
  commandsProblems,
  jobsProblems,
  type PluginCommand,
  type PluginJob,
  unknownJobs,
} from './plugin-jobs.js';
import { type PluginSetting, settingsProblems } from './plugin-settings.js';
import { type PluginUI, readUI, uiProblems } from './plugin-ui.js';
import {
  type DeprecatedParts,
  deprecatedPartWarnings,
  deprecatedParts,
} from './deprecated-parts.js';
import {
  ignoredField,
  nameLength,
  namePattern,
  optionalFields,
  rangePattern,
  requiredFields,
  versionPattern,
} from './rules.js';
import { type Scope, scopes } from './scopes.js';

/** A checked manifest: who the plugin is, which PaperStack versions it fits, what it asks for. */
export interface PluginManifest {
  /** Never changes; a different name is a different plugin. */
  readonly name: string;
  readonly version: string;
  readonly displayName: string;
  readonly description?: string;
  /** The PaperStack versions the plugin fits, as an npm-style range. */
  readonly paperstack: string;
  readonly scopes: readonly Scope[];
  /**
   * The events the plugin hears, each once: a bare name (`document.moved`) or a name with the
   * version it hears (`document.moved@2`).
   */
  readonly events: readonly EventEntry[];
  /** The plugin's settings, in the order the form shows them. */
  readonly settings?: readonly PluginSetting[];
  /** The plugin's jobs: background work given its code in `definePlugin({ jobs })`. */
  readonly jobs?: readonly PluginJob[];
  /** The plugin's commands, in the order its page shows their buttons. */
  readonly commands?: readonly PluginCommand[];
  /** The plugin's calls (ADR 0086), each with the action it needs filled in. */
  readonly calls?: readonly PluginCall[];
  /** What the plugin adds to PaperStack, at each extension point (ADR 0101, ADR 0107). */
  readonly ui?: PluginUI;
  /**
   * The plugins it needs, each by name with the versions that will do as an npm-style range read
   * with prereleases counted (`{ "auto-tag": ">=1.0.0" }`); none when left out.
   */
  readonly requires?: Readonly<Record<string, string>>;
  /**
   * The experimental features the plugin uses (`["document.preview"]`): a manifest using one it doesn't
   * list is refused, so opting in is always a choice. A name PaperStack no longer knows is accepted.
   */
  readonly experimental?: readonly string[];
}

/**
 * A manifest check's answer. Beside the checked manifest or its problems, `warnings` lists what
 * is accepted but likely a mistake (such as a `paperstack` range with no upper end) or due a
 * change (a deprecated part in use), each in one line; `paperstack build` and `paperstack dev`
 * print them.
 */
export type ManifestCheck = (
  | { readonly ok: true; readonly manifest: PluginManifest }
  | { readonly ok: false; readonly problems: readonly string[] }
) & { readonly warnings: readonly string[] };

const knownFields = new Set<string>([...requiredFields, ...optionalFields, ignoredField]);

const isText = (value: unknown): value is string => typeof value === 'string';

/** Whether `value` is a plugin name: the rule for a manifest's `name` and each needed plugin's. */
const isPluginName = (value: unknown): boolean =>
  isText(value) &&
  value.length >= nameLength.min &&
  value.length <= nameLength.max &&
  new RegExp(namePattern, 'u').test(value);

const isRange = (value: unknown): boolean =>
  isText(value) && new RegExp(rangePattern, 'u').test(value);

/** The problems with `requires`: each needed plugin by name, each with a range of its versions. */
function requiresProblems(value: unknown): string[] {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !Object.values(value).every(isText)
  ) {
    return ['"requires" must map each needed plugin’s name to a range of its versions'];
  }
  return Object.entries(value as Record<string, string>).flatMap(([name, range]) => [
    ...(isPluginName(name) ? [] : [`"requires" names "${name}", which is not a plugin name`]),
    ...(isRange(range)
      ? []
      : [
          `"requires" gives ${name} the range "${range}", which is not a range of versions, such as >=1.0.0`,
        ]),
  ]);
}

/** The problem with a plugin named `name` requiring itself, if it does. */
const selfNeed = (name: unknown, requires: unknown): string[] =>
  isText(name) && typeof requires === 'object' && requires !== null && Object.hasOwn(requires, name)
    ? [`"requires" names ${name} itself; a plugin can’t need itself`]
    : [];

/** The problems with a list of names (`scopes`) checked against `known`. */
function listProblems(field: string, value: unknown, known: (item: string) => boolean): string[] {
  if (!Array.isArray(value) || !value.every(isText)) return [`"${field}" must be a list of names`];
  return value.flatMap((item, index) => [
    ...(known(item) ? [] : [`"${field}" names "${item}", which is not a scope`]),
    ...(value.indexOf(item) < index ? [`"${field}" names "${item}" twice`] : []),
  ]);
}

/**
 * The problems with `events`: each entry an event a plugin can hear, bare or with a version still
 * sent (by `sent`), and each event listed once.
 */
function eventsProblems(value: unknown, sent: SentVersions): string[] {
  if (!Array.isArray(value) || !value.every(isText)) return ['"events" must be a list of names'];
  const names = value.map((entry) => readEventEntry(entry).name);
  return value.flatMap((entry, index) => {
    const { name, version } = readEventEntry(entry);
    if (!hearableEvents.has(name)) {
      return [`"events" names "${entry}", which is not an event a plugin can hear`];
    }
    if (value.indexOf(entry) < index) return [`"events" names "${entry}" twice`];
    if (names.indexOf(name) < index) {
      return [`"events" names ${name} twice; list it once, in the version the plugin hears`];
    }
    const versions = sent[name]?.versions ?? [];
    if (version !== undefined && !versions.includes(version)) {
      return [
        `"events" names "${entry}", but version ${String(version)} of ${name} isn’t sent; it sends ${versions.join(', ')}`,
      ];
    }
    return [];
  });
}

/**
 * The warnings for each `events` entry hearing a version that `sent` marks replaced by a newer
 * one, bare names read as the version they hear; the plugin is named `plugin`. None while the
 * list itself is refused: its problems come first.
 */
function replacedEventWarnings(plugin: string, events: unknown, sent: SentVersions): string[] {
  if (!Array.isArray(events) || eventsProblems(events, sent).length > 0) return [];
  return events.map(String).flatMap((entry) => {
    const { name, version } = readEventEntry(entry);
    const heard = sent[name];
    const read = version ?? heard?.bare;
    const newer = read === undefined ? undefined : heard?.replacedBy?.[read];
    if (read === undefined || newer === undefined) return [];
    return [
      `${plugin} listens to ${name} version ${String(read)}, which is replaced by version ${String(newer)}. Listen to "${name}@${String(newer)}" to get it.`,
    ];
  });
}

/** The problems with each field on its own, by field name, `events` read against `sent`. */
const fieldChecks = (sent: SentVersions): Record<string, (value: unknown) => string[]> => ({
  name: (value) =>
    isPluginName(value)
      ? []
      : [
          `"name" must be ${String(nameLength.min)} to ${String(nameLength.max)} lowercase letters, digits and single dashes, starting with a letter and not ending with a dash`,
        ],
  version: (value) =>
    isText(value) && new RegExp(versionPattern, 'u').test(value)
      ? []
      : ['"version" must be a semantic version, such as 1.2.0 or 1.2.0-beta.1'],
  displayName: (value) =>
    isText(value) && value.length > 0 ? [] : ['"displayName" must be text that is not empty'],
  description: (value) => (isText(value) ? [] : ['"description" must be text']),
  paperstack: (value) =>
    isRange(value) ? [] : ['"paperstack" must be a range of PaperStack versions, such as ^0.9.0'],
  scopes: (value) => listProblems('scopes', value, (item) => scopes.includes(item as Scope)),
  events: (value) => eventsProblems(value, sent),
  settings: settingsProblems,
  jobs: jobsProblems,
  commands: commandsProblems,
  calls: callsProblems,
  requires: requiresProblems,
  experimental: experimentalListProblems,
});

/** The events among `events` that `held` doesn't let the plugin hear. */
function uncoveredEvents(held: readonly unknown[], events: readonly unknown[]): string[] {
  return events.flatMap((event) => {
    const { name } = readEventEntry(String(event));
    const needed = hearableEvents.get(name);
    if (needed === undefined || scopesHear(held.map(String), name)) return [];
    return [`Hearing "${String(event)}" needs the ${needed} scope`];
  });
}

/** The fields read into more than they were written as, with what each leaves out filled in. */
const readers: Partial<Record<string, (written: unknown) => unknown>> = {
  calls: readCalls,
  ui: readUI,
};

/**
 * Checks `value`, a manifest as read from its JSON file, against every manifest rule, reading
 * `events` entries that name a version against `sent` (the versions still sent of each event,
 * this SDK's PaperStack's when left out), and warning about each part of `deprecated` it uses
 * (this SDK's deprecated parts when left out).
 */
export function checkManifest(
  value: unknown,
  sent: SentVersions = sentVersions,
  deprecated: DeprecatedParts = deprecatedParts,
): ManifestCheck {
  return checkManifestWith(value, sent, experimentalFeatures, deprecated);
}

/**
 * `checkManifest` with `features` as the experimental manifest features (and `deprecated` as the
 * deprecated parts), so a test can bring its own.
 */
export function checkManifestWith(
  value: unknown,
  sent: SentVersions,
  features: readonly ExperimentalFeature[],
  deprecated: DeprecatedParts = deprecatedParts,
): ManifestCheck {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, problems: ['The manifest must be a JSON object'], warnings: [] };
  }
  const fields = value as Record<string, unknown>;
  const plugin = [fields.displayName, fields.name].find(
    (label): label is string => isText(label) && label.length > 0,
  );
  const warnings = [
    ...(isRange(fields.paperstack) ? openRangeWarnings(String(fields.paperstack)) : []),
    ...replacedEventWarnings(plugin ?? 'The plugin', fields.events, sent),
    ...deprecatedPartWarnings(plugin ?? 'The plugin', fields, deprecated),
  ];
  const problems = [
    ...Object.keys(fields)
      .filter((field) => !knownFields.has(field))
      .map((field) => `"${field}" is not a manifest field`),
    ...requiredFields
      .filter((field) => !Object.hasOwn(fields, field))
      .map((field) => `"${field}" is missing`),
    ...Object.entries(fieldChecks(sent)).flatMap(([field, check]) =>
      Object.hasOwn(fields, field) ? check(fields[field]) : [],
    ),
    ...(Array.isArray(fields.scopes) && Array.isArray(fields.events)
      ? uncoveredEvents(fields.scopes, fields.events)
      : []),
    ...unknownJobs(fields.jobs, fields.commands),
    ...(Object.hasOwn(fields, 'ui') ? uiProblems(fields.ui, fields) : []),
    ...selfNeed(fields.name, fields.requires),
    ...unlistedFeatures(fields, features),
  ];
  if (problems.length > 0) return { ok: false, problems, warnings };
  const manifest = Object.fromEntries(
    Object.entries(fields)
      .filter(([field]) => field !== ignoredField)
      .map(([field, read]) => [field, readers[field]?.(read) ?? read]),
  ) as unknown as PluginManifest;
  return { ok: true, manifest, warnings };
}
