// The plugin runner (ADR 0070, ADR 0074): the entry file of each plugin's own process, started by
// the worker's plugin host with an empty environment, the path of the plugin's `main` and the events
// its manifest lists (as JSON) as its arguments. It makes the plugin's imports of the Plugin SDK
// and of Drizzle load the copies PaperStack supplies (the plugins' own Drizzle, ADR 0141), loads
// the plugin, checks its event handlers against those events, takes the plugin's plain database
// login from the host's first message (ADR 0083), and for each hook, event, job item or plugin
// call the host asks for, builds the plugin context (its `ctx.db` included), calls the hook, the
// event's handler, the job step or the call, and answers. It talks to the host only in plain-JSON
// messages over Node's IPC channel. Plain JavaScript, so Node runs this same file in tests and
// once built.
import { jobStartLimits, notPlainAt, pluginCallLimits } from '@paperstack/limits';
import { noPluginData } from '@paperstack/plugin-data/no-plugin-data';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { registerSuppliedImports } from './plugin-runner-imports.js';

registerSuppliedImports();

/** @typedef {{ name: string, version: string }} PluginId */
/** @typedef {{ values: Record<string, string | number | boolean>, secrets: string[] }} SettingsHandOver */
/** @typedef {{ plugin: PluginId, organization: { id: string }, settings: SettingsHandOver }} HookContext */
/** @typedef {HookContext & { api: { url: string, token: string } }} HandlerContext */
/** The request id of the work asking for a call (ADR 0130), sent on its ctx.api calls. @typedef {{ requestId?: string | null }} Traced */
/** @typedef {{ id: string, job: string, startedBy: { id: string, name: string } | null }} RunFacts */
/** @typedef {Traced & { type: 'job', id: string, job: string, item: string, input: unknown, run: RunFacts, context: HandlerContext }} JobMessage */
/** @typedef {Traced & { type: 'list', id: string, job: string, input: unknown, run: RunFacts, context: HandlerContext }} ListMessage */
/** @typedef {Traced & { type: 'call', id: string, call: string, facts: { where: 'document' | 'settings', documentId: string | null, input: unknown, person: { id: string, name: string, role: string } }, context: HandlerContext }} CallMessage */
/** @typedef {import('./plugin-runner-db.js').DatabaseLogin} DatabaseLogin */
/** @typedef {{ type: 'job_start', request: string, runId?: string, error?: string }} StartAnswer */
/** @typedef {{ type: 'items_added', request: string, error?: string }} AddAnswer */
/** @typedef {{ type: 'start', database: DatabaseLogin | null } | StartAnswer | AddAnswer | { type: 'run', id: string, hook: string, context: HookContext } | (Traced & { type: 'event', id: string, event: { name: string }, context: HandlerContext }) | JobMessage | ListMessage | CallMessage | { type: 'abort', id: string }} HostMessage */

/** @param {unknown} message */
const send = (message) => {
  // The host may have gone; nothing is left to tell.
  if (process.connected) process.send?.(message);
};

/**
 * The host's id of the hook, handler, job step or plugin call running now, kept for everything it
 * starts, so what it prints goes to the host as its lines (ADR 0130).
 * @type {AsyncLocalStorage<string>}
 */
const inCall = new AsyncLocalStorage();

/**
 * Makes the plugin's prints during a call its lines, sent to the host one per printed line, so the
 * host tags them with the call's work as it does `ctx.log` lines (`console.warn` a warning,
 * `console.error` an error, the rest info). Printed outside any call (as the plugin loads), they go
 * to standard output and standard error as before.
 */
const printsAsLines = () => {
  /** @type {[keyof Console & ('log' | 'info' | 'debug' | 'warn' | 'error'), 'info' | 'warn' | 'error'][]} */
  const levels = [
    ['log', 'info'],
    ['info', 'info'],
    ['debug', 'info'],
    ['warn', 'warn'],
    ['error', 'error'],
  ];
  for (const [method, level] of levels) {
    const printed = globalThis.console[method].bind(globalThis.console);
    globalThis.console[method] = (/** @type {unknown[]} */ ...args) => {
      const id = inCall.getStore();
      if (id === undefined) {
        printed(...args);
        return;
      }
      for (const message of format(...args).split(/\r?\n/))
        send({ type: 'log', id, level, message });
    };
  }
};
printsAsLines();

