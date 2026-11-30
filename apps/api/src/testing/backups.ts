import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { inject } from 'vitest';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { PROCESS_EXIT } from '../restoring/restart.js';
import { RestoreDoor, restartPath } from '../restoring/restore-door.js';
import { startApi } from '../start-api.js';
import { startTestDatabase } from './postgres.js';
import { RecordingLogger } from './recording-logger.js';
import { testStorageFolder } from './storage-folders.js';
import { swapProviders } from './swap-providers.js';
import { testApiEnv, testDoorSocket } from './test-api-env.js';
import { testQueuePrefix } from './valkey.js';

/** The Postgres image whose `pg_dump` the backup tests run when this computer's is older. */
const postgresImage = 'postgres:18-alpine';

/** A folder of its own for one test, inside the run's temp folder. */
const freshFolder = (name: string) => mkdtempSync(join(inject('storageFolders'), `${name}-`));

/**
 * The `PATH` the backup commands find PostgreSQL 18's `pg_dump` and `pg_restore` on: this
 * computer's own when they are 18 or newer, otherwise stand-ins that run the test Postgres image's
 * in Docker, reaching the test database on this computer's network.
 */
function pgToolsPath(): string {
  const path = process.env.PATH ?? '';
  const version = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
  const major = Number(/\(PostgreSQL\) (\d+)/.exec(version.stdout)?.[1] ?? 0);
  if (version.status === 0 && major >= 18) return path;
  const folder = freshFolder('pg-dump');
  const keep = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT'].flatMap(
    (name) => {
      const value = process.env[name];
      return value === undefined ? [] : [`export ${name}='${value}'`];
    },
  );
  for (const tool of ['pg_dump', 'pg_restore']) {
    writeFileSync(
      join(folder, tool),
      [
        '#!/bin/sh',
        ...keep,
        `exec docker run --rm -i --network host -e PGPASSWORD ${postgresImage} ${tool} "$@"`,
        '',
      ].join('\n'),
    );
    chmodSync(join(folder, tool), 0o755);
  }
  return `${folder}:${path}`;
}

/** The settings `paperstack backup` runs with against a test api, and its two folders. */
export interface BackupSetup {
  env: NodeJS.ProcessEnv;
  backupsFolder: string;
  pluginsFolder: string;
  ocrLanguagesFolder: string;
}

/**
 * The api's settings for `paperstack backup` on the database `databaseUrl` and the storage folder
 * `storageFolder`, with fresh backups, plugins and OCR languages folders, plus `more`.
 */
export function backupSetup(
  databaseUrl: string,
  storageFolder: string,
  more: NodeJS.ProcessEnv = {},
): BackupSetup {
  const backupsFolder = join(freshFolder('backups'), 'backups');
  const pluginsFolder = freshFolder('plugins');
  const ocrLanguagesFolder = freshFolder('ocr-languages');
  return {
    env: testApiEnv(databaseUrl, {
      STORAGE_LOCAL_PATH: storageFolder,
      PLUGINS_PATH: pluginsFolder,
      BACKUPS_PATH: backupsFolder,
      OCR_LANGUAGES_PATH: ocrLanguagesFolder,
      PATH: pgToolsPath(),
      ...more,
    }),
    backupsFolder,
    pluginsFolder,
    ocrLanguagesFolder,
  };
}

/** What is in the backups folder, by name, hidden files included. */
export const backupsIn = (folder: string): string[] => readdirSync(folder).sort();

/** A backup read back with the system's `tar`: its entries in order, and each file's bytes. */
export interface ReadBackup {
  /** Every entry's path, in the tar's order, as `tar -t` lists it. */
  entries: string[];
  /** The bytes of the file at `path` inside the backup's top folder. */
  bytes: (path: string) => Buffer;
  /** The text of the file at `path` inside the top folder. */
  text: (path: string) => string;
}

/** Reads the backup tar at `file` with the system's `tar`. */
export function readBackup(file: string): ReadBackup {
  const entries = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).trim().split('\n');
  const into = freshFolder('unpacked');
  execFileSync('tar', ['-xf', file, '-C', into]);
  const top = entries[0]?.replace(/\/$/, '') ?? '';
  const bytes = (path: string) => readFileSync(join(into, top, path));
  return { entries, bytes, text: (path) => bytes(path).toString('utf8') };
}

/**
 * A copy of the backup at `file`, written to `copy`: unpacked with the system's `tar`, changed by
 * `change` in its top folder, then packed again with `entries` (each a path inside the top folder,
 * in order; by default the backup's own), as a POSIX tar.
 */
