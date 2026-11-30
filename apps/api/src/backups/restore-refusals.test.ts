import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { realPdf } from '@paperstack/config/test-files';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { takeBackupLock } from '../database/backup-lock.js';
import { Secrets, SecretsKey } from '../secrets/secrets.js';
import {
  backupSetup,
  type BackupSetup,
  backupsIn,
  editManifest,
  type FreshInstall,
  putFile,
  rewrapBackup,
  startFreshInstall,
} from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { type InstallPicture, installPicture } from '../testing/install-picture.js';
import { FaultyStorage } from '../testing/faulty-storage.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { paperstackVersion } from '../version.js';
import { makeSideDatabase } from './side-database.js';

// `paperstack restore` refusing a bad backup and stopping safely (ADRs 0147, 0151): each refusal
// comes before anything changes, and a restore stopped or killed before the swap leaves the
// install as it was and the api back to normal.

/** A secrets key the install doesn't have, which one backup is made under. */
const otherKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

/** The picture of `install` now. */
const pictureOf = (install: FreshInstall) =>
  installPicture({
    databaseUrl: install.databaseUrl,
    storageFolder: install.storageFolder,
    pluginsFolder: install.pluginsFolder,
    ocrLanguagesFolder: install.ocrLanguagesFolder,
  });

/** The hidden working folders of a restore in `backupsFolder`. */
const workingFolders = (backupsFolder: string) =>
  existsSync(backupsFolder)
    ? backupsIn(backupsFolder).filter((name) => name.startsWith('.restore-'))
    : [];

/** What `install`'s api answers a person asking whether setup is done: its status and code. */
async function apiAnswer(install: FreshInstall) {
  const response = await fetch(`${install.url()}/api/v1/setup`);
  const { code } = (await response.json()) as { code?: string };
  return response.ok ? { status: response.status } : { status: response.status, code };
}

const normally = { status: 200 };
const beingRestored = { status: 503, code: 'being_restored' };

/** Whether the side database of `install` is there. */
async function sideDatabaseThere(install: FreshInstall): Promise<boolean> {
  const name = `${new URL(install.databaseUrl).pathname.slice(1)}_restoring`;
  const [row] = await queryTestDatabase(
    install.databaseUrl,
    'select count(*)::int as count from pg_database where datname = $1',
    [name],
  );
  return row?.count === 1;
}

/** The backup at `file`'s bytes: `head` of them at once, then nothing more until `stop` fires. */
async function* stuckAfter(file: string, head: number, stop: () => void) {
  yield readFileSync(file).subarray(0, head);
  stop();
  await new Promise(() => undefined);
}

