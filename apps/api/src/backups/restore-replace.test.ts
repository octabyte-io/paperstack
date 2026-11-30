import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { installPicture } from '../testing/install-picture.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { signInAs } from '../testing/users.js';

// `paperstack restore --replace` (ADR 0151): an install with data is replaced only once the
// organization's name is typed or given with --organization, and the old install's files the
// restored database doesn't name go on the "files waiting to be deleted" list.

/** The picture of `install` now. */
const pictureOf = (install: FreshInstall) =>
  installPicture({
    databaseUrl: install.databaseUrl,
    storageFolder: install.storageFolder,
    pluginsFolder: install.pluginsFolder,
    ocrLanguagesFolder: install.ocrLanguagesFolder,
  });

/** Waits until `check` holds, for at most 20 seconds. */
async function eventually(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error('It never happened.');
}

describe('paperstack restore --replace onto an install with data', () => {
  let source: Awaited<ReturnType<typeof startUploadHarness>>;
  let sourceSetup: BackupSetup;
  let install: FreshInstall;
  /** A backup with Lease and Invoice, and a later one with Receipt too. */
  let twoDocuments = '';
  let threeDocuments = '';
  /** The storage keys of each document's version file. */
  const keys = new Map<string, string>();

  const newestBackup = () =>
    join(sourceSetup.backupsFolder, backupsIn(sourceSetup.backupsFolder).at(-1) ?? '');
  const stored = (title: string) => existsSync(join(install.storageFolder, keys.get(title) ?? ''));

  beforeAll(async () => {
    source = await startUploadHarness();
    sourceSetup = backupSetup(source.databaseUrl, source.storageFolder);
    await source.upload([filePart('Lease.pdf', realPdf(2000), 'application/pdf')]);
    await source.upload([filePart('Invoice.pdf', realPdf(1000), 'application/pdf')]);
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    twoDocuments = newestBackup();
    await sleep(1100);
    await source.upload([filePart('Receipt.pdf', realPdf(1500), 'application/pdf')]);
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    threeDocuments = newestBackup();
    for (const row of await source.sql(
      `select d.title, v.storage_key from document_versions v join documents d on d.id = v.document_id`,
    )) {
      keys.set(String(row.title), String(row.storage_key));
    }
    // The install with data: the three documents, restored onto a fresh install.
    install = await startFreshInstall();
    expect((await paperstack(['restore', threeDocuments], install.env)).code).toBe(0);
    await install.restarted();
  }, 180_000);

  afterAll(async () => {
    await install.stop();
    await source.stop();
  });

  it('refuses with install_not_empty without --replace, changing nothing', async () => {
    const unchanged = await pictureOf(install);

    const ran = await paperstack(['restore', twoDocuments], install.env, { attached: true });

    expect(ran.code).toBe(1);
    expect(ran.err).toEqual([
      "error: this install already has data (its setup is done), so restore won't overwrite it",
      'hint: to replace everything on it with the backup, run the same restore with --replace.',
    ]);
    expect(await pictureOf(install)).toEqual(unchanged);
  });

  it('refuses --replace with no terminal and no --organization with exit 2, and --yes never replaces', async () => {
    const unchanged = await pictureOf(install);

    const ran = await paperstack(['restore', twoDocuments, '--replace'], install.env);
    const withYes = await paperstack(['restore', twoDocuments, '--replace', '--yes'], install.env);

    expect(ran.code).toBe(2);
    expect(ran.err).toEqual([
      'error: restore --replace asks for the organization’s name, and no terminal is attached to type it. Add --organization "<name>" to replace it.',
    ]);
    expect(withYes.code).toBe(2);
    expect(await pictureOf(install)).toEqual(unchanged);
  });

  it('refuses --organization without --replace as wrong usage', async () => {
    const ran = await paperstack(
      ['restore', twoDocuments, '--organization', 'Acme Docs'],
      install.env,
    );

    expect(ran.code).toBe(2);
    expect(ran.err[0]).toBe('error: --organization goes with --replace.');
  });

  it('refuses a wrongly typed name with wrong_organization_name, changing nothing', async () => {
    const unchanged = await pictureOf(install);

    const typed = await paperstack(['restore', twoDocuments, '--replace'], install.env, {
      attached: true,
      answers: ['Acme Doc'],
    });
    const given = await paperstack(
      ['restore', twoDocuments, '--replace', '--organization', 'Acme'],
      install.env,
    );

    const refusal = [
      "error: that isn't the name of this install's organization, so nothing was replaced",
      'hint: type the organization’s name exactly as PaperStack shows it, upper and lower case alike.',
    ];
    expect(typed.code).toBe(1);
    expect(typed.err).toEqual([
      'This replaces everything on this install (Acme Docs: its documents, users, plugins and audit log) with what the backup holds, and it can’t be undone.',
      'Make a backup first if you may want any of it back: docker compose exec api paperstack backup',
      'Type the organization’s name to replace it: ',
      ...refusal,
    ]);
    expect(given.code).toBe(1);
    expect(given.err).toEqual(refusal);
    expect(await pictureOf(install)).toEqual(unchanged);
  });

  it('replaces the install once the name is typed, deleting the old files it no longer names', async () => {
    const ran = await paperstack(['restore', twoDocuments, '--replace'], install.env, {
      attached: true,
      answers: ['Acme Docs'],
      queuePrefix: install.queuePrefix,
    });
    await install.restarted();

    expect(ran.code).toBe(0);
    expect(ran.out[0]).toMatch(
      /^Restored paperstack-backup-.*: 1 organization, 1 user, 2 documents/,
    );
    await eventually(() => !stored('Receipt'));
    expect(stored('Lease')).toBe(true);
    expect(stored('Invoice')).toBe(true);
    await eventually(async () => {
      const listed = await queryTestDatabase(
        install.databaseUrl,
        'select key from files_to_delete',
      );
      return listed.length === 0;
    });
    const cookie = await signInAs(install.url(), source.owner.email, source.owner.password);
    expect(await readAuditLog(install.url(), cookie)).toContainEqual(
      expect.objectContaining({
        activity: 'organization.restored_from_backup',
        details: expect.objectContaining({ replaced: true }) as unknown,
        fromCommandLine: true,
      }),
    );
  }, 60_000);

  it('replaces with --organization and no terminal, saying replaced under --json', async () => {
    const ran = await paperstack(
      ['restore', threeDocuments, '--replace', '--organization', 'Acme Docs', '--json'],
      install.env,
      { queuePrefix: install.queuePrefix },
    );
    await install.restarted();

    expect(ran.err).toEqual([]);
    expect(ran.code).toBe(0);
    expect(JSON.parse(ran.out[0] ?? '')).toEqual(
      expect.objectContaining({ backup: threeDocuments.split('/').at(-1), replaced: true }),
    );
    expect(stored('Receipt')).toBe(true);
    const [documents] = await queryTestDatabase(
      install.databaseUrl,
      'select count(*)::int as count from documents',
    );
    expect(documents?.count).toBe(3);
  }, 60_000);

  it("brings a ready export back expired, its ZIP never in a backup, and deletes the old install's ZIPs", async () => {
    // An export ready on the source, and one on the install about to be replaced.
    const zip = (organizationId: string, id: string) => `exports/${organizationId}/${id}`;
    async function readyExport(sql: (text: string) => Promise<Record<string, unknown>[]>) {
      const [row] = await sql(
        `insert into exports (organization_id, membership_id, started_by, origin, scope, scope_name,
           versions, state, file_name, storage_key, size_bytes, ready_at, keep_until, finished_at)
         select m.organization_id, m.id, m.user_id, 'web', 'organization', 'Acme Docs', 'all',
           'ready', 'export.zip', 'exports/' || m.organization_id || '/' || gen_random_uuid(), 3,
           now(), now() + interval '7 days', now()
         from memberships m limit 1
         returning id::text as id, organization_id::text as "organizationId"`,
      );
      return zip(String(row?.organizationId), String(row?.id));
    }
    const sourceZip = await readyExport((text) => source.sql(text));
    await source.sql(`update exports set storage_key = $1`, [sourceZip]);
    putFile(source.storageFolder, sourceZip, 'zip');
    expect((await paperstack(['backup'], sourceSetup.env)).code).toBe(0);
    const withExport = newestBackup();
    expect(readBackup(withExport).entries.some((entry) => entry.includes('/exports/'))).toBe(false);
    const oldZip = await readyExport((text) => queryTestDatabase(install.databaseUrl, text));
    await queryTestDatabase(install.databaseUrl, `update exports set storage_key = $1`, [oldZip]);
    putFile(install.storageFolder, oldZip, 'old zip');

    const ran = await paperstack(
      ['restore', withExport, '--replace', '--organization', 'Acme Docs'],
      install.env,
      { queuePrefix: install.queuePrefix },
    );
    await install.restarted();

    expect(ran.code).toBe(0);
    const cookie = await signInAs(install.url(), source.owner.email, source.owner.password);
    const page = await fetch(`${install.url()}/api/v1/exports`, { headers: { cookie } });
    const { items } = (await page.json()) as { items: { state: string }[] };
    expect(items.map(({ state }) => state)).toEqual(['expired']);
    await eventually(() => !existsSync(join(install.storageFolder, oldZip)));
  }, 60_000);
});
