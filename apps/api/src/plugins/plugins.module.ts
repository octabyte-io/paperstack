import { type DynamicModule, Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { EndedPluginTokenSweep } from './ended-plugin-token-sweep.js';
import { HeldOffPluginTokens } from './held-off-plugin-tokens.js';
import { PluginCatalogue, type PluginPlaces } from './plugin-catalogue.js';
import { PluginCatalogueModule } from './plugin-catalogue.module.js';
import { PluginCodeProblems } from './plugin-code-problems.js';
import { PluginCalls } from './plugin-calls.js';
import { PluginCallsController } from './plugin-calls.controller.js';
import { PluginListActions } from './plugin-list-actions.js';
import { PluginListActionsController } from './plugin-list-actions.controller.js';
import { PluginCommands } from './plugin-commands.js';
import { INSTALL_KIND, type InstallKind, PLUGIN_DATA_SETTINGS, PluginData } from './plugin-data.js';
import { PluginDataHolds } from './plugin-data-upgrades.js';
import { PluginDataController } from './plugin-data.controller.js';
import { PluginDataSizes } from './plugin-data-size.js';
import { PLUGIN_HOOKS_REDIS_URL } from './plugin-hook-channel.js';
import { PluginHookRequests } from './plugin-hook-requests.js';
import { PluginJobCounts } from './plugin-job-counts.js';
import { PluginStandings } from './plugin-standings.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { PluginKeptData } from './plugin-kept-data.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import { PluginJobRunSweep } from './plugin-job-run-sweep.js';
import { PluginJobsController } from './plugin-jobs.controller.js';
import { PluginLifecycle } from './plugin-lifecycle.js';
import { PluginNewVersions } from './plugin-new-versions.js';
import { PluginRunDetails } from './plugin-run-details.js';
import { PluginRunDetailsController } from './plugin-run-details.controller.js';
import { PluginSettingsController } from './plugin-settings.controller.js';
import { PluginSettingsService } from './plugin-settings.service.js';
import { PluginTimings } from './plugin-timings.js';
import { builtPluginFrames, PluginFrames } from './plugin-frames.js';
import { PluginUIService } from './plugin-ui.js';
import { PluginUIController } from './plugin-ui.controller.js';
import { PluginUIFilesController } from './plugin-ui-files.controller.js';
import { builtOfficialPlugins, OfficialPlugins } from './official-plugins.js';
import { PluginTokensModule } from './plugin-tokens.module.js';
import { PluginsController } from './plugins.controller.js';
import { PluginsService } from './plugins.service.js';
import { Secrets, type SecretsKeys } from '../secrets/secrets.js';
import { SightModule } from '../sight/sight.module.js';
import { UnknownSecretsKeyWarning } from './unknown-secrets-key-warning.js';

/** What the api read and did with the plugins as it started, before its modules were made. */
export interface PluginStartUp {
  /** The plugins folder as read at start-up; read afresh when left out. */
  catalogue?: PluginCatalogue;
  /** The plugins held off by their data; none when left out. */
  dataHolds?: PluginDataHolds;
}

/**
 * The plugins in the plugins folder (ADR 0064), read at start-up, for the Owner and Admins, and
 * their lifecycle (ADR 0077), whose hooks the api asks the worker to run through Valkey at
 * `redisUrl` (ADR 0070), and their own data in core's database at `databaseUrl`, whose logins'
 * passwords come from the current one of `secretsKeys` (ADR 0083), which also lock and unlock
 * their secrets (ADR 0060).
 */
@Module({})
export class PluginsModule {
  static forRoot(
    settings: {
      pluginPlaces: PluginPlaces;
      redisUrl: string;
      databaseUrl: string;
      secretsKeys: SecretsKeys;
    } & PluginStartUp,
  ): DynamicModule {
    return {
      module: PluginsModule,
      imports: [
        PluginCatalogueModule.forRoot(settings.catalogue ?? settings.pluginPlaces),
        QueueBasicsModule,
        PluginTokensModule,
        SightModule,
      ],
      controllers: [
        PluginsController,
        PluginSettingsController,
        PluginDataController,
        PluginJobsController,
        PluginRunDetailsController,
        PluginCallsController,
        PluginListActionsController,
        PluginUIController,
        PluginUIFilesController,
      ],
      providers: [
        { provide: PLUGIN_HOOKS_REDIS_URL, useValue: settings.redisUrl },
        {
          provide: PLUGIN_DATA_SETTINGS,
          useValue: {
            databaseUrl: settings.databaseUrl,
            secretsKey: settings.secretsKeys.current,
          },
        },
        { provide: Secrets, useValue: new Secrets(settings.secretsKeys) },
        UnknownSecretsKeyWarning,
        PluginData,
        { provide: PluginDataHolds, useValue: settings.dataHolds ?? new PluginDataHolds() },
        { provide: INSTALL_KIND, useValue: 'self_hosted' satisfies InstallKind },
        PluginDataSizes,
        PluginKeptData,
        PluginTimings,
        PluginHookRequests,
        PluginCodeProblems,
        PluginsService,
        PluginLifecycle,
        PluginJobQueues,
        PluginJobTimings,
        PluginCommands,
        PluginCalls,
        PluginListActions,
        PluginUIService,
        { provide: OfficialPlugins, useFactory: builtOfficialPlugins },
        {
          provide: PluginFrames,
          useFactory: builtPluginFrames,
          inject: [PluginCatalogue, OfficialPlugins],
        },
        PluginRunDetails,
        PluginNewVersions,
        PluginSettingsService,
        HeldOffPluginTokens,
        EndedPluginTokenSweep,
        PluginJobRunSweep,
        PluginJobCounts,
        PluginStandings,
      ],
      // Settings → System counts each plugin's job runs beside PaperStack's own background work,
      // and retries a failed event delivery only for a plugin that is on.
      exports: [PluginJobCounts, PluginStandings],
      global: true,
    };
  }
}