/**
 * PostgreSQL's own error behind `error` (Drizzle wraps it as its `cause`), told by the SQLSTATE
 * code it carries; none for any other error.
 * @param {unknown} error
 * @returns {{ code: string, message: string } | undefined}
 */
const databaseErrorOf = (error) => {
  for (let found = error; found instanceof Error; found = found.cause) {
    const { code } = /** @type {Error & { code?: unknown }} */ (found);
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      return { code, message: found.message };
    }
  }
  return undefined;
};

/**
 * Why `error` happened, in one line for the admin: a database error as PostgreSQL said it.
 * @param {unknown} error
 */
const reasonOf = (error) =>
  databaseErrorOf(error)?.message ?? (error instanceof Error ? error.message : String(error));

/**
 * A failed answer to call `id` for `error`, with its stack, and the SQLSTATE code when it came from
 * the database, so the host can warn of it.
 * @param {'failed' | 'gave_up'} type
 * @param {string} id
 * @param {unknown} error
 */
const failure = (type, id, error) => ({
  type,
  id,
  reason: reasonOf(error),
  stack: error instanceof Error && typeof error.stack === 'string' ? error.stack : null,
  databaseCode: databaseErrorOf(error)?.code ?? null,
});

const [main = '', listedJson = '[]'] = process.argv.slice(2);
/** The events the plugin's manifest lists. */
const listedValue = /** @type {unknown} */ (JSON.parse(listedJson));
const listed = Array.isArray(listedValue) ? listedValue.map(String) : [];
/**
 * The manifest entry listing event `name`, a bare name or `name@N` (the version it hears), whose
 * handler gets that event.
 * @param {string} name
 */
const entryOf = (name) => listed.find((entry) => entry === name || entry.startsWith(`${name}@`));

/** A plugin whose code and manifest disagree: it loaded, but can't be read. */
class Unreadable extends Error {}

/** The entries of `part` of the plugin, by name, when it is an object. @param {unknown} part */
const entriesOf = (part) =>
  typeof part === 'object' && part !== null
    ? /** @type {Record<string, unknown>} */ (part)
    : /** @type {Record<string, unknown>} */ ({});

/** The job steps of `job` in the loaded plugin, when it gives it code. */
const jobStepsOf = (/** @type {Record<string, unknown>} */ loaded, /** @type {string} */ job) => {
  const steps = entriesOf(entriesOf(loaded.jobs)[job]);
  return typeof steps.run === 'function' ? steps : undefined;
};

/**
 * Tells the host how the plugin's event handlers match its manifest's events (ADR 0069): each
 * handler for an event the manifest doesn't list is a problem, which makes the plugin unreadable;
 * a listed event without a handler is only worth a warning. Tells it which jobs have code too.
 * @param {Record<string, unknown>} loaded
 */
const checkHandlers = (loaded) => {
  const handled = Object.keys(entriesOf(loaded.events));
  const problems = handled
    .filter((event) => !listed.includes(event))
    .map((event) => `Its code handles ${event}, which its manifest doesn’t list`);
  const jobs = Object.keys(entriesOf(loaded.jobs)).filter((job) => jobStepsOf(loaded, job));
  send({
    type: 'loaded',
    problems,
    unhandled: listed.filter((event) => !handled.includes(event)),
    jobs,
  });
  if (problems.length > 0) throw new Unreadable(`The plugin can’t be read: ${problems.join('; ')}`);
};

/** The plugin's default export, loaded as the process starts. @type {Promise<Record<string, unknown>> | undefined} */
let loading;

/** Loads the plugin once; a plugin that can't be loaded or read fails each hook with why. */
const plugin = () => {
  loading ??= import(pathToFileURL(main).href).then(
    (/** @type {{ default?: unknown }} */ module) => {
      const loaded = module.default;
      if (typeof loaded !== 'object' || loaded === null) {
        throw new Error('The plugin’s main file has no plugin as its default export.');
      }
      const found = /** @type {Record<string, unknown>} */ (loaded);
      checkHandlers(found);
      return found;
    },
  );
  return loading;
};

