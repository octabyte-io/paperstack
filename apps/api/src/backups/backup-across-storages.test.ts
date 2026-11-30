import { join } from 'node:path';
import { Readable } from 'node:stream';
import { realPdf } from '@paperstack/config/test-files';
import {
  createLocalStorage,
  createS3Storage,
  type S3StorageSettings,
  type StorageProvider,
} from '@paperstack/storage';
import { startTestGarage, type TestGarage } from '@paperstack/storage/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  backupSetup,
  type BackupSetup,
  backupsIn,
  putFile,
  readBackup,
  startFreshInstall,
} from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import {
  type InstallPicture,
  installPicture,
  restoredPicture,
} from '../testing/install-picture.js';
import { logoClient, solidPng } from '../testing/logos.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { s3Env } from '../testing/s3-env.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// A Backup holds every file the database names, read by key whether the install keeps its files
// on local disk or in S3, and a restore puts them back by key into the storage the restoring
// install uses now, so moving between local disk and S3 is a backup and a restore (ADR 0009).

/** Where an install keeps its files. */
type StorageKind = 'local' | 's3';

/** An install with files in it, backed up once. */
interface Source {
  harness: Awaited<ReturnType<typeof startUploadHarness>>;
  setup: BackupSetup;
  /** Its S3 bucket, when it keeps its files in S3. */
  bucket?: S3StorageSettings;
  /** Its picture just before the backup. */
  before: InstallPicture;
  /** The backup, by path. */
  backup: string;
}

