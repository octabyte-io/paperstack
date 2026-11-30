import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { realPdf } from '@paperstack/config/test-files';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newLinkToken } from '../database/link-token.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { readAuditLog } from '../testing/audit.js';
import {
  backupSetup,
  type BackupSetup,
  backupsIn,
  type FreshInstall,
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
import { inviteSomeone } from '../testing/invites.js';
import { lookUpResetLink, makeTestResetLink, resetLinkDead } from '../testing/password-resets.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { signInAs } from '../testing/users.js';
import { testRedisUrl } from '../testing/valkey.js';
import { paperstackVersion } from '../version.js';

// `paperstack restore <backup>` onto a fresh install (ADRs 0147, 0151): the whole install comes
// back, only sessions and unused links gone and one "restored from backup" entry added.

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

/** Watches `backupsFolder` for restore working folders, recording each one's mode, until stopped. */
function watchWorkingFolders(backupsFolder: string) {
  const modes = new Set<number>();
  const timer = setInterval(() => {
    for (const name of workingFolders(backupsFolder)) {
      try {
        modes.add(statSync(join(backupsFolder, name)).mode & 0o777);
      } catch {
        // Deleted meanwhile.
      }
    }
  }, 5);
  return {
    stop: () => {
      clearInterval(timer);
      return [...modes];
    },
  };
}

describe('paperstack restore onto a fresh install', () => {
  let source: Awaited<ReturnType<typeof startUploadHarness>>;
  let sourceSetup: BackupSetup;
  const plugins = TestPluginsFolder.make();
  /** The source install's picture just before the good backup. */
  let before: InstallPicture;
  /** A whole backup of the source install, and one made later with files missing. */
  let good = '';
  let missing = '';
  let resetToken = '';
  let inviteToken = '';
  let accessToken = '';
  const installs: FreshInstall[] = [];

  /** A new fresh install, stopped after the tests. */
  async function freshInstall(): Promise<FreshInstall> {
    const install = await startFreshInstall();
    installs.push(install);
    return install;
  }

  /** The newest backup in the source's backups folder, by path. */
  const newestBackup = () =>
    join(sourceSetup.backupsFolder, backupsIn(sourceSetup.backupsFolder).at(-1) ?? '');

  beforeAll(async () => {
    await plugins.addHello();
    source = await startUploadHarness({ env: { PLUGINS_PATH: plugins.path } });
    sourceSetup = backupSetup(source.databaseUrl, source.storageFolder, {
      PLUGINS_PATH: plugins.path,
      UPLOAD_MAX_SIZE_MB: '25',
      PUBLIC_URL: 'https://docs.example.com',
    });
    const { owner } = source;
    await source.upload([filePart('Lease.pdf', realPdf(2000), 'application/pdf')]);
    await source.upload([filePart('Invoice.pdf', realPdf(1000), 'application/pdf')]);
    inviteToken = (await inviteSomeone(source.url, source.cookie, 'bo@example.com')).token;
    accessToken = (await addAccessToken(source.databaseUrl, owner.membershipId)).token;
    resetToken = await makeTestResetLink(source.databaseUrl, owner.userId, new Date());
    await source.sql(
      `insert into verify_links (user_id, link_hash, created_at, expires_at)
       values ($1, $2, now(), now() + interval '1 day')`,
      [owner.userId, newLinkToken().hash],
    );
    // A plugin secret locked under a key this install doesn't have.
    const [plugin] = await source.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, installed_at)
       values ($1, 'keeper', '1.0.0', $2, now()) returning id`,
      [owner.organizationId, owner.userId],
    );
    await source.sql(
      `insert into plugin_secrets (installed_plugin_id, key, value, set_by, set_at)
       values ($1, 'apiKey', 'v1.00000000.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBB', $2, now())`,
      [plugin?.id, owner.userId],
    );
    putFile(sourceSetup.ocrLanguagesFolder, 'fin.traineddata', 'Finnish');
    // A first backup, so the restored audit log holds a "Backup made" entry.
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    await sleep(1100);
    before = await installPicture({
      databaseUrl: source.databaseUrl,
      storageFolder: source.storageFolder,
      pluginsFolder: plugins.path,
      ocrLanguagesFolder: sourceSetup.ocrLanguagesFolder,
    });
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    good = newestBackup();

    // Then a version file, a thumbnail and the logo go missing, for a backup listing them.
    const [invoice] = await source.sql(
      `select v.storage_key from document_versions v join documents d on d.id = v.document_id
       where d.title = 'Invoice'`,
    );
    await rm(join(source.storageFolder, String(invoice?.storage_key)));
    await source.sql(
      `update document_versions set thumbnail_key = storage_key || '-thumbnail'
       where document_id = (select id from documents where title = 'Lease')`,
    );
    await source.sql(`update organizations set logo_id = $1`, [randomUUID()]);
    await sleep(1100);
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(3);
    missing = newestBackup();
  }, 180_000);

  afterAll(async () => {
    for (const install of installs) await install.stop();
    await source.stop();
  });

  describe('a whole backup, by its path', () => {
    let install: FreshInstall;
    let ran: Awaited<ReturnType<typeof paperstack>>;
    let workingModes: number[];
    let waitingJobs: Queue;

    beforeAll(async () => {
      install = await freshInstall();
      waitingJobs = new Queue('restore-check', {
        prefix: install.queuePrefix,
        connection: { url: testRedisUrl() },
      });
      await waitingJobs.add('old', { versionId: randomUUID() });
      const watching = watchWorkingFolders(install.backupsFolder);
      ran = await paperstack(['restore', good], install.env, {
        queuePrefix: install.queuePrefix,
      });
      workingModes = watching.stop();
      await install.restarted();
    }, 180_000);

    afterAll(async () => {
      await waitingJobs.close();
    });

    it('brings everything back, only sessions and unused links gone and one entry added', async () => {
      expect(ran.err).toEqual([
        "warning: 1 secret of the plugin keeper can't be read: enter it again in Settings → Plugins.",
      ]);
      expect(ran.code).toBe(0);
      const after = await pictureOf(install);
      const { expected, added } = restoredPicture(before, after);
      expect(added).toEqual([expect.stringContaining('"organization.restored_from_backup"')]);
      expect(Object.keys(after.tables).some((name) => name.startsWith('paperstack_restore.'))).toBe(
        false,
      );
      // The backup's PaperStack versions came back, and the api's start after the swap moved its own.
      const versions = 'public.paperstack_versions';
      const started = (rows: string[] | undefined) =>
        (rows ?? []).map((row) => JSON.parse(row) as { version: string; last_started_at: string });
      const [kept] = started(before.tables[versions]);
      const [moved] = started(after.tables[versions]);
      expect(moved?.version).toBe(paperstackVersion);
      expect(moved?.version).toBe(kept?.version);
      expect(Date.parse(moved?.last_started_at ?? '')).toBeGreaterThan(
        Date.parse(kept?.last_started_at ?? ''),
      );
      expect(after).toEqual(expected);
      expect(before.tables['public.sessions']).not.toEqual([]);
      expect(before.tables['public.password_resets']).not.toEqual([]);
    });

    it('says what it restored, and prints the settings that differ in .env form', () => {
      const name = good.split('/').at(-1) ?? '';
      expect(ran.out).toEqual([
        expect.stringMatching(
          new RegExp(
            `^Restored ${name.replaceAll('.', '\\.')}, made \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} UTC by PaperStack ${paperstackVersion.replaceAll('.', '\\.')}: 1 organization, 1 user, 2 documents, 2 versions \\(2\\.9 KB\\), 0 thumbnails, 0 logos, 1 plugin, 1 OCR language file\\.$`,
          ),
        ),
        '',
        'These settings in the backup differ from what PaperStack has now (secrets are named, never kept):',
        'UPLOAD_MAX_SIZE_MB=25',
        'PUBLIC_URL=https://docs.example.com',
        'Copy these into your .env, then docker compose up -d.',
      ]);
    });

    it('unpacks into a working folder only its owner can read, and deletes it', () => {
      expect(workingModes).toEqual([0o700]);
      expect(workingFolders(install.backupsFolder)).toEqual([]);
    });

    it("empties Valkey's waiting jobs", async () => {
      expect(await waitingJobs.getWaitingCount()).toBe(0);
    });

    it('signs everyone out and kills unused reset links, keeping invites and access tokens', async () => {
      const url = install.url();
      const oldSession = await fetch(`${url}/api/v1/me`, { headers: { cookie: source.cookie } });
      expect(oldSession.status).toBe(401);
      expect(await lookUpResetLink(url, resetToken)).toEqual(resetLinkDead);
      const invite = await fetch(`${url}/api/v1/invites/lookup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: inviteToken }),
      });
      expect(invite.status).toBe(200);
      const byToken = await fetch(`${url}/api/v1/documents`, { headers: bearer(accessToken) });
      expect(byToken.status).toBe(200);
    });

    it('shows "Backup made" and "restored from backup" in the audit log, from the command line', async () => {
      const cookie = await signInAs(install.url(), source.owner.email, source.owner.password);
      const entries = await readAuditLog(install.url(), cookie);
      const { madeAt } = JSON.parse(readBackup(good).text('manifest.json')) as { madeAt: string };
      expect(entries).toContainEqual(
        expect.objectContaining({
          activity: 'organization.restored_from_backup',
          doer: expect.objectContaining({ kind: 'system' }) as unknown,
          subject: { kind: 'organization', id: source.owner.organizationId, name: 'Acme Docs' },
          details: {
            backupMadeAt: madeAt,
            backupVersion: paperstackVersion,
            replaced: false,
          },
          fromCommandLine: true,
        }),
      );
      expect(entries).toContainEqual(
        expect.objectContaining({ activity: 'organization.backup_made', fromCommandLine: true }),
      );
    });
  });

  describe('a load that fails on purpose, then the same restore from stdin', () => {
    let install: FreshInstall;

    beforeAll(async () => {
      install = await freshInstall();
    }, 60_000);

    it('leaves the install as it was and the api out of restoring mode when the side database fails to load', async () => {
      const unchanged = await pictureOf(install);
      // A pg_restore that opens copies but fails to load one into a database.
      const tools = join(install.backupsFolder, '..', 'failing-tools');
      putFile(
        tools,
        'pg_restore',
        [
          '#!/bin/sh',
          'case "$*" in *--dbname*) echo "pg_restore: error: could not load on purpose" >&2; exit 1;; esac',
          `PATH='${install.env.PATH ?? ''}' exec pg_restore "$@"`,
          '',
        ].join('\n'),
      );
      await chmod(join(tools, 'pg_restore'), 0o755);

      const ran = await paperstack(['restore', good], {
        ...install.env,
        PATH: `${tools}:${install.env.PATH ?? ''}`,
      });

      expect(ran.code).toBe(1);
      expect(ran.err).toEqual([
        expect.stringMatching(
          /^error: the database copy couldn't be loaded: .*could not load on purpose/,
        ),
        'hint: nothing was changed; run the same restore again once the cause is fixed.',
      ]);
      expect(await pictureOf(install)).toEqual(unchanged);
      expect(workingFolders(install.backupsFolder)).toEqual([]);
      expect((await fetch(`${install.url()}/api/v1/setup`)).status).toBe(200);
    });

    it('runs again from stdin and prints its result as JSON with --json', async () => {
      const ran = await paperstack(['restore', '-', '--json'], install.env, {
        stdin: readFileSync(good),
        queuePrefix: install.queuePrefix,
      });
      await install.restarted();

      expect(ran.err).toEqual([]);
      expect(ran.code).toBe(0);
      expect(JSON.parse(ran.out[0] ?? '')).toEqual({
        backup: good.split('/').at(-1),
        replaced: false,
        version: paperstackVersion,
        counts: expect.objectContaining({ organizations: 1, documents: 2, versions: 2 }) as unknown,
        missingFiles: [],
        unreadableSecrets: [{ plugin: 'keeper', secrets: 1 }],
        changedSettings: [
          { name: 'UPLOAD_MAX_SIZE_MB', value: '25' },
          { name: 'PUBLIC_URL', value: 'https://docs.example.com' },
        ],
      });
      const [documents] = await queryTestDatabase(
        install.databaseUrl,
        'select count(*)::int as count from documents',
      );
      expect(documents?.count).toBe(2);
    });
  });

  describe('a backup listing missing files', () => {
    it('remakes the thumbnail, clears the logo, names the version file and ends with 3', async () => {
      const install = await freshInstall();

      const ran = await paperstack(['restore', missing], install.env);
      await install.restarted();

      expect(ran.code).toBe(3);
      expect(ran.err).toEqual([
        "warning: 1 secret of the plugin keeper can't be read: enter it again in Settings → Plugins.",
        'warning: the file of version 1 of "Invoice" is missing',
        'warning: 1 version file was missing when the backup was made; that version is kept without its file.',
      ]);
      const [lease] = await queryTestDatabase(
        install.databaseUrl,
        `select v.thumbnail_key from document_versions v join documents d on d.id = v.document_id
         where d.title = 'Lease'`,
      );
      expect(lease?.thumbnail_key).toBeNull();
      const [organization] = await queryTestDatabase(
        install.databaseUrl,
        'select logo_id from organizations',
      );
      expect(organization?.logo_id).toBeNull();
    }, 180_000);
  });

  it('refuses with api_not_running when the api is down, leaving no working folder', async () => {
    const setup = backupSetup(source.databaseUrl, source.storageFolder, {
      LOCAL_DOOR_SOCKET: join(sourceSetup.backupsFolder, '..', 'nobody', 'api.sock'),
    });

    const ran = await paperstack(['restore', good], setup.env);

    expect(ran.code).toBe(1);
    expect(ran.err).toEqual([
      'error: the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …',
    ]);
    expect(workingFolders(setup.backupsFolder)).toEqual([]);
  });
});
