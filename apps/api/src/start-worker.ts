import 'reflect-metadata';
import type { LoggerService } from '@nestjs/common';
import { refuseWithoutUpgrading } from './database/database-check.js';
import { ErrorReporter } from './error-reports/error-reporter.js';
import { EventDelivery } from './events/event-delivery.js';
import { ExportWorker } from './exports/export-worker.js';
import { appLogger } from './logging/app-logger.js';
import { MetricsListener } from './metrics/metrics-listener.js';
import { PluginHookListener } from './plugins/plugin-hook-listener.js';
import { PluginJobWorkers } from './plugins/plugin-job-workers.js';
import { loadWorkerSettings } from './settings/settings.js';
import { TextWorker } from './file-texts/text-worker.js';
import { type CreateApp, createApp } from './start-api.js';
import { ThumbnailWorker } from './thumbnails/thumbnail-worker.js';
import { paperstackVersion } from './version.js';
import { WorkerModule } from './worker/worker.module.js';

/** The port of the worker's health address, reachable only from inside its container. */
const workerHealthPort = 3002;

/** A started worker. */
export interface RunningWorker {
  /** The worker's health address, answering "ok" while it is connected to the queue server. */
  healthUrl: string;
  /** Its error reporter, which hears the crashes nobody caught in the container (`reportCrashes`). */
  errorReporter: ErrorReporter;
  /**
   * Lets running jobs, the event tries and plugin hooks in flight finish (a hook within its
   * grace), then shuts the worker down.
   */
  close(): Promise<void>;
}

/**
 * The worker (ADR 0024): validates its settings, then takes jobs off the queue and answers on its
 * health address at `127.0.0.1:3002` (tests pass `healthPort: 0` for any free port), and on its
 * metrics port when `METRICS_PORT` is set, saying whether it sends error reports and where. It never
 * migrates the database; the api does that before the worker starts. First, changing nothing, it
 * refuses a database a newer PaperStack changed or one not yet upgraded to its own version
 * (`DatabaseRefusedError`, the same check as the api's).
 */
export async function startWorker(
  env: NodeJS.ProcessEnv,
  options: { logger?: LoggerService; createApp?: CreateApp; healthPort?: number } = {},
): Promise<RunningWorker> {
  const settings = loadWorkerSettings(env);
  await refuseWithoutUpgrading(settings.DATABASE_URL, paperstackVersion, 'worker');
  const create = options.createApp ?? createApp;
  const app = await create(WorkerModule.register(settings), {
    logger: options.logger ?? appLogger('worker', settings.LOG_LEVEL, env),
  });
  try {
    await app.listen(options.healthPort ?? workerHealthPort, '127.0.0.1');
    await app.get(MetricsListener).open();
    app.get(ErrorReporter).sayWhereReportsGo();
  } catch (error) {
    await app.close();
    throw error;
  }
  return {
    healthUrl: `${await app.getUrl()}/health`,
    errorReporter: app.get(ErrorReporter),
    async close() {
      // The jobs stop first, while the database and storage they use are still open.
      await Promise.all([
        app.get(ThumbnailWorker).stop(),
        app.get(TextWorker).stop(),
        app.get(ExportWorker).stop(),
        app.get(EventDelivery).stop(),
        app.get(PluginHookListener).stop(),
        app.get(PluginJobWorkers).stop(),
      ]);
      await app.close();
    },
  };
}
