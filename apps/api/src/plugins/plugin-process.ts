import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Logger } from '@nestjs/common';
import { currentRequestContext, runUnderRequestId } from '../logging/request-context.js';
import { type OwnProcess, startOwnProcess } from '../own-process/run-in-own-process.js';
import type { MembershipRole } from '../database/schema/index.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import {
  type AddItems,
  answerAddItems,
  answerJobStart,
  type StartJob,
} from './plugin-job-start-answers.js';
import type { SettingsHandOver } from './plugin-run-settings.js';
import { PluginLines, type PluginWork } from './plugin-lines.js';
import type { PluginTimings } from './plugin-timings.js';
import { SecretScrubber } from './secret-scrubber.js';

/** The runner each plugin's process starts with, beside this file. */
const runner = fileURLToPath(new URL('./plugin-runner.js', import.meta.url));

/** A plugin's hooks (ADR 0074), each optional. */
export const hookNames = ['onInstall', 'onEnable', 'onDisable'] as const;
export type HookName = (typeof hookNames)[number];

/** How one hook went: done, failed (with the plugin's reason), or stopped at the time limit. */
export type HookOutcome = { ok: true } | { ok: false; why: 'failed' | 'timed_out'; reason: string };

/** How one event handler call went: as a hook, or the handler gave up (the SDK's `GiveUp`). */
export type HandlerOutcome = HookOutcome | { ok: false; why: 'gave_up'; reason: string };

/**
 * How a job's listing step went: the item ids it returned (`null` when the job has no listing
 * step), or why not, as a handler call.
 */
export type ListingOutcome =
  { ok: true; items: readonly string[] | null } | Exclude<HandlerOutcome, { ok: true }>;

/** Plain JSON, as a plugin call's input and answer are. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** How a plugin call went (ADR 0086): the plugin's answer, or why not, as a handler call. */
export type PluginCallOutcome = { ok: true; answer: Json } | Exclude<HandlerOutcome, { ok: true }>;

/** Where a plugin call runs: on one document, or from its plugin's settings section on none. */
export type CallPlace =
  { where: 'document'; documentId: string } | { where: 'settings'; documentId: null };

/**
 * What one plugin call is about: where it runs, its document (none for a settings call, ADR
 * 0109), the input from the plugin's own screen, and the person the api checked, as plain facts.
 */
export type CallFacts = CallPlace & {
  input: Json;
  person: { id: string; name: string; role: MembershipRole };
};

/**
 * How any call went, as the runner answered it: a listing step's answer carries its items, a
 * plugin call's its answer.
 */
type CallOutcome =
  | { ok: true; items?: readonly string[] | null; answer?: Json }
  | Exclude<HandlerOutcome, { ok: true }>;

/** Where an event handler's `ctx.api` calls, and the plugin token it calls with. */
export interface ApiHandOver {
  url: string;
  token: string;
}

/** A stored event as published (ADR 0078): plain JSON, dates as text. */
export type PublishedEvent = { name: string; organizationId: string } & Record<string, unknown>;

/**
 * How a plugin's event handlers match the events its manifest lists, found as its code loads: each
 * handler for an unlisted event is a problem (it can't be read), each listed event without one only
 * worth a warning.
 */
export interface HandlerCheck {
  problems: string[];
  unhandled: string[];
  /** The keys of the jobs its code gives code for (ADR 0075). */
  jobs: string[];
}

/**
 * The plugin's plain database login (ADR 0083): the worker's own database address signed in as
 * the plugin's plain login, and the plugin's schema.
 */
export interface DatabaseLogin {
  connectionString: string;
  schema: string;
}

/** The SQLSTATE PostgreSQL answers a wrong password with. */
const wrongPassword = '28P01';

/** A run of `job` for the plugin's job steps to work on, with its input. */
export interface JobRunCall {
  organizationId: string;
  job: string;
  input: unknown;
  run: { id: string; job: string; startedBy: { id: string; name: string } | null };
}