describe('backup and restore across local disk and S3', () => {
  let garage: TestGarage;
  const plugins = TestPluginsFolder.make();
  const sources = {} as Record<StorageKind, Source>;

  /** The storage `bucket` names, or the local folder `folder` when there is no bucket. */
  const storageOf = (folder: string, bucket?: S3StorageSettings): StorageProvider =>
    bucket ? createS3Storage(bucket) : createLocalStorage({ root: folder });

  /**
   * A running install keeping its files in `kind` of storage, holding two documents, a thumbnail,
   * a logo, a plugin and an OCR language, and one backup of it.
   */
  async function backedUpSource(kind: StorageKind): Promise<Source> {
    const bucket = kind === 's3' ? await garage.freshBucket() : undefined;
    const storageEnv = bucket ? s3Env(bucket) : {};
    const harness = await startUploadHarness({
      env: { PLUGINS_PATH: plugins.path, ...storageEnv },
    });
    const setup = backupSetup(harness.databaseUrl, harness.storageFolder, {
      PLUGINS_PATH: plugins.path,
      ...storageEnv,
    });
    for (const [name, bytes] of [
      ['Lease.pdf', 2000],
      ['Invoice.pdf', 1000],
    ] as const) {
      expect(
        (await harness.upload([filePart(name, realPdf(bytes), 'application/pdf')])).status,
      ).toBe(201);
    }
    const [row] = await harness.sql('select storage_key from document_versions limit 1');
    const key = String(row?.storage_key);
    await storageOf(harness.storageFolder, bucket).upload(
      `${key}-thumbnail`,
      Readable.from([Buffer.alloc(300, 7)]),
    );
    await harness.sql(
      `update document_versions set thumbnail_key = storage_key || '-thumbnail' where storage_key = $1`,
      [key],
    );
    expect((await logoClient(harness).upload(await solidPng(10, 10))).status).toBe(200);
    putFile(setup.ocrLanguagesFolder, 'fin.traineddata', 'Finnish');
    const before = await installPicture({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      ...(bucket ? { bucket: { garage, settings: bucket } } : {}),
      pluginsFolder: plugins.path,
      ocrLanguagesFolder: setup.ocrLanguagesFolder,
    });
    expect((await paperstack(['backup'], setup.env)).code).toBe(0);
    const [file = ''] = backupsIn(setup.backupsFolder);
    return { harness, setup, bucket, before, backup: join(setup.backupsFolder, file) };
  }

  beforeAll(async () => {
    garage = await startTestGarage();
    await plugins.addHello();
    sources.local = await backedUpSource('local');
    sources.s3 = await backedUpSource('s3');
  }, 180_000);

  afterAll(async () => {
    for (const source of Object.values(sources)) await source.harness.stop();
    await garage.stop();
  });

  it('names the storage kind in the manifest and holds no storage keys', () => {
    for (const kind of ['local', 's3'] as const) {
      const backup = readBackup(sources[kind].backup);
      const manifest = JSON.parse(backup.text('manifest.json')) as Record<string, unknown>;
      expect(manifest.storage).toBe(kind);
      expect(Object.keys(manifest)).toEqual([
        'format',
        'version',
        'madeAt',
        'newestCoreMigrationAt',
        'storage',
        'files',
        'counts',
        'secretsKeyFingerprint',
      ]);
    }
    const s3Manifest = readBackup(sources.s3.backup).text('manifest.json');
    for (const told of Object.values(sources.s3.bucket ?? {})) {
      if (typeof told === 'string') expect(s3Manifest).not.toContain(told);
    }
    const all = readBackup(sources.s3.backup);
    const everything = Buffer.concat(
      all.entries
        .filter((entry) => !entry.endsWith('/'))
        .map((entry) => all.bytes(entry.slice(all.entries[0]?.length ?? 0))),
    );
    const { accessKeyId, secretAccessKey } = garage.settings;
    expect(everything.includes(accessKeyId)).toBe(false);
    expect(everything.includes(secretAccessKey)).toBe(false);
    expect(all.text('settings.env')).toContain('# STORAGE_S3_SECRET_ACCESS_KEY=\n');
  });

  it.each([
    ['local', 'local'],
    ['s3', 's3'],
    ['local', 's3'],
    ['s3', 'local'],
  ] as const)(
    'brings the whole install back from %s onto %s, every file by key',
    async (from, onto) => {
      const source = sources[from];
      const bucket = onto === 's3' ? await garage.freshBucket() : undefined;
      const install = await startFreshInstall(bucket ? s3Env(bucket) : {});
      try {
        const ran = await paperstack(['restore', source.backup], install.env, {
          queuePrefix: install.queuePrefix,
        });
        await install.restarted();

        expect(ran.err).toEqual([]);
        expect(ran.code).toBe(0);
        // The files are in the storage it uses now, so no storage setting is to be copied back.
        expect(ran.out).toEqual([
          expect.stringMatching(
            /^Restored .*: 1 organization, 1 user, 2 documents, 2 versions \(2\.9 KB\), 1 thumbnail, 1 logo, 0 plugins, 1 OCR language file\.$/,
          ),
        ]);
        const after = await installPicture({
          databaseUrl: install.databaseUrl,
          storageFolder: install.storageFolder,
          ...(bucket ? { bucket: { garage, settings: bucket } } : {}),
          pluginsFolder: install.pluginsFolder,
          ocrLanguagesFolder: install.ocrLanguagesFolder,
        });
        const { expected, added } = restoredPicture(source.before, after);
        expect(added).toEqual([expect.stringContaining('"organization.restored_from_backup"')]);
        expect(Object.keys(after.files)).toHaveLength(4);
        expect(after).toEqual(expected);
      } finally {
        await install.stop();
      }
    },
    180_000,
  );

  it('stops with storage_unreachable when S3 stops answering mid-backup, leaving no .partial', async () => {
    const { setup, bucket } = sources.s3;
    const real = createS3Storage(bucket as S3StorageSettings);
    let reads = 0;
    let whileStopping: string[] = [];
    // Garage stops just before the backup reads its second file.
    const storage: StorageProvider = {
      ...real,
      download: async (key) => {
        reads += 1;
        if (reads === 2) {
          whileStopping = backupsIn(setup.backupsFolder);
          await garage.stop();
        }
        return real.download(key);
      },
    };

    const ran = await paperstack(['backup'], setup.env, { storage });

    expect(whileStopping).toEqual(
      expect.arrayContaining([expect.stringMatching(/\.tar\.partial$/)]),
    );
    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        expect.stringMatching(
          /^error: the storage couldn't be reached while its files were copied \(.*ECONNREFUSED.*\); no backup written$/,
        ),
        'hint: check that the storage is up and the api reaches it, then run the backup again.',
      ],
    });
    expect(backupsIn(setup.backupsFolder)).toEqual([sources.s3.backup.split('/').at(-1)]);
  }, 120_000);
});
