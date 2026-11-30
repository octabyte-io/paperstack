import { readFile } from 'node:fs/promises';
import type { LoggerService } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { Clock } from '../clock/clock.js';
import { PluginJobTimings } from '../plugins/plugin-job-timings.js';
import { PluginJobWorkers } from '../plugins/plugin-job-workers.js';
import { PluginTimings } from '../plugins/plugin-timings.js';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { DeliveryTimings } from '../events/delivery-timings.js';
import { EVENT_HANDLERS, type EventHandler } from '../events/event-handler.js';
import { SentEvents } from '../events/sent-events.js';
import { CATCH_UP_LIMIT } from '../queue/version-catch-up.js';
import { type RunningWorker, startWorker } from '../start-worker.js';
import { STORAGE } from '../storage/storage.module.js';
import { ExportWorker } from '../exports/export-worker.js';
import { ExportTimings } from '../exports/export-timings.js';
import { TextReadLimits } from '../file-texts/text-read-limits.js';
import { TextWorker } from '../file-texts/text-worker.js';
import { ThumbnailTimings } from '../thumbnails/thumbnail-timings.js';
import { ThumbnailWorker } from '../thumbnails/thumbnail-worker.js';
import { WHEN_DATABASE_REPLACED, type WhenDatabaseReplaced } from '../worker/database-replaced.js';
import { type Look, lookAt } from './pictures.js';
import { queryTestDatabase } from './postgres.js';
import { TestPluginsFolder } from './plugins-folder.js';
import { swapProviders } from './swap-providers.js';
import { filePart, type startUploadHarness } from './upload-harness.js';
import { testSecretsKey } from './test-api-env.js';
import { testRedisUrl } from './valkey.js';

/**
 * The real worker on a test api's database, storage folder and queue keys (see
 * `startUploadHarness`), its health address on any free port. Pass `storage` to swap in a fake
 * storage provider, `clock`, `timings` and `textLimits` for ones a test controls, `catchUpLimit` for a smaller
 * limit of every catch-up, `takesNoJobs` for a worker whose jobs (plugin job items too) stay in the queue (only its catch-up runs),
 * `handlers` for test-only handlers in place of the shipped list, `sentEvents` for events of the
 * test's own in place of the api's (stored events and plugins' manifests are read against them), `deliveryTimings` for shorter
 * waits and limits of event delivery, `pluginTimings` for shorter limits of plugin hooks, `jobTimings` for shorter tries and smaller caps
 * of plugin job runs, `exportTimings` for a shorter wait between an export's tries or between its clean-ups,`whenDatabaseReplaced` for a
 * quicker check of a replaced database and an end of its own, and `env` for more or other settings.
 */
export function startTestWorker(options: {
  databaseUrl: string;
  storageFolder: string;
  queuePrefix: string;
  storage?: StorageProvider;
  clock?: Clock;
  timings?: ThumbnailTimings;
  textLimits?: TextReadLimits;
  catchUpLimit?: number;
  takesNoJobs?: boolean;
  handlers?: readonly EventHandler[];
  sentEvents?: SentEvents;
  deliveryTimings?: DeliveryTimings;
  pluginTimings?: PluginTimings;
  jobTimings?: PluginJobTimings;
  exportTimings?: Partial<ExportTimings>;
  whenDatabaseReplaced?: WhenDatabaseReplaced;
  logger?: LoggerService;
  env?: NodeJS.ProcessEnv;
}): Promise<RunningWorker> {
  return startWorker(
    {
      DATABASE_URL: options.databaseUrl,
      STORAGE_LOCAL_PATH: options.storageFolder,
      REDIS_URL: testRedisUrl(),
      SECRETS_KEY: testSecretsKey,
      PLUGINS_PATH: TestPluginsFolder.make().path,
      ...options.env,
    },
    {
      healthPort: 0,
      logger: options.logger,
      createApp: swapProviders(
        { provide: QUEUE_PREFIX, useValue: options.queuePrefix },
        ...(options.storage ? [{ provide: STORAGE, useValue: options.storage }] : []),
        ...(options.clock ? [{ provide: Clock, useValue: options.clock }] : []),
        ...(options.timings ? [{ provide: ThumbnailTimings, useValue: options.timings }] : []),
        ...(options.textLimits ? [{ provide: TextReadLimits, useValue: options.textLimits }] : []),
        ...(options.handlers ? [{ provide: EVENT_HANDLERS, useValue: options.handlers }] : []),
        ...(options.sentEvents ? [{ provide: SentEvents, useValue: options.sentEvents }] : []),
        ...(options.deliveryTimings
          ? [{ provide: DeliveryTimings, useValue: options.deliveryTimings }]
          : []),
        ...(options.pluginTimings
          ? [{ provide: PluginTimings, useValue: options.pluginTimings }]
          : []),
        ...(options.jobTimings
          ? [{ provide: PluginJobTimings, useValue: options.jobTimings }]
          : []),
        ...(options.exportTimings
          ? [
              {
                provide: ExportTimings,
                useValue: Object.assign(new ExportTimings(), options.exportTimings),
              },
            ]
          : []),
        ...(options.whenDatabaseReplaced
          ? [{ provide: WHEN_DATABASE_REPLACED, useValue: options.whenDatabaseReplaced }]
          : []),
        ...(options.catchUpLimit === undefined
          ? []
          : [{ provide: CATCH_UP_LIMIT, useValue: options.catchUpLimit }]),
        ...(options.takesNoJobs
          ? [
              { provide: ThumbnailWorker, useValue: idleWorker },
              { provide: TextWorker, useValue: idleWorker },
              { provide: ExportWorker, useValue: idleWorker },
              { provide: PluginJobWorkers, useValue: idleWorker },
            ]
          : []),
      ),
    },
  );
}