describe('paperstack restore refuses a bad backup and stops safely', () => {
  let source: Awaited<ReturnType<typeof startUploadHarness>>;
  let sourceSetup: BackupSetup;
  /** A whole backup, and one made under a secrets key the installs don't have. */
  let good = '';
  let underOtherKey = '';
  /** Where the tests write changed copies of the good backup. */
  let copies = '';
  const installs: FreshInstall[] = [];

  /** A new fresh install, stopped after the tests. */
  async function freshInstall(more?: Parameters<typeof startFreshInstall>[1]) {
    const install = await startFreshInstall({}, more);
    installs.push(install);
    return install;
  }

  const newestBackup = () =>
    join(sourceSetup.backupsFolder, backupsIn(sourceSetup.backupsFolder).at(-1) ?? '');

  /** A copy of the good backup named `name`, changed by `change`. */
  function changed(name: string, change: (top: string) => void): string {
    const copy = join(copies, name);
    rewrapBackup(good, copy, change);
    return copy;
  }

  beforeAll(async () => {
    source = await startUploadHarness();
    sourceSetup = backupSetup(source.databaseUrl, source.storageFolder);
    const { owner } = source;
    await source.upload([filePart('Lease.pdf', realPdf(2000), 'application/pdf')]);
    // A plugin secret locked under the other key.
    const [plugin] = await source.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, installed_at)
       values ($1, 'keeper', '1.0.0', $2, now()) returning id`,
      [owner.organizationId, owner.userId],
    );
    const locked = new Secrets({ current: new SecretsKey(otherKey), previous: [] }).lock('s3cret', {
      organizationId: owner.organizationId,
      plugin: 'keeper',
      key: 'apiKey',
    });
    await source.sql(
      `insert into plugin_secrets (installed_plugin_id, key, value, set_by, set_at)
       values ($1, 'apiKey', $2, $3, now())`,
      [plugin?.id, locked, owner.userId],
    );
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    good = newestBackup();
    await sleep(1100);
    const backedUp = await paperstack(['backup'], { ...sourceSetup.env, SECRETS_KEY: otherKey });
    expect(backedUp.code).toBe(0);
    underOtherKey = newestBackup();
    copies = join(sourceSetup.backupsFolder, '..', 'copies');
    putFile(copies, 'kept', '');
  }, 180_000);

  afterAll(async () => {
    for (const install of installs) await install.stop();
    await source.stop();
  });

  describe('refusals, each before anything changes', () => {
    let install: FreshInstall;
    let unchanged: InstallPicture;

    beforeAll(async () => {
      install = await freshInstall();
      unchanged = await pictureOf(install);
    }, 60_000);

    /** Runs `restore` with `args`, expecting the install as it was and the api back to normal. */
    async function refused(
      args: string[],
      {
        env,
        ...setup
      }: NonNullable<Parameters<typeof paperstack>[2]> & {
        env?: NodeJS.ProcessEnv;
      } = {},
    ) {
      const ran = await paperstack(['restore', ...args], env ?? install.env, setup);
      expect(await pictureOf(install)).toEqual(unchanged);
      expect(workingFolders(install.backupsFolder)).toEqual([]);
      expect(await apiAnswer(install)).toEqual(normally);
      return ran;
    }

    it('refuses a .partial file with backup_partial', async () => {
      const name = `${good.split('/').at(-1) ?? ''}.partial`;
      mkdirSync(install.backupsFolder, { recursive: true });
      copyFileSync(good, join(install.backupsFolder, name));

      const ran = await refused([name]);

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          `error: ${name} is an unfinished backup: one still being made, or one that stopped partway`,
          'hint: restore a finished backup, whose name ends in .tar.',
        ],
      });
    });

    it('refuses a backup of an unknown format with backup_unknown_format', async () => {
      const copy = changed('format.tar', (top) => {
        editManifest(top, (manifest) => {
          manifest.format = 2;
          manifest.version = '2.0.0';
        });
      });

      const ran = await refused([copy, '--json']);

      expect(ran.code).toBe(1);
      expect(JSON.parse(ran.err[0] ?? '')).toMatchObject({ code: 'backup_unknown_format' });
      expect((await refused([copy])).err).toEqual([
        `error: this backup has format 2, which PaperStack ${paperstackVersion} doesn't know, so it can't restore it`,
        'hint: install PaperStack 2.0.0 or newer to restore it.',
      ]);
    });

    it('refuses a backup from a newer PaperStack with backup_newer, naming the version to install', async () => {
      const copy = changed('newer.tar', (top) => {
        editManifest(top, (manifest) => {
          manifest.version = '9.9.0';
          manifest.newestCoreMigrationAt = '2999-01-01T00:00:00.000Z';
        });
      });

      const ran = await refused([copy]);

      expect(ran.code).toBe(1);
      expect(ran.err).toEqual([
        `error: this backup was made by PaperStack 9.9.0, newer than this one (${paperstackVersion}), so this one can't restore it`,
        'hint: install PaperStack 9.9.0 or newer to restore it.',
      ]);
    });

    it('refuses a backup whose database ran a core migration this PaperStack doesn’t ship, even an older one', async () => {
      const unknown = `insert into drizzle.__drizzle_migrations (hash, created_at) values ('elsewhere', 1)`;
      await source.sql(unknown);
      await sleep(1100);
      expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
      await source.sql(`delete from drizzle.__drizzle_migrations where hash = 'elsewhere'`);

      const ran = await refused([newestBackup()]);

      expect(ran.err).toEqual([
        `error: this backup's database was upgraded by a PaperStack newer than this one (${paperstackVersion}), so this one can't restore it`,
        'hint: restore it with the PaperStack that made it, or a newer one.',
      ]);
    });

    it('refuses a damaged backup with backup_damaged, naming each bad entry', async () => {
      const copy = changed('damaged.tar', (top) => {
        writeFileSync(join(top, 'settings.env'), 'PUBLIC_URL=https://changed.example.com\n');
      });

      const ran = await refused([copy]);

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          "damaged: settings.env: its SHA-256 doesn't match checksums.sha256",
          'error: backup is damaged (1 entry)',
          'hint: check another copy of this backup, or an older backup, the same way.',
        ],
      });
    });

    it('refuses a cut-off backup with backup_incomplete', async () => {
      const copy = join(copies, 'cut.tar');
      copyFileSync(good, copy);
      truncateSync(copy, 4096);

      const ran = await refused([copy]);

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          'error: backup ends early after manifest.json; it is incomplete',
          'hint: copy the backup again from where you keep it, then check that copy.',
        ],
      });
    });

    it('refuses a backup made with a different secrets key with different_secrets_key', async () => {
      const ran = await refused([underOtherKey]);

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          "error: this backup was made with a SECRETS_KEY this install doesn't have, so its plugin secrets couldn't be read",
          "hint: put the backup's SECRETS_KEY in SECRETS_PREVIOUS_KEYS, restart the api (docker compose up -d), run this restore again, then run paperstack reencrypt-secrets.",
        ],
      });
    });

    it('refuses with backup_running while a backup or another restore runs', async () => {
      const other = new pg.Client({ connectionString: install.databaseUrl });
      await other.connect();
      try {
        expect(await takeBackupLock(other)).toBe(true);

        const ran = await refused([good]);

        expect(ran).toEqual({
          code: 1,
          out: [],
          err: [
            "error: another backup or a restore is running, so this restore can't start",
            'hint: run the same restore again once it has ended.',
          ],
        });
      } finally {
        await other.end();
      }
    });

    it("refuses with folder_not_writable when the api can't write the plugins folder", async () => {
      const notAFolder = join(copies, 'plugins-file');
      writeFileSync(notAFolder, '');
      const uid = String(process.getuid?.());

      const ran = await refused([good], { env: { ...install.env, PLUGINS_PATH: notAFolder } });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          `error: the api can't write the plugins folder ${notAFolder} (it runs as uid ${uid})`,
          `hint: make that folder belong to uid ${uid} on the server (sudo chown -R ${uid}:${uid} on it), then run the same restore again.`,
        ],
      });
    });

    it('refuses a backup file with no_room when the backups folder lacks room to unpack it', async () => {
      const ran = await refused([good], { backupsRoom: 1000 });

      expect(ran.code).toBe(1);
      expect(ran.err).toEqual([
        expect.stringMatching(
          new RegExp(
            `^error: the backups folder ${install.backupsFolder} has 1000 bytes free, too little to unpack this backup \\(\\d+\\.\\d KB\\)$`,
          ),
        ),
        'hint: free up room on its disk, then run the same restore again.',
      ]);
    });

    it('stops with no_room before the swap when room runs out unpacking from stdin', async () => {
      const ran = await refused(['-'], { stdin: readFileSync(good), backupsRoom: 1000 });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          `error: the backups folder ${install.backupsFolder} ran out of room while unpacking the backup; nothing was changed`,
          'hint: free up room on its disk, then run the same restore again.',
        ],
      });
    });

    it('stops on Ctrl+C while unpacking: nothing changed, the working folder gone', async () => {
      const ctrlC = new AbortController();

      const ran = await refused(['-'], {
        stdin: stuckAfter(good, 4096, () => {
          ctrlC.abort();
        }),
        interrupt: ctrlC.signal,
      });

      expect(ran).toEqual({ code: 1, out: [], err: ['error: stopped; nothing was changed'] });
    });

    it('stops on Ctrl+C while the api is held off, lifting the hold-off and dropping the side database', async () => {
      // A pg_restore that opens copies but, loading one, says so and waits.
      const tools = join(copies, 'waiting-tools');
      const loading = join(copies, 'loading');
      putFile(
        tools,
        'pg_restore',
        [
          '#!/bin/sh',
          `case "$*" in *--dbname*) : > '${loading}'; exec sleep 60;; esac`,
          `PATH='${install.env.PATH ?? ''}' exec pg_restore "$@"`,
          '',
        ].join('\n'),
      );
      await chmod(join(tools, 'pg_restore'), 0o755);
      const ctrlC = new AbortController();

      const running = refused([good], {
        env: { ...install.env, PATH: `${tools}:${install.env.PATH ?? ''}` },
        interrupt: ctrlC.signal,
      });
      await expect.poll(() => existsSync(loading), { timeout: 60_000, interval: 50 }).toBe(true);
      expect(await apiAnswer(install)).toEqual(beingRestored);
      expect(await sideDatabaseThere(install)).toBe(true);
      ctrlC.abort();
      const ran = await running;

      expect(ran).toEqual({ code: 1, out: [], err: ['error: stopped; nothing was changed'] });
      expect(await sideDatabaseThere(install)).toBe(false);
    }, 90_000);
  });

  describe('after a restore command died, with --different-secrets-key', () => {
    let install: FreshInstall;

    beforeAll(async () => {
      install = await freshInstall();
    }, 60_000);

    it('leaves the api answering normally once the command is killed', async () => {
      // Holding what a restore holds: the backup lock and the api held off, with a working
      // folder and a side database left behind.
      const command = spawn(
        process.execPath,
        [
          '-e',
          `const [url, socket] = process.argv.slice(1);
           const client = new (require('pg').Client)({ connectionString: url });
           client.connect()
             .then(() => client.query("select pg_advisory_lock(hashtextextended('paperstack:backup', 0))"))
             .then(() => {
               require('node:http')
                 .request({ socketPath: socket, method: 'POST', path: '/door/hold-off' },
                   (response) => response.once('data', () => console.log('held')))
                 .end();
             });`,
          install.databaseUrl,
          install.env.LOCAL_DOOR_SOCKET ?? '',
        ],
        {
          cwd: fileURLToPath(new URL('../..', import.meta.url)),
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      await once(command.stdout, 'data');
      putFile(join(install.backupsFolder, '.restore-left'), 'database.dump', 'left behind');
      await makeSideDatabase(install.databaseUrl);
      expect(await apiAnswer(install)).toEqual(beingRestored);

      command.kill('SIGKILL');

      await expect
        .poll(() => apiAnswer(install), { timeout: 5000, interval: 20 })
        .toEqual(normally);
    });

    it("restores a backup made with another secrets key, naming the secrets it can't read", async () => {
      const ran = await paperstack(
        ['restore', underOtherKey, '--different-secrets-key'],
        install.env,
        {
          queuePrefix: install.queuePrefix,
        },
      );
      await install.restarted();

      expect(ran.err).toEqual([
        "warning: 1 secret of the plugin keeper can't be read: enter it again in Settings → Plugins.",
      ]);
      expect(ran.code).toBe(0);
      expect(workingFolders(install.backupsFolder)).toEqual([]);
      expect(await sideDatabaseThere(install)).toBe(false);
      const [documents] = await queryTestDatabase(
        install.databaseUrl,
        'select count(*)::int as count from documents',
      );
      expect(documents?.count).toBe(1);
    }, 120_000);
  });

  it('lists the files it put back for deleting when it fails before the swap', async () => {
    const install = await freshInstall();
    const storage = new FaultyStorage(install.storageFolder);
    storage.afterUpload = () => Promise.reject(new Error('connection lost'));
    const [lease] = await source.sql('select storage_key from document_versions');

    const ran = await paperstack(['restore', good], install.env, {
      queuePrefix: install.queuePrefix,
      storage,
    });

    expect(ran.code).toBe(1);
    expect(await sideDatabaseThere(install)).toBe(false);
    expect(await queryTestDatabase(install.databaseUrl, 'select key from files_to_delete')).toEqual(
      [{ key: lease?.storage_key }],
    );
  }, 120_000);

  it('keeps the api held off until it ends itself, so the old api never serves the restored database', async () => {
    let atEnd: unknown;
    const install = await freshInstall({
      whenEnding: async () => {
        atEnd = await apiAnswer(install);
      },
    });

    const ran = await paperstack(['restore', good], install.env, {
      queuePrefix: install.queuePrefix,
    });
    await install.restarted();

    expect(ran.code).toBe(0);
    expect(atEnd).toEqual(beingRestored);
    await expect.poll(() => apiAnswer(install), { timeout: 5000, interval: 20 }).toEqual(normally);
  }, 120_000);

  it('holds Ctrl+C off during the swap, saying so, and finishes the restore', async () => {
    const ctrlC = new AbortController();
    const install = await freshInstall({
      whenAskedToRestart: () => {
        ctrlC.abort();
      },
    });

    const ran = await paperstack(['restore', good], install.env, {
      queuePrefix: install.queuePrefix,
      interrupt: ctrlC.signal,
    });
    await install.restarted();

    expect(ctrlC.signal.aborted).toBe(true);
    expect(ran.err).toContain("can't stop now: swapping in the restored install");
    expect(ran.code).toBe(0);
    const [documents] = await queryTestDatabase(
      install.databaseUrl,
      'select count(*)::int as count from documents',
    );
    expect(documents?.count).toBe(1);
  }, 120_000);
});
