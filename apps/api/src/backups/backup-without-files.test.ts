import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import {
  type BackupSetup,
  backupSetup,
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
import { queryTestDatabase } from '../testing/postgres.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { paperstackVersion } from '../version.js';

// A backup without files (ADR 0146): everything but the stored files, with a list of every file
// the database names in their place; checked and restored against the files already in storage.

/** What the source install's storage holds, by key. */
interface Stored {
  lease: { key: string; sha256: string };
  invoice: { key: string; sha256: string };
  thumbnail: string;
}

describe('paperstack backup --without-files, checked and restored against storage', () => {
  let source: Awaited<ReturnType<typeof startUploadHarness>>;
  let setup: BackupSetup;
  let stored: Stored;
  /** The backup without files, by path. */
  let backup = '';
  let ran: Awaited<ReturnType<typeof paperstack>>;
  /** The source install's picture just before the backup. */
  let before: InstallPicture;
  const installs: FreshInstall[] = [];

  /** A new fresh install, its storage holding a copy of the source's files but `leftOut`. */
  async function freshInstall(...leftOut: string[]): Promise<FreshInstall> {
    const install = await startFreshInstall();
    installs.push(install);
    cpSync(source.storageFolder, install.storageFolder, {
      recursive: true,
      filter: (path) => !path.includes('/.tmp'),
    });
    for (const key of leftOut) rmSync(join(install.storageFolder, key));
    return install;
  }

  /** The organizations of `install`: none while its setup isn't done. */
  const organizationsOf = async (install: FreshInstall) =>
    (await queryTestDatabase(install.databaseUrl, 'select name from organizations')).length;

  beforeAll(async () => {
    source = await startUploadHarness();
    setup = backupSetup(source.databaseUrl, source.storageFolder);
    await source.upload([filePart('Lease.pdf', realPdf(2000), 'application/pdf')]);
    await source.upload([filePart('Invoice.pdf', realPdf(1000), 'application/pdf')]);
    const rows = await source.sql(
      `select d.title, v.storage_key, v.sha256 from document_versions v
       join documents d on d.id = v.document_id`,
    );
    const of = (title: string) => {
      const row = rows.find((each) => each.title === title);
      return { key: String(row?.storage_key), sha256: String(row?.sha256) };
    };
    stored = {
      lease: of('Lease'),
      invoice: of('Invoice'),
      thumbnail: `${of('Lease').key}-thumbnail`,
    };
    putFile(source.storageFolder, stored.thumbnail, 'a thumbnail');
    await source.sql(`update document_versions set thumbnail_key = $1 where storage_key = $2`, [
      stored.thumbnail,
      stored.lease.key,
    ]);
    putFile(setup.ocrLanguagesFolder, 'fin.traineddata', 'Finnish');
    before = await installPicture({
      databaseUrl: source.databaseUrl,
      storageFolder: source.storageFolder,
      pluginsFolder: setup.pluginsFolder,
      ocrLanguagesFolder: setup.ocrLanguagesFolder,
    });
    ran = await paperstack(['backup', '--without-files', '--json'], setup.env);
    backup = join(setup.backupsFolder, backupsIn(setup.backupsFolder)[0] ?? '');
  }, 180_000);

  afterAll(async () => {
    for (const install of installs) await install.stop();
    await source.stop();
  });

  describe('the backup', () => {
    it('is named -without-files.tar, marked "left out", and holds no stored file', () => {
      expect(ran.code).toBe(0);
      expect(ran.err).toEqual([]);
      const name = backup.split('/').at(-1) ?? '';
      expect(name).toMatch(
        new RegExp(
          `^paperstack-backup-\\d{4}-\\d{2}-\\d{2}-\\d{6}-v${paperstackVersion.replaceAll('.', '\\.')}-without-files\\.tar$`,
        ),
      );
      const result = JSON.parse(ran.out[0] ?? '') as Record<string, unknown>;
      expect(result).toMatchObject({ file: name, files: 'left out', missingFiles: [] });
      const read = readBackup(backup);
      const top = name.replace(/\.tar$/, '');
      expect(read.entries).toEqual([
        `${top}/`,
        `${top}/manifest.json`,
        `${top}/database.dump`,
        `${top}/stored-files.json`,
        `${top}/plugins/`,
        `${top}/ocr-languages/`,
        `${top}/ocr-languages/fin.traineddata`,
        `${top}/settings.env`,
        `${top}/missing-files.json`,
        `${top}/checksums.sha256`,
      ]);
      expect(JSON.parse(read.text('manifest.json'))).toMatchObject({
        files: 'left out',
        counts: { documents: 2, versions: 2, thumbnails: 1, logos: 0 },
      });
      expect(read.text('checksums.sha256')).toContain('  stored-files.json\n');
    });

    it('lists every file the database names, with its storage key and SHA-256', () => {
      const list = JSON.parse(readBackup(backup).text('stored-files.json')) as unknown;
      const files = [
        {
          kind: 'version',
          storageKey: stored.lease.key,
          sha256: stored.lease.sha256,
          document: 'Lease',
          version: 1,
        },
        {
          kind: 'thumbnail',
          storageKey: stored.thumbnail,
          sha256: null,
          document: 'Lease',
          version: 1,
        },
        {
          kind: 'version',
          storageKey: stored.invoice.key,
          sha256: stored.invoice.sha256,
          document: 'Invoice',
          version: 1,
        },
      ].sort((a, b) => (a.storageKey < b.storageKey ? -1 : 1));
      expect(list).toEqual(files);
    });

    it('records "Backup made" as without files', async () => {
      const entries = await readAuditLog(source.url, source.cookie);
      expect(entries).toContainEqual(
        expect.objectContaining({
          activity: 'organization.backup_made',
          details: expect.objectContaining({ files: 'left out', missingFiles: 0 }) as unknown,
        }),
      );
    });
  });

  describe('restore --check', () => {
    it('checks the file list and says the files were left out, exit 0', async () => {
      const checked = await paperstack(['restore', '--check', backup], setup.env);

      expect(checked.err).toEqual([]);
      expect(checked.code).toBe(0);
      expect(checked.out).toEqual([
        expect.stringMatching(
          /^Backup made .* UTC by PaperStack .*, without its files: 1 organization, 1 user, 2 documents, 2 versions \(2\.9 KB\), 1 thumbnail, 0 logos, 0 plugins, 1 OCR language file\.$/,
        ),
        // manifest, dump, file list, OCR file, settings, missing-files list
        'Backup OK: 6 entries match their checksums.',
        'Its files were left out: add --files-in-storage to check that they are in storage.',
      ]);
    });

    it('with --files-in-storage, finds every listed file in storage', async () => {
      const checked = await paperstack(
        ['restore', '--check', backup, '--files-in-storage'],
        setup.env,
      );

      expect(checked.err).toEqual([]);
      expect(checked.code).toBe(0);
      expect(checked.out.at(-1)).toBe('All 3 files the backup lists are in storage.');
    });

    it('with --files-in-storage, names a file missing from storage and refuses with files_not_in_storage', async () => {
      const install = await freshInstall(stored.invoice.key);

      const checked = await paperstack(
        ['restore', '--check', backup, '--files-in-storage'],
        install.env,
      );

      expect(checked.code).toBe(1);
      expect(checked.err).toEqual([
        `warning: the file of version 1 of "Invoice" is missing from storage (${stored.invoice.key})`,
        "error: 1 file the backup lists isn't in storage",
        'hint: put it back into the storage this install uses before restoring this backup.',
      ]);
    });
  });

  describe('restore', () => {
    it('is refused with files_not_in_storage without --files-in-storage, nothing changed', async () => {
      const install = await freshInstall();

      const refused = await paperstack(['restore', backup], install.env);

      expect(refused).toEqual({
        code: 1,
        out: [],
        err: [
          'error: this backup was made without its files, so restore needs them already in storage',
          'hint: put the files back into the storage this install uses, then run the same restore with --files-in-storage.',
        ],
      });
      expect(await organizationsOf(install)).toBe(0);
    }, 120_000);

    it('stops before any change when a listed file is missing from storage', async () => {
      const install = await freshInstall(stored.invoice.key, stored.thumbnail);

      const refused = await paperstack(['restore', backup, '--files-in-storage'], install.env);

      // Named in the list's order, by storage key.
      const missing = [
        [
          stored.thumbnail,
          `warning: the thumbnail of version 1 of "Lease" is missing from storage (${stored.thumbnail})`,
        ],
        [
          stored.invoice.key,
          `warning: the file of version 1 of "Invoice" is missing from storage (${stored.invoice.key})`,
        ],
      ]
        .sort(([a = ''], [b = '']) => (a < b ? -1 : 1))
        .map(([, line]) => line);
      expect(refused).toEqual({
        code: 1,
        out: [],
        err: [
          ...missing,
          "error: 2 files the backup lists aren't in storage, so nothing was changed",
          'hint: put them back into the storage this install uses, or run the same restore with --allow-missing-files to restore without them.',
        ],
      });
      expect(await organizationsOf(install)).toBe(0);
      expect((await fetch(`${install.url()}/api/v1/setup`)).status).toBe(200);
    }, 120_000);

    it('restores the whole install when every listed file is in storage', async () => {
      const install = await freshInstall();

      const restored = await paperstack(['restore', backup, '--files-in-storage'], install.env, {
        queuePrefix: install.queuePrefix,
      });
      await install.restarted();

      expect(restored.err).toEqual([]);
      expect(restored.code).toBe(0);
      const after = await installPicture({
        databaseUrl: install.databaseUrl,
        storageFolder: install.storageFolder,
        pluginsFolder: install.pluginsFolder,
        ocrLanguagesFolder: install.ocrLanguagesFolder,
      });
      const { expected } = restoredPicture(before, after);
      expect(after).toEqual(expected);
    }, 180_000);

    it('goes on with --allow-missing-files, ending "Restore incomplete" with exit 3', async () => {
      const install = await freshInstall(stored.invoice.key);

      const restored = await paperstack(
        ['restore', backup, '--files-in-storage', '--allow-missing-files'],
        install.env,
        { queuePrefix: install.queuePrefix },
      );
      await install.restarted();

      expect(restored.code).toBe(3);
      expect(restored.err).toEqual([
        `warning: the file of version 1 of "Invoice" is missing from storage (${stored.invoice.key})`,
        'Restore incomplete: 1 file missing.',
      ]);
      const [documents] = await queryTestDatabase(
        install.databaseUrl,
        'select count(*)::int as count from documents',
      );
      expect(documents?.count).toBe(2);
    }, 180_000);

    it('refuses --allow-missing-files without --files-in-storage, exit 2', async () => {
      const refused = await paperstack(['restore', backup, '--allow-missing-files'], setup.env);

      expect(refused).toEqual({
        code: 2,
        out: [],
        err: ['error: --allow-missing-files goes with --files-in-storage.'],
      });
    });
  });

  it('warns in the help of both commands that the bucket must keep deleted files', async () => {
    for (const command of ['backup', 'restore']) {
      const help = (await paperstack([command, '--help'], setup.env)).out.join('\n');
      expect(help).toContain('--without-files');
      expect(help.replaceAll('\n', ' ')).toMatch(
        /must keep deleted files \(S3 versioning or a lifecycle rule\) as long as backups are kept/,
      );
    }
    const restoreHelp = (await paperstack(['restore', '--help'], setup.env)).out.join('\n');
    expect(restoreHelp).toContain('--files-in-storage');
    expect(restoreHelp).toContain('--allow-missing-files');
  });
});