/** One job item for the plugin's item step to work on, in a run of `job`. */
export interface JobItemCall extends JobRunCall {
  item: string;
}

/** What the runner sends: how the plugin loaded, a plugin's log line, or how a hook went. */
type RunnerMessage =
  | ({ type: 'loaded' } & HandlerCheck)
  | { type: 'unloadable' }
  | { type: 'log'; id: string; level: 'info' | 'warn' | 'error'; message: string }
  | { type: 'done'; id: string }
  | { type: 'listed'; id: string; items: string[] | null }
  | { type: 'answered'; id: string; answer: Json }
  | {
      type: 'start_job';
      id: string;
      /** The runner's id for this start, which the answer carries back. */
      request: string;
      job: string;
      input: unknown;
      key: string | null;
    }
  | {
      type: 'add_items';
      id: string;
      /** The runner's id for this add, which the answer carries back. */
      request: string;
      items: string[];
    }
  | {
      type: 'failed' | 'gave_up';
      id: string;
      reason: string;
      /** The thrown error's stack, when it had one. */
      stack: string | null;
      databaseCode: string | null;
    };

/** Why the other calls in a process end when it is stopped for one call past its time limit. */
const stoppedForAnother =
  'Another call in the plugin’s process ran past its time limit, so the process was stopped.';

/** How long a call may take, and how long it then gets to stop before its process is stopped. */
export interface CallLimits {
  limitMs: number;
  graceMs: number;
  /**
   * Cuts a job step off at once when it fires, as reaching its limit does: its `ctx.signal` fires,
   * it is answered as failed, and it gets the grace to stop (its run was stopped, ADR 0079).
   */
  cutOff?: AbortSignal;
}

/** A hook or handler call waiting for the runner's answer. */
interface Call {
  settle(outcome: CallOutcome): void;
  /** Fires the hook's signal in the runner. */
  abort(): void;
  /** Starts the jobs the call's `ctx.jobs.start` asks for; none where it can't be used. */
  startJob?: StartJob;
  /** Saves the items a job item's `ctx.items.add` adds to its run; none for any other call. */
  addItems?: AddItems;
  /** The ids of the work the call does, which its lines carry. */
  work: PluginWork;
}

/**
 * One plugin's own process (ADR 0070): the runner, started with an empty environment and the
 * plugin's `main`, within the memory cap, its first message handing it the plugin's plain
 * database login when the plugin keeps data (ADR 0083). A call that fails on the database is
 * warned of in the worker's log, naming the plugin. It runs the hooks and event handlers it is asked for,
 * each within the time limit, and writes the plugin's `ctx.log` lines (and anything it prints) to the worker's log under
 * `plugin:<name>`, as it does the stack of each call that failed, each tagged with the ids of the
 * call's work and under its request id (ADR 0130). Each call runs under the request id of the work
 * that asked for it, which the runner sends on the plugin's own api calls. Everything it writes or
 * answers about the plugin's runs shows the plugin's secrets as `[secret]`. Once the process ends, for whatever reason, it runs nothing more: the host starts
 * a new one for the plugin's next work.
 */
export class PluginProcess {
  private readonly lines: PluginLines;
  private readonly pluginsLogger = new Logger('Plugins');
  private readonly process: OwnProcess;
  private readonly calls = new Map<string, Call>();
  private readonly scrubber = new SecretScrubber();
  /** The last line the plugin's process wrote to stderr, which says why it stopped. */
  private lastErrorLine = '';
  /** Whether the plugin's process said it ran out of memory. */
  private outOfMemory = false;
  private ended = false;
  /** Whether the worker is shutting down. */
  private closing = false;
  private stoppedOnPurpose = false;
  /** Why the other calls in it ended, when it was stopped on purpose for one of them. */
  private stoppedFor: string | undefined;
  private readonly exited: Promise<void>;
  private loaded: (check: HandlerCheck | undefined) => void = () => undefined;
  /**
   * How the plugin's handlers match its manifest, once its code loaded; nothing when it couldn't be
   * loaded, the process ended first, or loading took longer than a hook may.
   */
  readonly checked: Promise<HandlerCheck | undefined>;

