import type { LoggerService } from '@nestjs/common';
import type { Clock } from '../clock/clock.js';
import type { DeliveryTimings } from '../events/delivery-timings.js';
import type { SentEvents } from '../events/sent-events.js';
import { PluginJobTimings } from '../plugins/plugin-job-timings.js';
import { PluginTimings } from '../plugins/plugin-timings.js';
import type { RunningWorker } from '../start-worker.js';
import { callApi, type RawAnswer } from './folder-access.js';
import type { TestPluginsFolder } from './plugins-folder.js';
import { startTestWorker } from './test-worker.js';
import { startUploadHarness } from './upload-harness.js';

/**
 * Plugin hook limits short enough for tests: a hook may take 2 seconds, then gets a fifth of a
 * second's grace; the api waits 6 seconds for the worker's answer. A plugin call may take 3
 * seconds, then gets a second's grace; the api waits 8 seconds for its answer.
 */
export function shortPluginTimings(): PluginTimings {
  const timings = new PluginTimings();
  timings.callLimitMs = 2000;
  timings.stopGraceMs = 200;
  timings.answerLimitMs = 6000;
  timings.pluginCallLimitMs = 3000;
  timings.pluginCallGraceMs = 1000;
  timings.pluginCallAnswerLimitMs = 8000;
  return timings;
}

/**
 * Plugin hook limits for tests that aren't about them: a hook or plugin call may take 15 seconds
 * (the api waits 20 for the answer), as a plugin process starting, loading and connecting to its database can take
 * longer than the short 2 seconds while every test file runs at once on a busy machine.
 */
export function roomyPluginTimings(): PluginTimings {
  const timings = shortPluginTimings();
  timings.callLimitMs = 15_000;
  timings.answerLimitMs = 20_000;
  timings.pluginCallLimitMs = 15_000;
  timings.pluginCallAnswerLimitMs = 20_000;
  return timings;
}

/**
 * Plugin job run tries and caps small enough for tests: 5 tries waiting 50 milliseconds, doubling,
 * and at most 10 items a run. An item and a listing step may take 15 seconds (long enough for an
 * item held at a gate across a restart), then get a second's grace; `changes` swaps any of these.
 */
export function shortJobTimings(changes: Partial<PluginJobTimings> = {}): PluginJobTimings {
  const timings = new PluginJobTimings();
  timings.firstRetryMs = 50;
  timings.mostItems = 10;
  timings.itemLimitMs = 15_000;
  timings.listingLimitMs = 15_000;
  timings.stopGraceMs = 1000;
  return Object.assign(timings, changes);
}

/** A test api and the real worker beside it, both reading `folder` as their plugins folder. */
export type PluginStack = Awaited<ReturnType<typeof startUploadHarness>> & {
  worker: RunningWorker;
  /**
   * Restarts PaperStack as `docker compose restart api worker` does: the worker stops, the api
   * starts again on the same database (reading the plugins folder afresh), then a new worker
   * (logging to `workerLogger`), both with `env` as settings that change for this start (say, a
   * new `SECRETS_KEY`). Answers the stack as it now runs; Ann's cookie still works.
   */
  restart(options?: {
    workerLogger?: LoggerService;
    env?: NodeJS.ProcessEnv;
  }): Promise<PluginStack>;
  /**
   * Restarts only the worker, as `docker compose restart worker` does (logging to `workerLogger`),
   * the api running on as it was. Answers the stack as it now runs.
   */
  restartWorker(options?: { workerLogger?: LoggerService }): Promise<PluginStack>;
};

/**
 * The real api (with Ann Lee, owner of Acme Docs, signed in, as `startUploadHarness`) and the
 * real worker on its database, storage and queue keys, both on the plugins folder `folder` and
 * `timings` (short ones by default). Both cap job runs, and the worker works them, with
 * `jobTimings` (short ones by default). The api logs to `apiLogger`. The worker logs to `workerLogger`, where the plugins' own
 * lines land under `plugin:<name>`, takes `workerEnv` as more settings (say, `PLUGIN_MEMORY_MB`), and
 * delivers events with `deliveryTimings` (the shipped ones by default). The api takes `apiEnv` as more
 * settings (say, the mail server's). The worker calls the api
 * (a plugin's `ctx.api`) at the api's own address. Pass `clock` for one clock the test moves, read
 * by both, and `sentEvents` for events of the test's own in place of the api's, sent by the api and
 * read by both.
 */
