import 'reflect-metadata';
import {
  type DynamicModule,
  type INestApplication,
  Logger,
  type LoggerService,
  type NestApplicationOptions,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { StorageProvider } from '@paperstack/storage';
import { AppModule } from './app.module.js';
import type { Clock } from './clock/clock.js';
import { finishRestore } from './backups/restore-note.js';
import { migrateDatabase } from './database/migrate.js';
import { pluginTextBody, pluginTextPath } from './documents/plugin-text-body.js';
import { LocalDoor } from './local-door/local-door.js';
import { appLogger } from './logging/app-logger.js';
import { requestIdMiddleware } from './logging/request-id.js';
import { ErrorReporter } from './error-reports/error-reporter.js';
import { HttpMetrics } from './metrics/http-metrics.js';
import { MetricsListener } from './metrics/metrics-listener.js';
import type { SentEvents } from './events/sent-events.js';
import { readPluginCatalogue } from './plugins/plugin-catalogue.js';
import { type PluginDataHolds, upgradePluginData } from './plugins/plugin-data-upgrades.js';
import { repairPluginLogins } from './plugins/plugin-login-repair.js';
import { loadSettings } from './settings/settings.js';
import { prepareStorage, STORAGE } from './storage/storage.module.js';
import { paperstackVersion } from './version.js';

/** Builds the Nest app from the root module. Tests pass their own to swap providers. */
export type CreateApp = (
  module: DynamicModule,
  options: NestApplicationOptions,
) => Promise<NestExpressApplication>;

export const createApp: CreateApp = (module, options) =>
  NestFactory.create<NestExpressApplication>(module, options);

/**
 * App-wide settings Nest takes on the app object rather than through modules; `httpMetrics` (not
 * given when only describing the api) counts each request.
 */
export function configureApi(app: NestExpressApplication, httpMetrics?: HttpMetrics): void {
  app.setGlobalPrefix('api');
  // First, so every line a request logs carries its id, and it ends with one line of its own.
  app.use(requestIdMiddleware);
  if (httpMetrics) app.use(httpMetrics.middleware);
  // Web is the only thing that reaches the api, and it alone decides who the visitor is: it hands
  // over one clean `X-Forwarded-For`, `-Proto` and `-Host` (ADR 0037). Trusting exactly that one
  // hop makes `request.ip`, `request.protocol` and the host web's values, never anything listed
  // before them.
  app.set('trust proxy', 1);
  // Plugin text alone may send a larger JSON body (ADR 0116): read before Nest's own reader is
  // added (at start), which then leaves that body be.
  app.use(pluginTextPath, pluginTextBody);
}

/**
 * Validates the settings, reads the plugins folder, checks the database (refusing one a newer
 * PaperStack changed), migrates it, repairs the plugins' database logins and upgrades their data
 * (holding off any plugin whose data can't be), finishes a restore that left its note in the
 * database (sign-ins removed, "restored from backup"), records that this PaperStack version
 * started, then boots the api, prepares its storage and starts listening, on its port, its
 * local-only door and, when `METRICS_PORT` is set, its metrics port, and says where error reports
 * go. A test passes `sentEvents`
 * to read the plugins' manifests against events of its own, and `oldestUpgradedFrom` in place of
 * the release's oldest version it upgrades from, `paperstackVersion` in place of the running
 * version plugins are fitted to, and `clock` to time the upgrade's progress lines.
 * When a plugin is held off by its data, one log line names each.
 */
export async function startApi(
  env: NodeJS.ProcessEnv,
  options: {
    logger?: LoggerService;
    createApp?: CreateApp;
    sentEvents?: SentEvents;
    oldestUpgradedFrom?: string;
    paperstackVersion?: string;
    clock?: Clock;
  } = {},
): Promise<INestApplication> {
  const settings = loadSettings(env);
  const logger = options.logger ?? appLogger('api', settings.LOG_LEVEL, env);
  // The start's own lines (the upgrade's, the plugins' data), before the app exists, go to the same log as the app's.
  Logger.overrideLogger(logger);
  const catalogue = await readPluginCatalogue(
    settings.PLUGINS_PATH,
    options.paperstackVersion ?? paperstackVersion,
    settings.BUILT_IN_PLUGINS_PATH,
    options.sentEvents,
  );
  const key = settings.secretsKeys.current;
  let dataHolds: PluginDataHolds | undefined;
  const { upgraded } = await migrateDatabase(settings.DATABASE_URL, {
    afterCore: async (client) => {
      await repairPluginLogins(client, settings.DATABASE_URL, key);
      dataHolds = await upgradePluginData(client, {
        databaseUrl: settings.DATABASE_URL,
        key,
        catalogue,
      });
      await finishRestore(client);
    },
    oldestUpgradedFrom: options.oldestUpgradedFrom,
    clock: options.clock,
  });
  // At the end of a real upgrade, one line names the plugins it held off.
  if (upgraded) dataHolds?.tell();
  const create = options.createApp ?? createApp;
  const app = await create(AppModule.register(settings, { catalogue, dataHolds }), {
    logger,
  });
  try {
    await prepareStorage(app.get<StorageProvider>(STORAGE));
    configureApi(app, app.get(HttpMetrics));
    await app.listen(settings.PORT);
    await app.get(LocalDoor).open();
    await app.get(MetricsListener).open();
    app.get(ErrorReporter).sayWhereReportsGo();
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