  constructor(
    private readonly plugin: FoundPlugin,
    private readonly memoryCapMb: number,
    private readonly timings: PluginTimings,
    database: DatabaseLogin | null,
    onEnd: () => void,
  ) {
    this.lines = new PluginLines(plugin.manifest.name, this.scrubber);
    this.checked = new Promise((resolve) => {
      const limit = setTimeout(() => {
        resolve(undefined);
      }, timings.callLimitMs);
      this.loaded = (check) => {
        clearTimeout(limit);
        resolve(check);
      };
    });
    this.process = startOwnProcess({
      script: runner,
      args: [plugin.main, JSON.stringify(plugin.manifest.events)],
      memoryCapMb,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {},
    });
    const { child } = this.process;
    // What it prints outside any call (a call's prints come as its lines), with no work's ids.
    this.eachLine(child.stdout, (line) => {
      this.lines.write('info', line);
    });
    this.eachLine(child.stderr, (line) => {
      if (/out of memory/i.test(line)) this.outOfMemory = true;
      if (line.trim() !== '') this.lastErrorLine = this.scrubber.scrub(line.trim());
      this.lines.write('error', line);
    });
    child.on('message', (message: RunnerMessage) => {
      const work = 'id' in message ? this.calls.get(message.id)?.work : undefined;
      // Under the request id of the call it is about, never that of the work that started the process.
      runUnderRequestId(work?.requestId, () => {
        this.heard(message, work);
      });
    });
    this.send({ type: 'start', database });
    this.exited = new Promise((resolve) => {
      child.once('error', (error) => {
        this.end(`The plugin’s process could not start: ${error.message}`);
        resolve();
      });
      child.once('exit', (code, signal) => {
        this.end(this.whyStopped(code, signal));
        resolve();
      });
    });
    void this.exited.then(onEnd);
  }

  /** Whether a hook is running in it now. */
  get busy(): boolean {
    return this.calls.size > 0;
  }

  /**
   * Runs `hook` for `organizationId` with `settings` as its `ctx.settings`, within the time limit,
   * and answers how it went (a hook giving up has simply failed).
   */
  runHook(
    hook: HookName,
    organizationId: string,
    settings: SettingsHandOver,
    startJob?: StartJob,
  ): Promise<HookOutcome> {
    return this.call(
      (id) => ({ type: 'run', id, hook, context: this.contextFor(organizationId, settings) }),
      'hook',
      undefined,
      startJob,
    ).then((outcome): HookOutcome =>
      !outcome.ok && outcome.why === 'gave_up'
        ? { ok: false, why: 'failed', reason: outcome.reason }
        : outcome,
    );
  }

  /**
   * Hands `event` to the plugin's handler for its name, within the same time limit as a hook, and
   * answers how it went (ADR 0078). Its `ctx.api` calls `api.url` with `api.token`, which also
   * replaces the token of every other call running in the process for that organization (a renewed
   * one). A handler that stops within the grace once its signal fired leaves the process running,
   * with any other calls in it; one that doesn't has the process stopped. Its `ctx.jobs.start` calls go to `startJob`.
   */
  runEvent(
    event: PublishedEvent,
    api: ApiHandOver,
    settings: SettingsHandOver,
    startJob: StartJob,
  ): Promise<HandlerOutcome> {
    return this.call(
      (id) => ({
        type: 'event',
        id,
        event,
        context: { ...this.contextFor(event.organizationId, settings), api },
      }),
      'handler',
      undefined,
      startJob,
      undefined,
      typeof event.id === 'string' ? { eventId: event.id } : {},
    );
  }

