// The plugin under test, run inside the test's own process as the worker runs a plugin: its hooks
// and event handlers get the plugin context, its handlers a `ctx.api` that is the real api-client
// sending each request to the in-memory PaperStack, and what it logs and calls is kept as plain
// lists for the test to read.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { noPluginData } from '@paperstack/plugin-data/no-plugin-data';

import type { PluginManifest } from '../manifest/check-manifest.js';
import { readEventEntry } from '../manifest/event-entries.js';
import { scopesHear } from '../manifest/plugin-events.js';
import { sentEvents } from '../manifest/sent-events.gen.js';
import type {
  EventEntry,
  HandlerContext,
  JobContext,
  JobItems,
  JobStarter,
  PluginJobCode,
  Plugin,
  PluginContext,
} from '../plugin.js';
import type { AnyEvent, Hearer, TryOutcome } from './event-delivery.js';
import { fetchFor } from './in-memory/server.js';
import {
  JobRuns,
  type JobWorker,
  listingAddsRefused,
  type RunToWork,
  type StepTry,
} from './job-runs.js';
import { hookStartsRefused, jobStarter, jobStartsRefused } from './job-starts.js';
import type { Caller, Moment, SentEvent, World } from './in-memory/world.js';
import { SavedSettings, type TestSettings } from './saved-settings.js';

/** One API call the plugin made, as plain data. */
export interface ApiCallMade {
  readonly method: string;
  /** The address's path, such as `/api/v1/documents/<id>/tags/<tagId>`, without the query. */
  readonly path: string;
  readonly status: number;
  /** The refusal's `code`, or null when the call succeeded. */
  readonly code: string | null;
}

/** One line the plugin wrote with `ctx.log`. */
export interface PluginLogLine {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
}

/** Where the plugin's `ctx.api` and a person's client send their calls. */
export const address = 'http://paperstack.test';

/** Why a try failed, as the worker reports it. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Whether `error` is the SDK's `GiveUp`, told as the worker tells it: by the mark it carries, so a
 * copy of the SDK bundled into the plugin gives up too.
 */
const marked = (error: unknown, mark: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as Record<symbol, unknown>)[Symbol.for(mark)] === true;

/** Why a job run fails whose job the plugin's code has no steps for. */
const noCode = 'The plugin has no code for this job.';

/** Where the plugin stands: on, off, or held off while a required setting is empty. */
export type PluginState = 'on' | 'off' | 'needs_settings';

/** A lifecycle hook. */
type Hook = 'onInstall' | 'onEnable' | 'onDisable';

/** One installed plugin in one test environment. */
export class PluginUnderTest implements Hearer, JobWorker {
  readonly apiCalls: ApiCallMade[] = [];
  readonly log: PluginLogLine[] = [];
  readonly jobRuns = new JobRuns();
  readonly #controller = new AbortController();
  readonly #settings: SavedSettings;
  /** Whether its switch is on, held off or not. */
  #switchedOn = false;
  /** Since when it hears events: when it was last turned on or came back, while it hears. */
  #onSince: Moment['exact'] | undefined;
  readonly #api: PaperStack;

  constructor(
    readonly plugin: Plugin<never>,
    readonly manifest: PluginManifest,
    readonly world: World,
    readonly caller: Extract<Caller, { kind: 'plugin' }>,
    /** `ctx.db`: the plugin's data, or one that throws when it keeps none. */
    readonly database: PluginContext['db'] = noPluginData as PluginContext['db'],
  ) {
    const fetch = fetchFor(world, caller, ({ request, status, code }) => {
      this.apiCalls.push({
        method: request.method,
        path: new URL(request.url).pathname,
        status,
        code,
      });
    });
    this.#api = new PaperStack({ url: address, token: 'plugin-token', fetch });
    this.#settings = new SavedSettings(manifest.settings ?? []);
  }