export function rewrapBackup(
  file: string,
  copy: string,
  change: (top: string) => void,
  entries?: (own: string[]) => string[],
): void {
  const own = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).trim().split('\n');
  const into = freshFolder('rewrap');
  execFileSync('tar', ['-xf', file, '-C', into]);
  const top = own[0]?.replace(/\/$/, '') ?? '';
  change(join(into, top));
  const inside = own.slice(1).map((entry) => entry.slice(top.length + 1).replace(/\/$/, ''));
  const kept = entries ? entries(inside) : inside;
  execFileSync('tar', [
    '-cf',
    copy,
    '--format=posix',
    '--no-recursion',
    '-C',
    into,
    top,
    ...kept.map((entry) => `${top}/${entry}`),
  ]);
}

/** Writes the line for `entry` in checksums.sha256 of the backup in `top` again, as for its bytes. */
export function resum(top: string, entry: string): void {
  const bytes = readFileSync(join(top, entry));
  const sha = createHash('sha256').update(bytes).digest('hex');
  const sums = readFileSync(join(top, 'checksums.sha256'), 'utf8')
    .split('\n')
    .map((line) => (line.endsWith(`  ${entry}`) ? `${sha}  ${entry}` : line));
  writeFileSync(join(top, 'checksums.sha256'), sums.join('\n'));
}

/** Changes the manifest of the backup in `top` with `edit`, its checksum kept right. */
export function editManifest(top: string, edit: (manifest: Record<string, unknown>) => void): void {
  const manifest = JSON.parse(readFileSync(join(top, 'manifest.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  edit(manifest);
  writeFileSync(join(top, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  resum(top, 'manifest.json');
}

/** Makes the folder `path` (and its parents) inside `folder` and writes `text` into `file` there. */
export function putFile(folder: string, path: string, text: string | Buffer): void {
  const full = join(folder, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, text);
}

/** A fresh install, setup not done, its api running and restarted as Compose would restart it. */
export interface FreshInstall extends BackupSetup {
  databaseUrl: string;
  storageFolder: string;
  /** Where its api's queue keys live on the run's test Valkey. */
  queuePrefix: string;
  /** The address of its api now (it changes when the api restarts). */
  url: () => string;
  /** Resolves once the api, having ended itself on purpose, has started again. */
  restarted: () => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * A fresh install for `paperstack restore`: a running api on an empty database (every migration
 * run, setup not done) and a fresh storage folder, with the folders and settings of `backupSetup`
 * plus `more`. When the api ends itself on purpose, it is started again on the same settings, as
 * Compose's `restart: unless-stopped` does; `whenAskedToRestart` is called the moment a restore asks it to,
 * and `whenEnding` the moment the api ends itself, which waits for it before stopping.
 */
export async function startFreshInstall(
  more: NodeJS.ProcessEnv = {},
  {
    whenAskedToRestart,
    whenEnding,
  }: { whenAskedToRestart?: () => void; whenEnding?: () => Promise<void> } = {},
): Promise<FreshInstall> {
  /** The api's door, telling `whenAskedToRestart` when a restore asks it to restart. */
  class WatchedDoor extends RestoreDoor {
    override answers(request: IncomingMessage, response: ServerResponse): boolean {
      if (request.method === 'POST' && request.url === restartPath) whenAskedToRestart?.();
      return super.answers(request, response);
    }
  }
  const database = await startTestDatabase();
  const databaseUrl = database.getConnectionUri();
  const storageFolder = testStorageFolder();
  const queuePrefix = testQueuePrefix();
  const setup = backupSetup(databaseUrl, storageFolder, {
    LOCAL_DOOR_SOCKET: testDoorSocket(),
    ...more,
  });
  let api: INestApplication | undefined;
  let url = '';
  let restarting: Promise<void> | undefined;
  const start = async () => {
    const started = await startApi(setup.env, {
      logger: new RecordingLogger(),
      createApp: swapProviders(
        { provide: QUEUE_PREFIX, useValue: queuePrefix },
        { provide: RestoreDoor, useClass: WatchedDoor },
        {
          provide: PROCESS_EXIT,
          useValue: () => {
            restarting = (whenEnding?.() ?? Promise.resolve())
              .then(() => started.close())
              .then(start);
          },
        },
      ),
    });
    api = started;
    url = await started.getUrl();
  };
  await start();
  return {
    ...setup,
    databaseUrl,
    storageFolder,
    queuePrefix,
    url: () => url,
    restarted: async () => {
      // The api ends itself once the command has let go of the door, a moment after it returned.
      for (let waited = 0; restarting === undefined && waited < 2000; waited += 20) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await (restarting ?? Promise.reject(new Error('The api never ended itself.')));
      restarting = undefined;
    },
    stop: async () => {
      await restarting?.catch(() => undefined);
      await api?.close();
      await database.stop();
    },
  };
}
