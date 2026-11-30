import { readdir, rm } from 'node:fs/promises';
import type { INestApplication, LoggerService } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { AuditRecorder } from '../audit/recorder.js';
import type { SentEvents } from '../events/sent-events.js';
import { emptyAuditLog, recorderSending } from './audit.js';
import { Clock } from '../clock/clock.js';
import { PluginJobTimings } from '../plugins/plugin-job-timings.js';
import { FILE_DELETES_EVERY } from '../file-deletes/files-to-delete.js';
import { OfficialPlugins, officialPluginsOf } from '../plugins/official-plugins.js';
import { PluginTimings } from '../plugins/plugin-timings.js';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { SightService } from '../sight/sight.service.js';
import { startApi } from '../start-api.js';
import { STORAGE } from '../storage/storage.module.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from './postgres.js';
import { testStorageFolder } from './storage-folders.js';
import { swapProviders } from './swap-providers.js';
import { testApiEnv, testDoorSocket } from './test-api-env.js';
import { addOwner, signInAs } from './users.js';
import { testQueuePrefix } from './valkey.js';

/** One part of a hand-built `multipart/form-data` body, so tests control every header byte. */
export interface Part {
  name: string;
  /** Written as-is into `filename="..."` (UTF-8); leave out for a plain field. */
  filename?: string;
  /** The part's `Content-Type`; leave out to send none. */
  contentType?: string;
  body: Buffer | string;
}

const boundary = 'paperstack-test-boundary';