  /** The keys of the jobs the manifest lists. */
  get #jobs(): string[] {
    return (this.manifest.jobs ?? []).map(({ key }) => key);
  }

  /**
   * The context a run gets, starting jobs with `jobs`, its settings read afresh; only the defaults
   * before it is installed.
   */
  #context(jobs: JobStarter, defaultsOnly = false): PluginContext {
    const line = (level: PluginLogLine['level']) => (message: unknown) => {
      this.log.push({ level, message: this.#settings.hide(String(message)) });
    };
    return {
      plugin: { name: this.manifest.name, version: this.manifest.version },
      organization: { id: this.world.organizationId },
      settings: this.#settings.forRun(defaultsOnly),
      log: { info: line('info'), warn: line('warn'), error: line('error') },
      signal: this.#controller.signal,
      jobs,
      db: this.database,
    };
  }

  /** The context an event handler or a call gets: a hook's, plus `ctx.api`. */
  handlerContext(): HandlerContext {
    return {
      ...this.#context(jobStarter(this.jobRuns, this.#jobs, 'event')),
      api: this.#api,
    };
  }

  /**
   * The context a job's steps get: an event handler's, starting no jobs, plus the run and its
   * `ctx.items`.
   */
  #jobContext({ id, job, startedBy }: RunToWork, items: JobItems): JobContext {
    return {
      ...this.#context(jobStartsRefused),
      api: this.#api,
      run: { id, job, startedBy },
      items,
    };
  }

  /** Why a try failed, with each secret the plugin was handed shown as `[secret]`. */
  #reasonOf(error: unknown): string {
    return this.#settings.hide(reasonOf(error));
  }

  /** Runs one lifecycle hook, if the plugin has it; throws its reason when it fails. */
  async #runHook(hook: Hook): Promise<void> {
    const step = (this.plugin as Plugin)[hook];
    if (step === undefined) return;
    const jobs =
      hook === 'onEnable'
        ? jobStarter(this.jobRuns, this.#jobs, 'turn_on')
        : hookStartsRefused(hook);
    try {
      await step(this.#context(jobs, hook === 'onInstall'));
    } catch (error) {
      throw new Error(this.#reasonOf(error), { cause: error });
    }
  }

  /** The keys of the required settings that are empty now. */
  get missingSettings(): string[] {
    return this.#settings.missing.map(({ key }) => key);
  }

  /** "Fill in API key first." while a required setting is empty; else undefined. */
  get settingsNeeded(): string | undefined {
    return this.#settings.needs;
  }

  /** Whether a required setting is empty now. */
  get needsSettings(): boolean {
    return this.#settings.needs !== undefined;
  }

  get state(): PluginState {
    if (!this.#switchedOn) return 'off';
    return this.#settings.needs === undefined ? 'on' : 'needs_settings';
  }

  /** Runs `onInstall`, as installing does; it gets only the settings' defaults. */
  async install(): Promise<void> {
    try {
      await this.#runHook('onInstall');
    } catch (error) {
      throw new Error(`The plugin’s onInstall failed: ${reasonOf(error)}`, { cause: error });
    }
  }

  /**
   * Turns the plugin on as PaperStack does: refused while it is on or needs settings, then
   * `onEnable`, then the switch; a failing hook leaves it off.
   */
  async enable(): Promise<void> {
    if (this.#switchedOn) throw new Error(`${this.manifest.displayName} is on already.`);
    const needs = this.#settings.needs;
    if (needs !== undefined) throw new Error(needs);
    try {
      await this.#runHook('onEnable');
    } catch (error) {
      // The runs it started would never run.
      this.jobRuns.dropTurnOn();
      throw new Error(`The plugin’s onEnable failed: ${reasonOf(error)}`, { cause: error });
    }
    this.switchOn();
  }

  /**
   * Turns the plugin on with no hook, as a plugin left on is; it hears the events sent from now
   * on, unless a required setting is empty.
   */
  switchOn(): void {
    this.#switchedOn = true;
    this.#onSince = this.state === 'on' ? this.world.now().exact : undefined;
  }

  /**
   * Turns the plugin off as PaperStack does: it stops hearing events at once, waiting ones
   * dropped, then `onDisable` runs as clean-up. It is off even when the hook fails.
   */
  async disable(): Promise<void> {
    if (!this.#switchedOn) throw new Error(`${this.manifest.displayName} is off already.`);
    const held = this.state === 'needs_settings';
    this.#switchedOn = false;
    this.#onSince = undefined;
    // Its job runs stop for good before the clean-up runs.
    this.jobRuns.stopLive();
    if (held) return;
    try {
      await this.#runHook('onDisable');
    } catch (error) {
      throw new Error(`Turned off, but the plugin’s clean-up step failed: ${reasonOf(error)}`, {
        cause: error,
      });
    }
  }

  /**
   * Saves `values` as PaperStack saves them, reaching the next run; a plugin held off by an empty
   * required setting comes back by itself once it is filled, and is held off again if one empties.
   */
  saveSettings(values: TestSettings): void {
    const before = this.state;
    this.#settings.save(values);
    if (this.state === before) return;
    this.#onSince = this.state === 'on' ? this.world.now().exact : undefined;
  }

  /**
   * Whether the plugin hears `sent`, as the worker decides: it was on when the event was sent and
   * still is, it lists the event and has a handler for it, its scopes cover it, and it didn't cause
   * the event itself. It hears the event in the version its manifest entry names (a bare name: the
   * version a bare name hears); the test environment sends each event in its newest version only,
   * so one listening to another version hears nothing, as an event holding no data of that
   * version is dropped.
   */
  hears({ event, causedBy, sentAt }: SentEvent): boolean {
    const { manifest } = this;
    return (
      this.#onSince !== undefined &&
      this.#onSince <= sentAt &&
      causedBy !== manifest.name &&
      this.#entryOf(event)?.version === event.version &&
      scopesHear(manifest.scopes, event.name) &&
      this.#handlerOf(event) !== undefined
    );
  }

  /** The manifest entry listing `event`'s name, with the version it hears; none when it lists none. */
  #entryOf(event: AnyEvent): { entry: EventEntry; version: number | undefined } | undefined {
    const entry = this.manifest.events.find((each) => readEventEntry(each).name === event.name);
    if (entry === undefined) return undefined;
    const bare = (sentEvents as Partial<Record<string, { bare: number }>>)[event.name]?.bare;
    return { entry, version: readEventEntry(entry).version ?? bare };
  }

  #handlerOf(event: AnyEvent) {
    const entry = this.#entryOf(event)?.entry;
    return (entry === undefined ? undefined : (this.plugin as Plugin).events?.[entry]) as
      ((event: AnyEvent, ctx: HandlerContext) => Promise<void>) | undefined;
  }

  /** Hands `event` to its handler once; a handler that throws never throws into the test. */
  async tryOnce(event: AnyEvent): Promise<TryOutcome> {
    try {
      await this.#handlerOf(event)?.(event, this.handlerContext());
      return { error: null, gaveUp: false };
    } catch (error) {
      return { error: this.#reasonOf(error), gaveUp: marked(error, 'paperstack.give-up') };
    }
  }

  /** The steps of the job `run` is of, if the plugin's code has them. */
  #stepsOf(run: RunToWork): PluginJobCode | undefined {
    const jobs = (this.plugin as Plugin).jobs ?? {};
    return Object.hasOwn(jobs, run.job) ? jobs[run.job] : undefined;
  }

  /** One try of a job step: `ItemFailed` fails it at once; it never throws into the test. */
  async #tryStep<T>(
    run: RunToWork,
    step: (steps: PluginJobCode) => Promise<T>,
  ): Promise<StepTry<T>> {
    const steps = this.#stepsOf(run);
    if (!steps) return { ok: false, noCode: true, gaveUp: false, error: noCode };
    try {
      return { ok: true, value: await step(steps) };
    } catch (error) {
      const gaveUp = marked(error, 'paperstack.item-failed');
      return { ok: false, noCode: false, gaveUp, error: this.#reasonOf(error) };
    }
  }

  listOnce(run: RunToWork): Promise<StepTry<readonly string[] | null>> {
    return this.#tryStep(run, async ({ items }) => {
      if (items === undefined) return null;
      const listed: unknown = await items(run.input, this.#jobContext(run, listingAddsRefused));
      if (!Array.isArray(listed) || listed.some((item) => typeof item !== 'string')) {
        throw new Error('Its listing step must return a list of item ids, each a string.');
      }
      return listed as string[];
    });
  }

  workOnce(run: RunToWork, item: string, items: JobItems): Promise<StepTry<undefined>> {
    return this.#tryStep(run, async (steps) => {
      await steps.run(item, run.input, this.#jobContext(run, items));
      return undefined;
    });
  }

  /** Stops what the plugin still runs, as the worker does when it shuts down. */
  stop(): void {
    this.#controller.abort();
  }
}