  /**
   * Runs the plugin's call `call` for `facts` in `organizationId`, with the same context as an
   * event handler (ADR 0086), and answers the plugin's answer or how it failed; the SDK's `GiveUp`
   * gives up. At the plugin call's own limit it is answered as timed out at once, as a job step is,
   * and its process is restarted when it still runs once the grace is over. Its `ctx.jobs.start`
   * calls go to `startJob`.
   */
  runCall(
    call: string,
    organizationId: string,
    facts: CallFacts,
    api: ApiHandOver,
    settings: SettingsHandOver,
    startJob: StartJob,
  ): Promise<PluginCallOutcome> {
    return this.call(
      (id) => ({
        type: 'call',
        id,
        call,
        facts,
        context: { ...this.contextFor(organizationId, settings), api },
      }),
      'call',
      { limitMs: this.timings.pluginCallLimitMs, graceMs: this.timings.pluginCallGraceMs },
      startJob,
    ).then((outcome) => (outcome.ok ? { ok: true, answer: outcome.answer ?? null } : outcome));
  }

  /**
   * Hands one job item to the plugin's item step for `call.job`, within `limits`, with the same
   * context as an event handler plus the run it works for (ADR 0075), and answers how it went; at
   * its limit at once, whatever it still does (ADR 0080). The SDK's `ItemFailed` answers as giving
   * up: the item fails at once. Its `ctx.items.add` calls go to `addItems`.
   */
  runJobItem(
    call: JobItemCall,
    api: ApiHandOver,
    settings: SettingsHandOver,
    limits: CallLimits,
    addItems: AddItems,
  ): Promise<HandlerOutcome> {
    const { organizationId, ...job } = call;
    return this.call(
      (id) => ({
        type: 'job',
        id,
        ...job,
        context: { ...this.contextFor(organizationId, settings), api },
      }),
      'job',
      limits,
      undefined,
      addItems,
      { runId: call.run.id, item: call.item },
    );
  }

  /**
   * Calls the listing step of `call.job` within `limits`, as {@link runJobItem} works an item
   * (ADR 0075), and answers the item ids it returned; one returning something other than a list of
   * strings failed.
   */
  listJobItems(
    call: JobRunCall,
    api: ApiHandOver,
    settings: SettingsHandOver,
    limits: CallLimits,
  ): Promise<ListingOutcome> {
    const { organizationId, ...job } = call;
    return this.call(
      (id) => ({
        type: 'list',
        id,
        ...job,
        context: { ...this.contextFor(organizationId, settings), api },
      }),
      'job',
      limits,
      undefined,
      undefined,
      { runId: call.run.id },
    ).then((outcome) => (outcome.ok ? { ok: true, items: outcome.items ?? null } : outcome));
  }

  /**
   * The plain data of the plugin context for work in `organizationId`, with the run's `settings`
   * (secrets unlocked, so they go only to this plugin's own process, in this message), its secrets
   * kept to be scrubbed from then on.
   */
  private contextFor(organizationId: string, settings: SettingsHandOver) {
    this.scrubber.keep(settings);
    const { name, version } = this.plugin.manifest;
    return { plugin: { name, version }, organization: { id: organizationId }, settings };
  }

