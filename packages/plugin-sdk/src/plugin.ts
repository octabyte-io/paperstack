// What a plugin writes: `definePlugin` with the hooks, event handlers, jobs and calls it needs, and the
// plugin context every hook, event handler and job gets. Within a major version a context field is only ever added, never renamed
// or removed.
import type {
  PaperStack,
  PaperStackEvent,
  PaperStackEventVersion,
} from '@octabyte-io/paperstack-api-client';

import type { sentEvents } from './manifest/sent-events.gen.js';
import type { Role } from './roles.js';

/** Writes to the worker's log, under the plugin's name. */
export interface PluginLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** Plain JSON: what a job's input may be. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** How a start of a job may be told apart. */
export interface JobStartOptions {
  /**
   * While a run started with this key is waiting or running in the organization, a start with the
   * same key answers that run instead of making a new one.
   */
  readonly key?: string;
}

/** Starts the plugin's jobs, as `ctx.jobs`. */
export interface JobStarter {
  /**
   * Starts a run of `job`, one of the manifest's `jobs`, in this organization, and answers the
   * run's id at once; the run itself happens in the background. `input` is plain JSON of at most
   * 64 KB (null when left out), handed to the job's steps. Works from an event handler and from
   * `onEnable`; throws from `onInstall`, `onDisable` and inside a job, and with
   * {@link tooManyRuns} when the plugin already has 1,000 runs waiting or running in the
   * organization.
   */
  start(job: string, input?: JsonValue, options?: JobStartOptions): Promise<string>;
}

/**
 * The message of the error `ctx.jobs.start` throws when the plugin already has 1,000 runs waiting
 * or running in the organization: compare an error's `message` with it to tell that refusal apart.
 */
export const tooManyRuns = 'Too many runs waiting';

/**
 * `ctx.db`: the plugin's own database (its plugin data), as a Drizzle handle for node-postgres
 * once the plugin imports the SDK's `/data` entry (which gives this its type), plain otherwise.
 * It reaches only the tables of the plugin's own schema, and only the rows of the organization
 * whose event, job or command is being handled: PaperStack sets that organization on each
 * transaction, so each plain query runs in a short transaction of its own, and
 * `ctx.db.transaction(...)` runs its whole callback in one. Raw SQL (`ctx.db.execute(sql`…`)`)
 * runs in the plugin's schema too. Using it in a plugin that ships no migrations, or where no
 * organization is known, throws.
 *
 * - **Core data comes only through `ctx.api`.** A query touching PaperStack's own tables fails
 *   with PostgreSQL's own "permission denied", like any database error: the try fails and the
 *   worker's log warns of it.
 * - **Hold core ids as plain values**, the ones the API answers and events carry, never as
 *   foreign keys: PaperStack never reads, changes or deletes plugin rows when a core record goes.
 * - **Clean up after yourself**: delete your rows about a thing when you hear it is gone, on
 *   `document.deleted`, `tag.deleted`, `folder.deleted`, `field.deleted` and `option.deleted`.
 *   A document in the trash is not gone (it may be restored); one deleted for good is. An event
 *   may be missed, so an API `404` for an id you hold also means "gone".
 * - **Fixed time limits**: each query may take 30 seconds (an open transaction may sit idle as
 *   long); a run of the plugin's migrations waits at most 1 minute for a lock and takes at most
 *   10 minutes. Split longer work into smaller queries, job items or migrations.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled in by the `/data` entry
export interface PluginDatabase {}

/**
 * One value of `ctx.settings`, by the setting's kind: text, secret and select (the option's value)
 * are strings, number a number, toggle a boolean, and multi_select the ticked options' values in the
 * manifest's option order.
 */
export type PluginSettingValue = string | number | boolean | string[];

/**
 * The plugin's settings as `ctx.settings` holds them, one entry per key of its manifest's
 * `settings`: the saved value, else the default, else missing (`undefined`); a toggle with neither
 * is `false`, and text is never `""`.
 */
export type PluginSettings = { readonly [key: string]: PluginSettingValue | undefined };

/**
 * What a plugin's own shape of its settings may be (passed to {@link definePlugin}): each key a
 * setting value, optional where the setting may be missing.
 */
export type SettingsShape<S> = { readonly [K in keyof S]?: PluginSettingValue };

/**
 * What a hook, event handler or job gets to work with each time it runs. `S` is the shape of
 * `ctx.settings`, the plugin's own when it passes one to {@link definePlugin}.
 */