// Loaded at once, so a process kept running while the plugin is on holds it ready. Why it can't
// be loaded goes to the worker's log here (why it can't be read, to the host), and to each hook's
// answer.
plugin().catch((/** @type {unknown} */ error) => {
  if (error instanceof Unreadable) return;
  process.stderr.write(`The plugin can’t be loaded: ${reasonOf(error)}\n`);
  send({ type: 'unloadable' });
});

/** The signals of the hooks running now, by the host's id for each. @type {Map<string, AbortController>} */
const running = new Map();

/** How a secret shows when `ctx.settings` is printed or turned into JSON. */
const hidden = '[secret]';

/**
 * The run's `ctx.settings` (ADR 0074): a frozen plain object, one entry per key the host handed
 * over, each read as its real value. Printed (`console.log`, `util.inspect`) or turned into JSON,
 * it shows each secret as `[secret]`.
 * @param {SettingsHandOver} handOver
 */
const settingsOf = ({ values, secrets }) => {
  const shown = () =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, secrets.includes(key) ? hidden : value]),
    );
  const settings = { ...values };
  Object.defineProperty(settings, 'toJSON', { value: shown });
  Object.defineProperty(settings, Symbol.for('nodejs.util.inspect.custom'), { value: shown });
  return Object.freeze(settings);
};

/**
 * The plugin's plain database login, as the host's first message handed it over; null when the
 * plugin keeps no data. Never in the process's environment (ADR 0083).
 * @type {DatabaseLogin | null}
 */
let login = null;

/**
 * The code of `ctx.db`, loaded the first time and only for a plugin that keeps data, so a process
 * that keeps none stays as small as it was.
 * @type {Promise<typeof import('./plugin-runner-db.js')> | undefined}
 */
let databaseLoading;

/** `ctx.db` for work in `organizationId` (ADR 0071). @param {string | undefined} organizationId */
const databaseOf = async (organizationId) => {
  if (login === null) return noPluginData;
  databaseLoading ??= import('./plugin-runner-db.js');
  const { databaseFor } = await databaseLoading;
  return databaseFor(login, organizationId);
};

/** The longest dedupe key a start may give. */
const { longestKey } = jobStartLimits;

/** The starts of jobs waiting for the host's answer, by this runner's id for each. @type {Map<string, { resolve: (runId: string) => void, reject: (error: Error) => void }>} */
const starting = new Map();

/**
 * `ctx.jobs` of call `id` (ADR 0075): each start, once its input is checked to be plain JSON, is
 * handed to the host, which saves the run (or answers the live one with its key) and answers its
 * id, or why not.
 * @param {string} id
 */
const jobsOf = (id) => ({
  start(
    /** @type {unknown} */ job,
    /** @type {unknown} */ input = null,
    /** @type {unknown} */ options = {},
  ) {
    if (typeof job !== 'string' || job === '') {
      return Promise.reject(
        new Error('ctx.jobs.start needs the key of one of the manifest’s jobs.'),
      );
    }
    const where = notPlainAt(input, 'input');
    if (where) {
      return Promise.reject(
        new Error(
          `The job’s input must be plain JSON (text, numbers, true or false, null, lists and plain objects); ${where} isn’t.`,
        ),
      );
    }
    const { key } = /** @type {{ key?: unknown }} */ (options ?? {});
    if (key !== undefined && (typeof key !== 'string' || key === '' || key.length > longestKey)) {
      return Promise.reject(
        new Error(`The key of a job start must be text of 1 to ${String(longestKey)} characters.`),
      );
    }
    const request = globalThis.crypto.randomUUID();
    return new Promise((resolve, reject) => {
      starting.set(request, { resolve, reject });
      send({ type: 'start_job', id, request, job, input, key: key ?? null });
    });
  },
});

/** Takes in the host's answer to a start. @param {StartAnswer} answer */
const started = ({ request, runId, error }) => {
  const waiting = starting.get(request);
  starting.delete(request);
  if (runId === undefined) waiting?.reject(new Error(error));
  else waiting?.resolve(runId);
};

/** The adds of items waiting for the host's answer, by this runner's id for each. @type {Map<string, { resolve: () => void, reject: (error: Error) => void }>} */
const adding = new Map();