/** A `multipart/form-data` body and its request content type. */
export function multipart(parts: Part[]): { body: Buffer; contentType: string } {
  const chunks = parts.flatMap((part) => {
    const disposition = `form-data; name="${part.name}"${
      part.filename === undefined ? '' : `; filename="${part.filename}"`
    }`;
    const headers = [
      `--${boundary}`,
      `Content-Disposition: ${disposition}`,
      ...(part.contentType === undefined ? [] : [`Content-Type: ${part.contentType}`]),
    ];
    return [
      Buffer.from(`${headers.join('\r\n')}\r\n\r\n`),
      Buffer.from(part.body),
      Buffer.from('\r\n'),
    ];
  });
  return {
    body: Buffer.concat([...chunks, Buffer.from(`--${boundary}--\r\n`)]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/** One file part named `file`, as a browser sends it. */
export const filePart = (
  filename: string,
  body: Buffer | string,
  contentType = 'application/pdf',
) => ({
  name: 'file',
  filename,
  contentType,
  body,
});

export interface UploadAnswer {
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
}

/**
 * The real api on a fresh database and a fresh storage folder, with Ann Lee (owner of Acme Docs)
 * signed in, for testing uploads over HTTP. Pass `makeStorage` to swap in a fake storage provider
 * (given the storage folder the api would use), `clock` for one the test moves, and `env` for more
 * settings.
 */
export async function startUploadHarness(
  options: {
    makeStorage?: (folder: string) => StorageProvider;
    logger?: LoggerService;
    clock?: Clock;
    /** In place of the api's own audit recorder: say, one that always fails. */
    recorder?: AuditRecorder;
    /** In place of the api's own Sight (given the database's url): say, `AdminsAsMembers`. */
    makeSight?: (databaseUrl: string) => SightService;
    /** More settings for the api, such as `UPLOAD_MAX_SIZE_MB`. */
    env?: NodeJS.ProcessEnv;
    /** Shorter time limits of plugin hooks, such as `shortPluginTimings()`. */
    pluginTimings?: PluginTimings;
    /** How often the clean-up tries the files waiting to be deleted, shorter than the api's own. */
    fileDeletesEveryMs?: number;
    /** Smaller caps of plugin job runs, such as `shortJobTimings()`. */
    jobTimings?: PluginJobTimings;
    /**
     * A plugins folder standing in for the repo's own one as PaperStack was built (ADR 0090): its
     * official plugins' UI files are the official copies, read again at each start.
     */
    builtPlugins?: string;
    /**
     * Events of the test's own in place of the api's (say, one name with two versions sent): its
     * recorder sends them, and plugins' manifests are read against them.
     */
    sentEvents?: SentEvents;
    /** The version plugins are fitted to in place of the running one (say, `1.0.0`). */
    paperstackVersion?: string;
  } = {},
) {
  const recorder = options.recorder ?? (options.sentEvents && recorderSending(options.sentEvents));
  const database: TestDatabase = await startTestDatabase();
  const databaseUrl = database.getConnectionUri();
  const storageFolder = testStorageFolder();
  const queuePrefix = testQueuePrefix();
  const doorSocket = testDoorSocket();
  /** Starts the api on this harness's database, storage folder and queue keys, with `env` on top. */
  const startHarnessApi = async (env: NodeJS.ProcessEnv = {}) => {
    const official = options.builtPlugins && (await officialPluginsOf(options.builtPlugins));
    return startApi(
      testApiEnv(databaseUrl, {
        STORAGE_LOCAL_PATH: storageFolder,
        LOCAL_DOOR_SOCKET: doorSocket,
        ...options.env,
        ...env,
      }),
      {
        logger: options.logger,
        sentEvents: options.sentEvents,
        paperstackVersion: options.paperstackVersion,
        createApp: swapProviders(
          { provide: QUEUE_PREFIX, useValue: queuePrefix },
          ...(options.makeStorage
            ? [{ provide: STORAGE, useValue: options.makeStorage(storageFolder) }]
            : []),
          ...(options.clock ? [{ provide: Clock, useValue: options.clock }] : []),
          ...(recorder ? [{ provide: AuditRecorder, useValue: recorder }] : []),
          ...(options.makeSight
            ? [{ provide: SightService, useValue: options.makeSight(databaseUrl) }]
            : []),
          ...(options.pluginTimings
            ? [{ provide: PluginTimings, useValue: options.pluginTimings }]
            : []),
          ...(options.jobTimings
            ? [{ provide: PluginJobTimings, useValue: options.jobTimings }]
            : []),
          ...(options.fileDeletesEveryMs
            ? [{ provide: FILE_DELETES_EVERY, useValue: options.fileDeletesEveryMs }]
            : []),
          ...(official ? [{ provide: OfficialPlugins, useValue: official }] : []),
        ),
      },
    );
  };
  let api: INestApplication = await startHarnessApi();
  let url = await api.getUrl();
  const owner = await addOwner(databaseUrl);
  const cookie = await signInAs(url, owner.email, owner.password);

  /** Posts `body` to `path` as the signed-in owner (or as given in `headers`). */
  async function send(
    path: string,
    body: Buffer | string,
    headers: Record<string, string>,
  ): Promise<UploadAnswer> {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { cookie, ...headers },
      body,
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
    };
  }

  return {
    api,
    url,
    databaseUrl,
    owner,
    cookie,
    storageFolder,
    /** The settings `paperstack` needs to reach this api through its local-only door, restarts included. */
    commandEnv: { LOCAL_DOOR_SOCKET: doorSocket } satisfies NodeJS.ProcessEnv,
    /** Where this api's queue keys live on the run's test Valkey. */
    queuePrefix,
    sql: (statement: string, values?: unknown[]) =>
      queryTestDatabase(databaseUrl, statement, values),

    /**
     * Posts a body to `POST /api/v1/documents` (plus `query`, such as `?folder=<id>`) as the
     * signed-in owner (or as given in `headers`).
     */
    post(
      body: Buffer | string,
      headers: Record<string, string>,
      query = '',
    ): Promise<UploadAnswer> {
      return send(`/api/v1/documents${query}`, body, headers);
    },

    /** Uploads a hand-built multipart form as the signed-in owner, to the address `query` adds. */
    upload(parts: Part[], query = ''): Promise<UploadAnswer> {
      const { body, contentType } = multipart(parts);
      return this.post(body, { 'content-type': contentType }, query);
    },

    /**
     * Adds a version to document `documentId` with a hand-built multipart form, as the signed-in
     * owner (or as given in `headers`).
     */
    addVersion(
      documentId: string,
      parts: Part[],
      headers: Record<string, string> = {},
    ): Promise<UploadAnswer> {
      const { body, contentType } = multipart(parts);
      return send(`/api/v1/documents/${documentId}/versions`, body, {
        'content-type': contentType,
        ...headers,
      });
    },

    /**
     * Restores version `number` (as the address writes it) of document `documentId`, as the
     * signed-in owner (or as given in `headers`).
     */
    restoreVersion(
      documentId: string,
      number: number | string,
      headers: Record<string, string> = {},
    ): Promise<UploadAnswer> {
      return send(
        `/api/v1/documents/${documentId}/versions/${String(number)}/restore`,
        '',
        headers,
      );
    },

    /** Every stored file, as its key, leaving out the temp folder. */
    async storedKeys(): Promise<string[]> {
      const entries = await readdir(storageFolder, { recursive: true, withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`.slice(storageFolder.length + 1))
        .filter((key) => !key.startsWith('.tmp/'))
        .sort();
    },

    /**
     * Removes every document, folder, tag, field, audit entry and stored file, for a fresh start
     * between tests.
     */
    async reset(): Promise<void> {
      await emptyAuditLog(databaseUrl);
      await queryTestDatabase(
        databaseUrl,
        'truncate exports, document_text_values, document_number_values, document_user_values, document_select_values, document_date_values, document_date_time_values, document_link_values, document_yes_no_values, field_options, fields, document_tags, tags, document_version_texts, document_versions, document_people, documents, folder_people, folders, plugin_job_items, plugin_job_runs, plugin_tokens, plugin_secrets, plugin_settings, installed_plugins, files_to_delete',
      );
      await rm(`${storageFolder}/${owner.organizationId}`, { recursive: true, force: true });
      await rm(`${storageFolder}/exports`, { recursive: true, force: true });
    },

    /** What is in the temp folder (files of uploads in flight). */
    tempFiles: () => readdir(`${storageFolder}/.tmp`),

    /**
     * Stops the api and starts it again on the same database, storage and queue keys, as a
     * restart does: whatever it reads at start-up is read again. Sessions are kept, so `cookie`
     * stays signed in. `env` holds settings that change for this start (say, a new
     * `SECRETS_KEY`). Answers the new api and its url (`api` and `url` above stay the first
     * ones; the harness's own calls go to the new one).
     */
    async restartApi(env?: NodeJS.ProcessEnv): Promise<{ api: INestApplication; url: string }> {
      await api.close();
      api = await startHarnessApi(env);
      url = await api.getUrl();
      return { api, url };
    },

    async stop(): Promise<void> {
      await api.close();
      await database.stop();
    },
  };
}