  /**
   * Sends the runner the message `messageOf` makes with a new call id and answers how the call
   * went. At `limits.limitMs` the call's `ctx.signal` fires and it counts as timed out; the process
   * is stopped once `limits.graceMs` is over and the call still runs, and, for a hook, once it
   * settles. A hook or handler call is answered once it settles; a job step or plugin call at its
   * limit, its late result ignored (ADR 0080), or at once when `limits.cutOff` fires, the same way.
   * The call carries the request id of the work running now, for the plugin's own api calls, and
   * its lines carry that and the work's `ids` (ADR 0130).
   */
  private call(
    messageOf: (id: string) => object,
    kind: 'hook' | 'handler' | 'job' | 'call',
    limits: CallLimits = { limitMs: this.timings.callLimitMs, graceMs: this.timings.stopGraceMs },
    startJob?: StartJob,
    addItems?: AddItems,
    ids: Omit<PluginWork, 'requestId'> = {},
  ): Promise<CallOutcome> {
    if (this.ended) {
      return Promise.resolve({ ok: false, why: 'failed', reason: 'The plugin’s process stopped.' });
    }
    const id = randomUUID();
    const requestId = currentRequestContext()?.requestId ?? null;
    const tookLonger = `It took longer than ${String(limits.limitMs / 1000)} seconds`;
    return new Promise((resolve) => {
      let timedOut = false;
      let grace: NodeJS.Timeout | undefined;
      /** Fires the call's signal, gives it the grace to stop, and answers a job step `outcome`. */
      const stopAtSignal = (outcome: CallOutcome) => {
        if (timedOut) return;
        timedOut = true;
        clearTimeout(limit);
        this.send({ type: 'abort', id });
        grace = setTimeout(() => {
          this.stopNow(stoppedForAnother);
        }, limits.graceMs);
        if (kind === 'job' || kind === 'call') resolve(outcome);
      };
      const limit = setTimeout(() => {
        stopAtSignal({ ok: false, why: 'timed_out', reason: `${tookLonger}.` });
      }, limits.limitMs);
      const cutOff = () => {
        stopAtSignal({ ok: false, why: 'failed', reason: 'Its run was stopped.' });
      };
      limits.cutOff?.addEventListener('abort', cutOff, { once: true });
      this.calls.set(id, {
        settle: (outcome) => {
          clearTimeout(limit);
          clearTimeout(grace);
          limits.cutOff?.removeEventListener('abort', cutOff);
          this.calls.delete(id);
          if (!timedOut) {
            resolve(outcome);
            return;
          }
          let reason = `${tookLonger}.`;
          if (kind === 'hook') {
            this.stopNow(stoppedForAnother);
            reason = `${tookLonger}, so it was stopped.`;
          } else if (this.ended) {
            reason = `${tookLonger} and didn’t stop at its signal, so its process was stopped.`;
          }
          // A job step or plugin call was answered at its limit already: this changes nothing.
          resolve({ ok: false, why: 'timed_out', reason });
        },
        abort: () => {
          this.send({ type: 'abort', id });
        },
        startJob,
        addItems,
        work: { ...ids, requestId },
      });
      this.send({ ...messageOf(id), requestId });
      if (limits.cutOff?.aborted) cutOff();
    });
  }

  /**
   * Fires the signal of every hook running in it (the worker is shutting down), gives them the
   * grace to finish, then stops the process. Answers once it has ended.
   */
  async stop(): Promise<void> {
    this.closing = true;
    for (const call of this.calls.values()) call.abort();
    if (!this.busy) this.stopNow();
    const grace = setTimeout(() => {
      this.stopNow();
    }, this.timings.stopGraceMs);
    await this.exited;
    clearTimeout(grace);
  }

  /** Takes in `message` of the runner, about a call doing `work` (none when not known). */
  private heard(message: RunnerMessage, work: PluginWork | undefined): void {
    if (message.type === 'loaded') {
      this.loaded({
        problems: message.problems,
        unhandled: message.unhandled,
        jobs: message.jobs,
      });
      return;
    }
    if (message.type === 'unloadable') {
      this.loaded(undefined);
      return;
    }
    if (message.type === 'start_job') {
      void this.startJob(message);
      return;
    }
    if (message.type === 'add_items') {
      void this.addItems(message);
      return;
    }
    if (message.type === 'log') {
      this.lines.write(message.level, message.message, work);
      return;
    }
    const reason =
      message.type === 'failed' || message.type === 'gave_up'
        ? this.scrubber.scrub(message.reason)
        : '';
    if (message.type === 'failed' && message.stack !== null) {
      this.lines.write('error', message.stack, work);
    }
    if (
      (message.type === 'failed' || message.type === 'gave_up') &&
      message.databaseCode !== null
    ) {
      this.warnOfDatabase(message.databaseCode, reason);
    }
    this.calls.get(message.id)?.settle(
      message.type === 'done'
        ? { ok: true }
        : message.type === 'listed'
          ? { ok: true, items: message.items }
          : message.type === 'answered'
            ? { ok: true, answer: message.answer }
            : {
                ok: false,
                why: message.type === 'gave_up' ? 'gave_up' : 'failed',
                reason,
              },
    );
    if (this.closing && !this.busy) this.stopNow();
  }