/**
 * `ctx.items` of job item `id` (ADR 0075): each add, once its ids are checked to be strings, is
 * handed to the host, which saves them in the item's run right after it, or answers why not.
 * @param {string} id
 */
const itemsOf = (id) => ({
  add(/** @type {unknown} */ items) {
    if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
      return Promise.reject(new Error('ctx.items.add needs a list of item ids, each a string.'));
    }
    const request = globalThis.crypto.randomUUID();
    return new Promise((resolve, reject) => {
      adding.set(request, { resolve, reject });
      send({ type: 'add_items', id, request, items });
    });
  },
});

/** `ctx.items` of a listing step, which returns its items instead. */
const listingItems = {
  add: () => Promise.reject(new Error('A listing step can’t add items: it returns them.')),
};

/** Takes in the host's answer to an add of items. @param {AddAnswer} answer */
const added = ({ request, error }) => {
  const waiting = adding.get(request);
  adding.delete(request);
  if (error === undefined) waiting?.resolve();
  else waiting?.reject(new Error(error));
};

/** `ctx.jobs` of a hook: only `onEnable` starts jobs (ADR 0075). @param {string} id @param {string} hook */
const hookJobsOf = (id, hook) =>
  hook === 'onEnable'
    ? jobsOf(id)
    : {
        start: () =>
          Promise.reject(
            new Error(
              `ctx.jobs.start can’t be used in ${hook}: a plugin starts its jobs from an event handler or onEnable.`,
            ),
          ),
      };

/**
 * A plugin context for one hook (ADR 0074): plain data, its settings, a logger, its signal and
 * `ctx.db`.
 */
const contextOf = async (
  /** @type {string} */ id,
  /** @type {HookContext} */ context,
  /** @type {AbortSignal} */ signal,
) => {
  /** @param {'info' | 'warn' | 'error'} level */
  const line = (level) => (/** @type {unknown} */ message) => {
    send({ type: 'log', id, level, message: String(message) });
  };
  return {
    plugin: { name: context.plugin.name, version: context.plugin.version },
    organization: { id: context.organization.id },
    settings: settingsOf(context.settings),
    log: { info: line('info'), warn: line('warn'), error: line('error') },
    signal,
    db: await databaseOf(context.organization.id),
  };
};

/**
 * The plugin token of each organization, as the host last handed it over. Each `ctx.api` reads it
 * as every call starts, so a renewed token reaches calls already running too, and plugin code
 * never sees it. @type {Map<string, string>}
 */
const tokens = new Map();

/**
 * The `fetch` over Node's own `http` and `https`, loaded the first time anything sends, so a
 * process that never sends stays as small as it was.
 * @type {Promise<typeof import('./plugin-runner-fetch.js')> | undefined}
 */
let fetchLoading;

/**
 * Sends `input` as the global `fetch` would, over Node's own `http` and `https`.
 * @param {string | URL | Request} input
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
const sendRequest = async (input, init) => {
  fetchLoading ??= import('./plugin-runner-fetch.js');
  const { nodeFetch } = await fetchLoading;
  const whole = input instanceof globalThis.Request && init === undefined;
  return nodeFetch(whole ? input : new globalThis.Request(input, init));
};

// Under `--jitless` Node's own `fetch` can't read answers (it needs WebAssembly), so the plugin's
// calls to outside services go through this one instead (ADR 0070: its process can use the network).
globalThis.fetch = sendRequest;

/**
 * The api-client, loaded the first time an event handler runs, so a process that only runs hooks
 * stays as small as it was.
 * @type {Promise<typeof import('@octabyte-io/paperstack-api-client')> | undefined}
 */
let clientLoading;

/**
 * An event handler's context (ADR 0078): a hook's, plus `ctx.api`, the api-client's client at the
 * api's private address, signed in with the plugin's token for the organization, sending
 * `requestId` (when the work has one) as each call's `X-Request-Id`, its calls stopped by `signal`
 * unless given a signal of their own.
 */
