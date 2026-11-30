import { type DynamicModule, Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { Secrets, type SecretsKeys } from '../secrets/secrets.js';
import { PLUGIN_HOOKS_REDIS_URL } from './plugin-hook-channel.js';
import { PluginCodeProblems } from './plugin-code-problems.js';
import { PLUGIN_DATA_SETTINGS } from './plugin-data.js';
import { PluginHookListener } from './plugin-hook-listener.js';
import { PLUGIN_API_URL, PLUGIN_MEMORY_CAP_MB, PluginHost } from './plugin-host.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { PluginJobStarts } from './plugin-job-starts.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import { PLUGIN_JOB_CONCURRENCY, PluginJobWorkers } from './plugin-job-workers.js';
import { PluginRunSettings } from './plugin-run-settings.js';
import { PluginRunning } from './plugin-running.js';
import { PluginTimings } from './plugin-timings.js';
import { PluginTokenKeeper } from './plugin-token-keeper.js';
import { PluginTokensModule } from './plugin-tokens.module.js';

/**
 * The worker's plugin host (ADR 0070), the hook requests it answers for the api and the plugins'
 * own job queues (ADR 0080), through Valkey
 * at `redisUrl`, each plugin's process within `memoryCapMb` (the `PLUGIN_MEMORY_MB` setting), its
 * event handlers' `ctx.api` calling the api at `apiUrl` (the `API_INTERNAL_URL` setting) with the
 * plugin tokens it keeps, `ctx.db` signing in to the worker's database at `databaseUrl` with
 * logins worked out from the current one of `secretsKeys` (ADR 0083), each run's `ctx.settings`
 * with its secrets unlocked under `secretsKeys` (ADR 0060), and at most `jobConcurrency` job items
 * of one plugin at once (the `PLUGIN_JOB_CONCURRENCY` setting); its `PluginRunning` tells event
 * delivery and job runs whether a plugin runs in an organization. Needs the plugin catalogue, which the
 * worker reads at start-up.
 */
@Module({})
export class PluginHostModule {
  static forRoot({
    redisUrl,
    memoryCapMb,
    jobConcurrency,
    apiUrl,
    databaseUrl,
    secretsKeys,
  }: {
    redisUrl: string;
    memoryCapMb: number;
    jobConcurrency: number;
    apiUrl: string;
    databaseUrl: string;
    secretsKeys: SecretsKeys;
  }): DynamicModule {
    return {
      module: PluginHostModule,
      imports: [QueueBasicsModule, PluginTokensModule],
      providers: [
        { provide: PLUGIN_HOOKS_REDIS_URL, useValue: redisUrl },
        { provide: PLUGIN_MEMORY_CAP_MB, useValue: memoryCapMb },
        { provide: PLUGIN_API_URL, useValue: apiUrl },
        { provide: PLUGIN_JOB_CONCURRENCY, useValue: jobConcurrency },
        {
          provide: PLUGIN_DATA_SETTINGS,
          useValue: { databaseUrl, secretsKey: secretsKeys.current },
        },
        { provide: Secrets, useValue: new Secrets(secretsKeys) },
        PluginRunSettings,
        PluginTokenKeeper,
        PluginTimings,
        PluginCodeProblems,
        PluginHost,
        {
          provide: PluginRunning,
          useFactory: (host: PluginHost, secrets: Secrets) =>
            new PluginRunning(() => Promise.resolve(host.folderReading), secrets),
          inject: [PluginHost, Secrets],
        },
        PluginHookListener,
        PluginJobTimings,
        PluginJobQueues,
        PluginJobStarts,
        PluginJobWorkers,
      ],
      exports: [PluginHookListener, PluginHost, PluginJobWorkers, PluginRunning, Secrets],
    };
  }
}
