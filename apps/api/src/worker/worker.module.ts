import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { AuditRecorder } from '../audit/recorder.js';
import { ClockModule } from '../clock/clock.js';
import { DatabaseModule } from '../database/database.module.js';
import { ErrorReportsModule } from '../error-reports/error-reports.module.js';
import { DeliveryTimings } from '../events/delivery-timings.js';
import { EventDelivery } from '../events/event-delivery.js';
import { EVENT_HANDLERS, type EventHandler } from '../events/event-handler.js';
import { SentEvents } from '../events/sent-events.js';
import { ExportBuilder } from '../exports/export-builder.js';
import { ExportSweep } from '../exports/export-sweep.js';
import { EXPORT_WORKER_REDIS_URL, ExportWorker } from '../exports/export-worker.js';
import { ExportTimings } from '../exports/export-timings.js';
import { FileTextReader } from '../file-texts/file-text-reader.js';
import { SearchTextHandler } from '../file-texts/search-text-handler.js';
import { FileTextsModule } from '../file-texts/file-texts.module.js';
import { TextReadLimits } from '../file-texts/text-read-limits.js';
import { TextCatchUp } from '../file-texts/text-catch-up.js';
import { TEXT_WORKER_OPTIONS, TextWorker } from '../file-texts/text-worker.js';
import { MetricsModule } from '../metrics/metrics.module.js';
import { PluginCatalogue } from '../plugins/plugin-catalogue.js';
import { PluginCatalogueModule } from '../plugins/plugin-catalogue.module.js';
import { pluginHandlersOf } from '../plugins/plugin-event-handler.js';
import { PluginRunning } from '../plugins/plugin-running.js';
import { PluginHost } from '../plugins/plugin-host.js';
import { PluginHostModule } from '../plugins/plugin-host.module.js';
import { SightModule } from '../sight/sight.module.js';
import { QueueBasicsModule, QueueModule } from '../queue/queue.module.js';
import { CATCH_UP_LIMIT } from '../queue/version-catch-up.js';
import type { WorkerSettings } from '../settings/settings.js';
import { StorageModule } from '../storage/storage.module.js';
import { ThumbnailCatchUp } from '../thumbnails/thumbnail-catch-up.js';
import { ThumbnailHandler } from '../thumbnails/thumbnail-handler.js';
import { ThumbnailMaker } from '../thumbnails/thumbnail-maker.js';
import { ThumbnailTimings } from '../thumbnails/thumbnail-timings.js';
import { THUMBNAIL_WORKER_OPTIONS, ThumbnailWorker } from '../thumbnails/thumbnail-worker.js';
import { ThumbnailsModule } from '../thumbnails/thumbnails.module.js';
import {
  DatabaseReplacedWatch,
  WHEN_DATABASE_REPLACED,
  whenDatabaseReplaced,
} from './database-replaced.js';
import { WorkerHealthController } from './worker-health.controller.js';

/**
 * Every handler of events PaperStack ships, listed by hand (see the ADR on handlers being listed by
 * hand). The worker adds a `plugin:<name>` handler for each plugin in the plugins folder that lists
 * events, and checks the whole list once as it starts.
 */
const handlers: readonly Type<EventHandler>[] = [SearchTextHandler, ThumbnailHandler];

/**
 * The worker's slim app (ADR 0024): the database, storage, the thumbnail processor and its
 * catch-up (which queues jobs through the same queue module as the api), the file text processor
 * and its catch-up, the export builder and the clean-up of old exports, event delivery to the handlers, the plugin host running plugins' hooks, plus
 * its own health address, its metrics (on `METRICS_PORT` when set), its error reports (when `SENTRY_DSN` is set), and the watch that ends it once a restore replaced its database. None of the
 * api's routes, sessions or email.
 */
@Module({})
export class WorkerModule {
  static register(settings: WorkerSettings): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        ClockModule,
        DatabaseModule.forRoot(settings.DATABASE_URL),
        MetricsModule.forRoot('worker', settings.metrics),
        ErrorReportsModule.forRoot('worker', settings.errorReports),
        PluginCatalogueModule.forRoot({
          mounted: settings.PLUGINS_PATH,
          builtIn: settings.BUILT_IN_PLUGINS_PATH,
        }),
        PluginHostModule.forRoot({
          redisUrl: settings.REDIS_URL,
          memoryCapMb: settings.PLUGIN_MEMORY_MB,
          jobConcurrency: settings.PLUGIN_JOB_CONCURRENCY,
          apiUrl: settings.API_INTERNAL_URL,
          databaseUrl: settings.DATABASE_URL,
          secretsKeys: settings.secretsKeys,
        }),
        QueueBasicsModule,
        QueueModule.forRoot(settings.REDIS_URL),
        StorageModule.forRoot(settings.storage),
        ThumbnailsModule,
        FileTextsModule,
        SightModule,
      ],
      controllers: [WorkerHealthController],
      providers: [
        {
          provide: THUMBNAIL_WORKER_OPTIONS,
          useValue: { redisUrl: settings.REDIS_URL, concurrency: settings.THUMBNAIL_CONCURRENCY },
        },
        ThumbnailTimings,
        ThumbnailMaker,
        ThumbnailWorker,
        { provide: CATCH_UP_LIMIT, useValue: 500 },
        ThumbnailCatchUp,
        {
          provide: TEXT_WORKER_OPTIONS,
          useValue: { redisUrl: settings.REDIS_URL, concurrency: settings.TEXT_CONCURRENCY },
        },
        TextReadLimits,
        AuditRecorder,
        FileTextReader,
        TextWorker,
        TextCatchUp,
        { provide: EXPORT_WORKER_REDIS_URL, useValue: settings.REDIS_URL },
        ExportTimings,
        ExportBuilder,
        ExportWorker,
        ExportSweep,
        ...handlers,
        {
          provide: EVENT_HANDLERS,
          useFactory: (
            catalogue: PluginCatalogue,
            host: PluginHost,
            running: PluginRunning,
            sentEvents: SentEvents,
            ...list: EventHandler[]
          ) => [...list, ...pluginHandlersOf(catalogue, host, running, sentEvents)],
          inject: [PluginCatalogue, PluginHost, PluginRunning, SentEvents, ...handlers],
        },
        DeliveryTimings,
        EventDelivery,
        { provide: WHEN_DATABASE_REPLACED, useValue: whenDatabaseReplaced },
        DatabaseReplacedWatch,
      ],
    };
  }
}