const handlerContextOf = async (
  /** @type {string} */ id,
  /** @type {HandlerContext} */ context,
  /** @type {AbortSignal} */ signal,
  /** @type {string | null | undefined} */ requestId,
) => {
  const organizationId = context.organization.id;
  const handedOver = context.api.token;
  tokens.set(organizationId, handedOver);
  clientLoading ??= import('@octabyte-io/paperstack-api-client');
  const { PaperStack } = await clientLoading;
  const api = new PaperStack({
    url: context.api.url,
    token: () => tokens.get(organizationId) ?? handedOver,
    signal,
    fetch: (request) => {
      // The id of the work it runs in, so its calls show under it in the api's log (ADR 0130).
      if (requestId) request.headers.set('x-request-id', requestId);
      return sendRequest(request);
    },
  });
  return { ...(await contextOf(id, context, signal)), api, jobs: jobsOf(id) };
};

/**
 * Whether `error` is the SDK's `GiveUp` or `ItemFailed` (in a job), told by the mark it
 * carries (so a copy of the SDK bundled into the plugin works too).
 * @param {unknown} error
 * @param {string} mark
 */
const isMarked = (error, mark) =>
  typeof error === 'object' &&
  error !== null &&
  /** @type {Record<symbol, unknown>} */ (error)[Symbol.for(mark)] === true;

/**
 * Hands one event, exactly as the host sent it (in the version the plugin hears), to the plugin's
 * handler for its manifest entry, and answers how it went (ADR 0078): returning is done, the SDK's
 * `GiveUp` gives up, any other throw failed.
 * @param {Extract<HostMessage, { type: 'event' }>} message
 */
async function handle({ id, event, context, requestId }) {
  const controller = new globalThis.AbortController();
  running.set(id, controller);
  try {
    const { events } = await plugin();
    const entry = entryOf(event.name);
    const handler =
      typeof events === 'object' && events !== null && entry !== undefined
        ? /** @type {Record<string, unknown>} */ (events)[entry]
        : undefined;
    if (typeof handler !== 'function') {
      throw new Error(`The plugin has no handler for ${event.name}.`);
    }
    const call = /** @type {(event: unknown, ctx: unknown) => Promise<void>} */ (handler);
    await call(event, await handlerContextOf(id, context, controller.signal, requestId));
    send({ type: 'done', id });
  } catch (error) {
    send(failure(isMarked(error, 'paperstack.give-up') ? 'gave_up' : 'failed', id, error));
  } finally {
    running.delete(id);
  }
}

/**
 * The call's answer `answer` (`undefined` as `null`), once checked to be plain JSON of at most the
 * answer limit; else throws why not (ADR 0086).
 * @param {unknown} answer
 */
const checkedAnswer = (answer = null) => {
  const where = notPlainAt(answer, 'answer');
  if (where) {
    throw new Error(
      `The call’s answer must be plain JSON (text, numbers, true or false, null, lists and plain objects); ${where} isn’t.`,
    );
  }
  const { mostAnswerBytes } = pluginCallLimits;
  if (Buffer.byteLength(JSON.stringify(answer)) > mostAnswerBytes) {
    throw new Error(`The call’s answer is over ${String(mostAnswerBytes / 1024)} KB.`);
  }
  return answer;
};

/**
 * Runs one plugin call (ADR 0086) with the call's facts and an event handler's context, and
 * answers what it answered, once checked (see {@link checkedAnswer}): the SDK's `GiveUp` gives up,
 * any other throw failed.
 * @param {CallMessage} message
 */
async function answerCall({ id, call, facts, context, requestId }) {
  const controller = new globalThis.AbortController();
  running.set(id, controller);
  try {
    const code = entriesOf((await plugin()).calls)[call];
    if (typeof code !== 'function') throw new Error('The plugin has no code for this call.');
    const step = /** @type {(facts: unknown, ctx: unknown) => Promise<unknown>} */ (code);
    const answer = await step(
      facts,
      await handlerContextOf(id, context, controller.signal, requestId),
    );
    send({ type: 'answered', id, answer: checkedAnswer(answer) });
  } catch (error) {
    send(failure(isMarked(error, 'paperstack.give-up') ? 'gave_up' : 'failed', id, error));
  } finally {
    running.delete(id);
  }
}