export interface PluginContext<S extends SettingsShape<S> = PluginSettings> {
  /** This plugin, as its manifest names it. */
  readonly plugin: { readonly name: string; readonly version: string };
  /** The organization the plugin runs for. */
  readonly organization: { readonly id: string };
  /**
   * The plugin's settings in this organization, read afresh as this run started (a save while it
   * runs reaches the next run), frozen. A secret reads as its real string, but printing
   * `ctx.settings` or turning it into JSON shows `"[secret]"` in its place.
   *
   * PaperStack shows `[secret]` in place of each of the plugin's secrets in everything it writes
   * about a run, even when the plugin's own code quotes one: its `ctx.log` lines, what it prints,
   * and a failed try's error message and stack, in the worker's log and in the failed tries it
   * keeps. That is where the guarantee ends: nothing stops a plugin's code from sending its own
   * secret elsewhere (to an outside service, into a document, into its own rows), so only send a
   * secret where it is meant to go.
   */
  readonly settings: Readonly<S>;
  readonly log: PluginLog;
  /** Fires when the hook hits its time limit or the worker shuts down: stop work then. */
  readonly signal: AbortSignal;
  readonly jobs: JobStarter;
  /** The plugin's own rows, for this organization only: see {@link PluginDatabase}. */
  readonly db: PluginDatabase;
}

/**
 * What an event handler gets: the plugin context plus `ctx.api`, the api-client's `PaperStack`
 * client, already pointed at PaperStack and signed in as the plugin, so plugin code calls the API
 * like any script and never handles a token. It keeps working as PaperStack renews the plugin's
 * token. Its calls stop when `ctx.signal` fires, unless a call is given a signal of its own.
 */
export interface HandlerContext<
  S extends SettingsShape<S> = PluginSettings,
> extends PluginContext<S> {
  readonly api: PaperStack;
}

/** The job run an item step works for. */
export interface JobRunFacts {
  /** The run's id, as `ctx.jobs.start` answered it. */
  readonly id: string;
  /** The job's key. */
  readonly job: string;
  /** The person who clicked the plugin command that started it; null when the plugin did. */
  readonly startedBy: { readonly id: string; readonly name: string } | null;
}

/**
 * `ctx.items` in a job's item step: adds items to the run it works for, for work too long for one
 * item's 30 seconds (one item per page of a long file, say).
 */
export interface JobItems {
  /**
   * Adds `items` to the run, right after the item adding them and in their order, and resolves
   * once they are saved; ids the run already has (or that repeat) are dropped. Each runs as an
   * item of its own, tried on its own, counted in the run's progress and stopped with it. Throws
   * when an id isn't a string, when the run would hold more than 100,000 items, and from a
   * listing step, which returns its items instead.
   */
  add(items: readonly string[]): Promise<void>;
}

/** What a job's steps get: an event handler's context, plus the run they work for. */
export interface JobContext<S extends SettingsShape<S> = PluginSettings> extends HandlerContext<S> {
  readonly run: JobRunFacts;
  readonly items: JobItems;
}

/** A step the plugin runs when it is installed, turned on or turned off. */
export type PluginHook<S extends SettingsShape<S> = PluginSettings> = (
  ctx: PluginContext<S>,
) => Promise<void>;

/** Every event name PaperStack sends. */
export type EventName = PaperStackEvent['name'];

/** Each event name PaperStack sends, with its versions still sent and the version a bare name hears. */
export type SentEvents = typeof sentEvents;

/** The versions of event `Name` still sent. */
export type SentVersion<Name extends EventName> = Name extends keyof SentEvents
  ? SentEvents[Name]['versions'][number]
  : never;

/**
 * The version a bare `Name` in a manifest hears: the version sent at 1.0 (on PaperStack 0.x, the
 * newest).
 */
export type BareVersion<Name extends EventName> = Name extends keyof SentEvents
  ? SentEvents[Name]['bare']
  : PaperStackEventVersion<Name>;

/**
 * One entry of a manifest's `events`: a bare event name (`document.moved`), or a name with a
 * version still sent (`document.moved@2`), which the plugin then hears.
 */
export type EventEntry = {
  [Name in EventName]: Name | `${Name}@${SentVersion<Name>}`;
}[EventName];

/**
 * The event a handler for manifest entry `Entry` gets: exactly the version it names, or for a bare
 * name the version a bare name hears.
 */
export type EventOf<Entry extends EventEntry> =
  Entry extends `${infer Name extends EventName}@${infer Version extends number}`
    ? PaperStackEvent<Name, Version & PaperStackEventVersion<Name>>
    : Entry extends EventName
      ? PaperStackEvent<Entry, BareVersion<Entry> & PaperStackEventVersion<Entry>>
      : never;

/**
 * What the plugin does on each event it hears, by its exact entry in the manifest's `events` (a
 * bare name or `name@N`); a handler for an entry the manifest doesn't list makes the plugin
 * unreadable. A handler gets the event exactly as PaperStack publishes it, in the one version its
 * entry hears (see {@link EventOf}), and the {@link HandlerContext}. Returning means done; throwing
 * means a failed try, tried again (5 tries in all, the waits doubling from 30 seconds), except
 * {@link GiveUp}, which fails the event at once.
 */