  /**
   * Starts the job a call's `ctx.jobs.start` asks for, and answers the runner the run's id or why
   * not: a call with no way to start jobs (inside a job) is refused.
   */
  private async startJob({
    id,
    request,
    job,
    input,
    key,
  }: Extract<RunnerMessage, { type: 'start_job' }>): Promise<void> {
    const answer = await answerJobStart(this.calls.get(id)?.startJob, {
      job,
      input,
      ...(key === null ? {} : { key }),
    });
    this.send({
      type: 'job_start',
      request,
      ...('error' in answer ? { error: this.scrubber.scrub(answer.error) } : answer),
    });
  }

  /**
   * Saves the items a job item's `ctx.items.add` adds to its run, and answers the runner, or why
   * not: a call with no way to add items (not a job item) is refused.
   */
  private async addItems({
    id,
    request,
    items,
  }: Extract<RunnerMessage, { type: 'add_items' }>): Promise<void> {
    const answer = await answerAddItems(this.calls.get(id)?.addItems, items);
    this.send({
      type: 'items_added',
      request,
      ...(answer.error === undefined ? {} : { error: this.scrubber.scrub(answer.error) }),
    });
  }

  /**
   * Warns that a call of the plugin failed on the database (ADR 0068, ADR 0083): a refused query
   * (PostgreSQL's own "permission denied" and the like), or a login whose password doesn't match,
   * as when the worker's `SECRETS_KEY` differs from the api's.
   */
  private warnOfDatabase(code: string, reason: string): void {
    const { name } = this.plugin.manifest;
    if (code === wrongPassword) {
      this.pluginsLogger.warn(
        `The plugin ${name} couldn’t sign in to the database: ${reason}. Check that SECRETS_KEY is the same for the api and the worker.`,
        { plugin: name },
      );
      return;
    }
    this.pluginsLogger.warn(`A database query of the plugin ${name} failed: ${reason}`, {
      plugin: name,
    });
  }

  /** Whether it was stopped, or is stopping, so the host starts a new one for the next work. */
  get stopping(): boolean {
    return this.stoppedOnPurpose || this.ended;
  }

  /**
   * Stops the process on purpose: at a time limit, or as the worker shuts down. Calls still running
   * in it end with `why`, when given.
   */
  private stopNow(why?: string): void {
    if (!this.stoppedOnPurpose) this.stoppedFor = why;
    this.stoppedOnPurpose = true;
    this.process.stop();
  }

  private send(message: unknown): void {
    const { child } = this.process;
    if (!this.ended && child.connected) child.send(message as object);
  }

  /** Ends every hook still waiting with `reason`; nothing more runs in this process. */
  private end(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.loaded(undefined);
    if (!this.stoppedOnPurpose) this.lines.write('error', reason);
    const why = this.closing ? 'The worker is shutting down.' : (this.stoppedFor ?? reason);
    for (const call of [...this.calls.values()]) {
      call.settle({ ok: false, why: 'failed', reason: why });
    }
  }

  /**
   * Why the process stopped on its own: the memory cap (Node says it ran out of memory, or the
   * operating system stopped it), or a crash, with the last line it wrote to stderr.
   */
  private whyStopped(code: number | null, signal: NodeJS.Signals | null): string {
    if (this.outOfMemory || signal !== null) {
      return `It needed more than its ${String(this.memoryCapMb)} MB of memory, so its process was stopped.`;
    }
    return `The plugin’s process stopped (exit code ${String(code)}). ${this.lastErrorLine}`.trim();
  }

  /** Calls `onLine` with each line of `stream`, outside any request. */
  private eachLine(stream: Readable | null, onLine: (line: string) => void): void {
    if (stream) {
      createInterface({ input: stream }).on('line', (line) => {
        runUnderRequestId(null, () => {
          onLine(line);
        });
      });
    }
  }
}