/** Refuses every start of a job from inside a job (ADR 0075). */
const noJobsInJobs = {
  start: () => Promise.reject(new Error('A job can’t start a job.')),
};

/**
 * Calls one step of job `message.job` (ADR 0075), which `call` picks from the job's steps and calls
 * with an event handler's context plus the run and `ctx.items` (adding to the run from an item
 * step only), and answers what it answers: the SDK's `ItemFailed` fails the step at once (as
 * giving up), any other throw failed.
 * @param {JobMessage | ListMessage} message
 * @param {(steps: Record<string, unknown>, ctx: unknown) => Promise<object>} call
 */
async function jobStep({ type, id, job, run: facts, context, requestId }, call) {
  const controller = new globalThis.AbortController();
  running.set(id, controller);
  try {
    const steps = jobStepsOf(await plugin(), job);
    if (!steps) throw new Error('The plugin has no code for this job.');
    const ctx = await handlerContextOf(id, context, controller.signal, requestId);
    const items = type === 'job' ? itemsOf(id) : listingItems;
    send({ id, ...(await call(steps, { ...ctx, jobs: noJobsInJobs, run: facts, items })) });
  } catch (error) {
    send(failure(isMarked(error, 'paperstack.item-failed') ? 'gave_up' : 'failed', id, error));
  } finally {
    running.delete(id);
  }
}

/**
 * Hands one job item to the plugin's item step of its job, and answers how it went: returning is
 * done. @param {JobMessage} message
 */
const work = (message) =>
  jobStep(message, async (steps, ctx) => {
    const step = /** @type {(item: string, input: unknown, ctx: unknown) => Promise<void>} */ (
      steps.run
    );
    await step(message.item, message.input, ctx);
    return { type: 'done' };
  });

/**
 * Calls the listing step of the job and answers the item ids it returned, or `null` when the job
 * has none (its run is one item). @param {ListMessage} message
 */
const list = (message) =>
  jobStep(message, async (steps, ctx) => {
    if (typeof steps.items !== 'function') return { type: 'listed', items: null };
    const step = /** @type {(input: unknown, ctx: unknown) => Promise<unknown>} */ (steps.items);
    const items = await step(message.input, ctx);
    if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
      throw new Error('Its listing step must return a list of item ids, each a string.');
    }
    return { type: 'listed', items };
  });

/** Runs one hook and answers how it went. @param {Extract<HostMessage, { type: 'run' }>} message */
async function run({ id, hook, context }) {
  const controller = new globalThis.AbortController();
  running.set(id, controller);
  try {
    const step = (await plugin())[hook];
    if (step !== undefined) {
      if (typeof step !== 'function') throw new Error(`The plugin’s ${hook} is not a function.`);
      const call = /** @type {(ctx: unknown) => Promise<void>} */ (step);
      await call({
        ...(await contextOf(id, context, controller.signal)),
        jobs: hookJobsOf(id, hook),
      });
    }
    send({ type: 'done', id });
  } catch (error) {
    send(failure('failed', id, error));
  } finally {
    running.delete(id);
  }
}

process.on('message', (/** @type {HostMessage} */ message) => {
  if (message.type === 'start') login = message.database;
  else if (message.type === 'job_start') started(message);
  else if (message.type === 'items_added') added(message);
  else if (message.type === 'run') void inCall.run(message.id, () => run(message));
  else if (message.type === 'event') void inCall.run(message.id, () => handle(message));
  else if (message.type === 'job') void inCall.run(message.id, () => work(message));
  else if (message.type === 'list') void inCall.run(message.id, () => list(message));
  else if (message.type === 'call') void inCall.run(message.id, () => answerCall(message));
  // The time limit, or the worker shutting down.
  else running.get(message.id)?.abort();
});

// Something the plugin started outside a hook threw, or a promise of its own failed: the process
// ends, saying why on its last line, and the host starts a new one for the plugin's next work.
process.on('uncaughtException', (error) => {
  if (error instanceof Error && error.stack) process.stderr.write(`${error.stack}\n`);
  process.stderr.write(`The plugin crashed: ${reasonOf(error)}\n`);
  process.exit(1);
});

// The worker went away: nothing more will be asked or heard.
process.on('disconnect', () => {
  process.exit(0);
});