export type EventHandlers<S extends SettingsShape<S> = PluginSettings> = {
  readonly [Entry in EventEntry]?: (event: EventOf<Entry>, ctx: HandlerContext<S>) => Promise<void>;
};

/**
 * The code of one plugin job. A run of it first calls `items` to list the ids of what to work on
 * (duplicates dropped, at most 100,000), then `run` once for each id, each a job item tried on its
 * own; with no `items` a run is a single item, whose id is the job's key. Returning means done;
 * throwing means a failed try, tried again (5 tries in all, the waits doubling from 30 seconds),
 * except {@link ItemFailed}, which fails the item at once. Both get the job's input and the
 * {@link JobContext}; `ctx.signal` fires at the time limit (5 minutes for `items`, 30 seconds
 * for an item) or when the worker shuts down.
 */
export interface PluginJobCode<S extends SettingsShape<S> = PluginSettings> {
  readonly items?: (input: JsonValue, ctx: JobContext<S>) => Promise<readonly string[]>;
  readonly run: (item: string, input: JsonValue, ctx: JobContext<S>) => Promise<void>;
}

/**
 * The code of the plugin's jobs, by the job keys the manifest's `jobs` lists. A listed job with no
 * code here fails each run with "the plugin has no code for this job"; the rest of the plugin loads.
 */
export type PluginJobs<S extends SettingsShape<S> = PluginSettings> = Readonly<
  Record<string, PluginJobCode<S>>
>;

/**
 * What one run of a plugin call is about (ADR 0086): where it runs (its manifest's `where`), the
 * input the plugin's own screen sent, and the person who clicked, as plain facts. A document call
 * gets the document its button or section sits on; a settings call, run from the plugin's settings
 * section by an Owner or Admin, gets none (`documentId` is null; ADR 0109). PaperStack checked the
 * person may run the call (on the document) before the call's code runs. The facts are for showing
 * and logging only: the plugin still acts as itself, through `ctx.api`, and no call can save the
 * plugin's settings.
 */
export type CallFacts = DocumentCallFacts | SettingsCallFacts;

/** The facts of a document call: see {@link CallFacts}. */
export interface DocumentCallFacts {
  readonly where: 'document';
  readonly documentId: string;
  /** Plain JSON from the plugin's own screen; null when it sent none. */
  readonly input: JsonValue;
  readonly person: CallPerson;
}

/** The facts of a settings call, which runs on no document: see {@link CallFacts}. */
export interface SettingsCallFacts {
  readonly where: 'settings';
  readonly documentId: null;
  /** Plain JSON from the plugin's own screen; null when it sent none. */
  readonly input: JsonValue;
  readonly person: CallPerson;
}

/** The person who ran a plugin call, as plain facts. */
export interface CallPerson {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
}

/**
 * The code of one plugin call, by its key in the manifest's `calls`. It gets the call's
 * {@link CallFacts} and an event handler's {@link HandlerContext}, and answers plain JSON for the
 * plugin's own screen; throwing {@link GiveUp} fails it with a message the person can read. Slow
 * work starts a plugin job with `ctx.jobs.start`.
 */
export type PluginCallCode<S extends SettingsShape<S> = PluginSettings> = (
  call: CallFacts,
  ctx: HandlerContext<S>,
) => Promise<JsonValue>;

/**
 * The code of the plugin's calls, by the call keys the manifest's `calls` lists. A listed call with
 * no code here fails each run; the rest of the plugin loads.
 */
export type PluginCalls<S extends SettingsShape<S> = PluginSettings> = Readonly<
  Record<string, PluginCallCode<S>>
>;

/** A plugin: every part is optional, and every function is async. */
export interface Plugin<S extends SettingsShape<S> = PluginSettings> {
  readonly onInstall?: PluginHook<S>;
  readonly onEnable?: PluginHook<S>;
  readonly onDisable?: PluginHook<S>;
  readonly events?: EventHandlers<S>;
  readonly jobs?: PluginJobs<S>;
  readonly calls?: PluginCalls<S>;
}

/**
 * Says what the plugin does. It returns the very object it is given, so a copy of the SDK a bundler
 * slipped into the plugin by mistake still works. Pass the shape of the plugin's settings as `S`
 * (`definePlugin<{ pdfTag: string; loud: boolean }>({ ... })`) to have `ctx.settings` typed so;
 * PaperStack checks every value fits the manifest before each run, not this shape.
 */
export function definePlugin<
  S extends SettingsShape<S> = PluginSettings,
  const P extends Plugin<S> = Plugin<S>,
>(plugin: P): P {
  return plugin;
}