export async function startPluginStack(options: {
  folder: TestPluginsFolder;
  workerLogger?: LoggerService;
  apiLogger?: LoggerService;
  timings?: PluginTimings;
  jobTimings?: PluginJobTimings;
  workerEnv?: NodeJS.ProcessEnv;
  apiEnv?: NodeJS.ProcessEnv;
  deliveryTimings?: DeliveryTimings;
  clock?: Clock;
  sentEvents?: SentEvents;
}): Promise<PluginStack> {
  const pluginTimings = options.timings ?? shortPluginTimings();
  const jobTimings = options.jobTimings ?? shortJobTimings();
  const { clock } = options;
  const env = { PLUGINS_PATH: options.folder.path };
  const harness = await startUploadHarness({
    env: { ...options.apiEnv, ...env },
    pluginTimings,
    jobTimings,
    clock,
    logger: options.apiLogger,
    sentEvents: options.sentEvents,
  });
  const startWorker = (
    logger: LoggerService | undefined,
    apiUrl: string,
    restartEnv: NodeJS.ProcessEnv = {},
  ) =>
    startTestWorker({
      clock,
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      logger,
      pluginTimings,
      jobTimings,
      deliveryTimings: options.deliveryTimings,
      sentEvents: options.sentEvents,
      env: { ...env, API_INTERNAL_URL: apiUrl, ...options.workerEnv, ...restartEnv },
    });
  const stackOf = (worker: RunningWorker, running: Pick<PluginStack, 'api' | 'url'>) => {
    const stack: PluginStack = {
      ...harness,
      ...running,
      worker,
      async restart(restart = {}) {
        await worker.close();
        const api = await harness.restartApi(restart.env);
        return stackOf(await startWorker(restart.workerLogger, api.url, restart.env), api);
      },
      async restartWorker(restart = {}) {
        await worker.close();
        return stackOf(await startWorker(restart.workerLogger, running.url), running);
      },
      async stop() {
        await worker.close();
        await harness.stop();
      },
    };
    return stack;
  };
  return stackOf(await startWorker(options.workerLogger, harness.url), harness);
}

/**
 * Calls the plugin endpoint `path` of the api at `url` as `cookie`, sending `body` as JSON when
 * given, and answers its status and its body read as JSON (empty when it has none).
 */
export async function callPlugin(
  url: string,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
) {
  return jsonOf(await callApi(url, cookie, method, `/api/v1/plugins/${path}`, body));
}

/** An api answer's status and its body read as JSON (empty when it has none). */
const jsonOf = ({ status, text }: RawAnswer) => ({
  status,
  body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
});

/**
 * Runs call `call` of plugin `plugin` through the api at `url`, sending `headers` (a cookie or a
 * token) and `body` (`{ documentId?, input? }`) as JSON; answers its status and its body's text.
 */
export async function postPluginCall(
  url: string,
  headers: Record<string, string>,
  plugin: string,
  call: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const response = await fetch(`${url}/api/v1/plugin-calls/${plugin}/${call}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

/** Runs a plugin call as {@link postPluginCall} does; answers its status and its body read as JSON. */
export async function pluginCallAnswer(...args: Parameters<typeof postPluginCall>) {
  const { status, text } = await postPluginCall(...args);
  return { status, body: JSON.parse(text) as Record<string, unknown> };
}

/**
 * Calls `path` (after `/api/v1/`) of the api at `url` as plugin `plugin`'s screen does, as
 * `cookie`'s holder through that plugin (ADR 0091), sending `body` as JSON when given; answers its
 * status and its body read as JSON (empty when it has none).
 */
export async function callThroughPlugin(
  url: string,
  cookie: string,
  plugin: string,
  method: string,
  path: string,
  body?: unknown,
) {
  return jsonOf(
    await callApi(url, cookie, method, `/api/v1/${path}`, body, { 'paperstack-plugin': plugin }),
  );
}

/** Posts `body` (as JSON, when given) to the plugin endpoint `path` of the api at `url`, as `cookie`. */
export const postPlugin = (url: string, cookie: string, path: string, body?: unknown) =>
  callPlugin(url, cookie, 'POST', path, body);

/** Uninstalls plugin `name` through the api at `url`, as `cookie`, keeping or deleting its `data`. */
export const deletePlugin = (url: string, cookie: string, name: string, data?: 'keep' | 'delete') =>
  callPlugin(url, cookie, 'DELETE', data === undefined ? name : `${name}?data=${data}`);