/** Stands in for a job worker in a worker that takes no jobs: connected, with nothing to stop. */
const idleWorker: Pick<ThumbnailWorker, 'connected' | 'stop'> & Pick<PluginJobWorkers, 'stop'> = {
  connected: true,
  stop: () => Promise.resolve(),
};

/** A version's thumbnail columns, as the worker left them. */
interface ThumbnailColumns {
  thumbnailKey: string | null;
  thumbnailFailedAt: Date | null;
}

/** A version's thumbnail columns as they are now, or undefined when the version is gone. */
export async function readThumbnailColumns(
  databaseUrl: string,
  versionId: string,
): Promise<ThumbnailColumns | undefined> {
  const [row] = await queryTestDatabase(
    databaseUrl,
    'select thumbnail_key as "thumbnailKey", thumbnail_failed_at as "thumbnailFailedAt" from document_versions where id = $1',
    [versionId],
  );
  return row as ThumbnailColumns | undefined;
}

/**
 * Waits (up to about 15 seconds) until the worker has recorded a thumbnail or a lasting failure on
 * the version, and answers both columns.
 */
async function waitForThumbnail(databaseUrl: string, versionId: string): Promise<ThumbnailColumns> {
  for (let tries = 0; tries < 150; tries++) {
    const columns = await readThumbnailColumns(databaseUrl, versionId);
    if (columns && (columns.thumbnailKey !== null || columns.thumbnailFailedAt !== null)) {
      return columns;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The worker recorded nothing on version ${versionId} within 15 seconds.`);
}

/**
 * Uploads a file as the harness's owner, waits for the running worker to make its thumbnail, checks
 * it is stored under `<organizationId>/<documentId>/<versionId>-thumbnail`, and answers how it
 * looks.
 */
export async function uploadAndLookAtThumbnail(
  harness: Awaited<ReturnType<typeof startUploadHarness>>,
  name: string,
  file: Buffer,
  type: string,
): Promise<Look> {
  const response = await harness.upload([filePart(name, file, type)]);
  if (response.status !== 201) throw new Error(`The upload answered ${String(response.status)}.`);
  const documentId = String(response.body.id);
  const [version] = await harness.sql('select id from document_versions where document_id = $1', [
    documentId,
  ]);
  const versionId = String(version?.id);
  const { thumbnailKey } = await waitForThumbnail(harness.databaseUrl, versionId);
  const expectedKey = `${harness.owner.organizationId}/${documentId}/${versionId}-thumbnail`;
  if (thumbnailKey !== expectedKey) {
    throw new Error(`Expected the thumbnail at ${expectedKey}, not ${String(thumbnailKey)}.`);
  }
  return lookAt(await readFile(`${harness.storageFolder}/${expectedKey}`));
}
