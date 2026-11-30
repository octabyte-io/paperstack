import {
  copyFileSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import {
  backupSetup,
  backupsIn,
  editManifest,
  putFile,
  resum,
  rewrapBackup,
} from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { paperstackVersion } from '../version.js';

/** Everything in `folder` and below, each with its size and when it last changed. */
function picture(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((path) => {
      const stats = statSync(join(folder, path));
      return `${path} ${String(stats.size)} ${String(stats.mtimeMs)}`;
    });
}

describe('paperstack restore --check', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let setup: ReturnType<typeof backupSetup>;
  /** A good backup of a filled install, in the backups folder. */
  let good = '';
  let goodPath = '';
  /** Where the tests write changed copies, outside the backups folder. */
  let copies = '';

  /** A copy of the good backup named `name`, changed by `change` and packed with `entries`. */
  function changed(
    name: string,
    change: (top: string) => void,
    entries?: (own: string[]) => string[],
  ): string {
    const copy = join(copies, name);
    rewrapBackup(goodPath, copy, change, entries);
    return copy;
  }

  beforeAll(async () => {
    harness = await startUploadHarness();
    setup = backupSetup(harness.databaseUrl, harness.storageFolder);
    await harness.upload([filePart('Lease.pdf', realPdf(2000), 'application/pdf')]);
    await harness.upload([filePart('Invoice.pdf', realPdf(1000), 'application/pdf')]);
    putFile(setup.pluginsFolder, 'hello/manifest.json', '{"name":"hello"}');
    putFile(setup.ocrLanguagesFolder, 'fin.traineddata', 'Finnish');
    expect((await paperstack(['backup'], setup.env)).code).toBe(0);
    [good = ''] = backupsIn(setup.backupsFolder);
    goodPath = join(setup.backupsFolder, good);
    copies = join(setup.backupsFolder, '..', 'copies');
    putFile(copies, 'kept', '');
  }, 120_000);

  afterAll(async () => {
    await harness.stop();
  });

  it('says "Backup OK" with a short summary for a good backup made by the backup command, exit 0', async () => {
    const ran = await paperstack(['restore', '--check', goodPath], setup.env);

    expect(ran.err).toEqual([]);
    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([
      expect.stringMatching(
        new RegExp(
          `^Backup made \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} UTC by PaperStack ${paperstackVersion.replaceAll('.', '\\.')}, with its files: 1 organization, 1 user, 2 documents, 2 versions \\(2\\.9 KB\\), 0 thumbnails, 0 logos, 0 plugins, 1 OCR language file\\.$`,
        ),
      ),
      // manifest, dump, 2 version files, plugin manifest, OCR file, settings, missing-files list
      'Backup OK: 8 entries match their checksums.',
    ]);
  });

  it('finds a backup by its name in the backups folder, with or without .tar, and reads one from stdin', async () => {
    const byName = await paperstack(['restore', '--check', good], setup.env);
    const withoutTar = await paperstack(
      ['restore', '--check', good.replace(/\.tar$/, '')],
      setup.env,
    );
    const fromStdin = await paperstack(['restore', '--check', '-'], setup.env, {
      stdin: readFileSync(goodPath),
    });

    for (const ran of [byName, withoutTar, fromStdin]) {
      expect(ran.code).toBe(0);
      expect(ran.out.at(-1)).toBe('Backup OK: 8 entries match their checksums.');
    }
  });

  it('says "Backup OK" when pg_restore has read all it needs and stops before the database copy ends', async () => {
    // As pg_restore --list does: it reads the copy's table of contents, then exits while more of the
    // copy is still being written to it, which fails that write with EPIPE.
    const tools = join(copies, 'early-tools');
    putFile(tools, 'pg_restore', ['#!/bin/sh', 'head -c 16 > /dev/null', 'exit 0', ''].join('\n'));
    await chmod(join(tools, 'pg_restore'), 0o755);
    const bigger = changed('bigger-dump.tar', (top) => {
      writeFileSync(
        join(top, 'database.dump'),
        Buffer.concat([readFileSync(join(top, 'database.dump')), Buffer.alloc(4 * 1024 * 1024)]),
      );
      resum(top, 'database.dump');
    });
    const env = { ...setup.env, PATH: `${tools}:${setup.env.PATH ?? ''}` };

    for (let run = 0; run < 3; run += 1) {
      const ran = await paperstack(['restore', '--check', bigger], env);
      expect(ran.err).toEqual([]);
      expect(ran.out.at(-1)).toBe('Backup OK: 8 entries match their checksums.');
      expect(ran.code).toBe(0);
    }
  });

  it('refuses a name that is no backup with backup_not_found', async () => {
    expect(await paperstack(['restore', '--check', 'nothing-here'], setup.env)).toEqual({
      code: 1,
      out: [],
      err: [
        'error: no backup named nothing-here is in the backups folder, and no file has that path.',
        'hint: give a name in the backups folder, a path, or - to read the backup from standard input.',
      ],
    });
  });

  it('prints {ok, entries, damaged, missingFiles, canRestore} with --json', async () => {
    const ran = await paperstack(['restore', '--check', goodPath, '--json'], setup.env);

    expect(ran).toEqual({
      code: 0,
      out: [
        JSON.stringify({ ok: true, entries: 8, damaged: [], missingFiles: [], canRestore: true }),
      ],
      err: [],
    });
  });

  it('reads a damaged backup to the end, names every bad entry and ends with backup_damaged, exit 1', async () => {
    const copy = changed(
      'damaged.tar',
      (top) => {
        writeFileSync(join(top, 'ocr-languages/fin.traineddata'), 'Finnisch');
        putFile(top, 'plugins/hello/extra.js', 'not listed');
      },
      (own) =>
        own.flatMap((entry) =>
          entry === 'plugins/hello/manifest.json' ? ['plugins/hello/extra.js'] : [entry],
        ),
    );

    const ran = await paperstack(['restore', '--check', copy], setup.env);

    expect(ran.code).toBe(1);
    expect(ran.out.at(-1)).not.toMatch(/Backup OK/);
    expect(ran.err).toEqual([
      "damaged: ocr-languages/fin.traineddata: its SHA-256 doesn't match checksums.sha256",
      "damaged: plugins/hello/extra.js: it isn't listed in checksums.sha256",
      "damaged: plugins/hello/manifest.json: it is listed in checksums.sha256 but isn't in the backup",
      'error: backup is damaged (3 entries)',
      'hint: check another copy of this backup, or an older backup, the same way.',
    ]);

    const json = await paperstack(['restore', '--check', copy, '--json'], setup.env);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.out[0] ?? '')).toEqual({
      ok: false,
      entries: 6,
      damaged: [
        {
          entry: 'ocr-languages/fin.traineddata',
          problem: "its SHA-256 doesn't match checksums.sha256",
        },
        { entry: 'plugins/hello/extra.js', problem: "it isn't listed in checksums.sha256" },
        {
          entry: 'plugins/hello/manifest.json',
          problem: "it is listed in checksums.sha256 but isn't in the backup",
        },
      ],
      missingFiles: [],
      canRestore: false,
    });
    expect(json.err).toEqual([
      JSON.stringify({ code: 'backup_damaged', detail: 'backup is damaged (3 entries)' }),
    ]);
  });

  it("names a manifest whose counts don't match what the backup holds, and a dump that doesn't open", async () => {
    const copy = changed('counts.tar', (top) => {
      editManifest(top, (manifest) => {
        (manifest.counts as Record<string, number>).versions = 3;
      });
      writeFileSync(join(top, 'database.dump'), 'PGDMP but nothing more');
      resum(top, 'database.dump');
    });

    const ran = await paperstack(['restore', '--check', copy], setup.env);

    expect(ran.code).toBe(1);
    expect(ran.err).toEqual([
      expect.stringMatching(/^damaged: database\.dump: it doesn't open as a database copy/),
      "damaged: manifest.json: its counts don't match what the backup holds (versions: 3 counted, 2 held)",
      'error: backup is damaged (2 entries)',
      'hint: check another copy of this backup, or an older backup, the same way.',
    ]);
  });

  it('says where a cut-off backup ends, with a hint, exit 1', async () => {
    const copy = join(copies, 'cut.tar');
    copyFileSync(goodPath, copy);
    // Cut inside the database copy, the second entry.
    truncateSync(copy, 4096);

    const ran = await paperstack(['restore', '--check', copy], setup.env);

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        'error: backup ends early after manifest.json; it is incomplete',
        'hint: copy the backup again from where you keep it, then check that copy.',
      ],
    });
    const json = await paperstack(['restore', '--check', copy, '--json'], setup.env);
    expect(JSON.parse(json.out[0] ?? '')).toMatchObject({ ok: false, canRestore: false });
    expect(json.err).toEqual([expect.stringContaining('"code":"backup_incomplete"')]);
  });

  it('reports a backup from a newer PaperStack as not restorable, naming the version to install', async () => {
    const copy = changed('newer.tar', (top) => {
      editManifest(top, (manifest) => {
        manifest.version = '9.9.0';
        manifest.newestCoreMigrationAt = '2999-01-01T00:00:00.000Z';
      });
    });

    const ran = await paperstack(['restore', '--check', copy], setup.env);

    expect(ran.code).toBe(1);
    expect(ran.out.at(-1)).toBe('Backup OK: 8 entries match their checksums.');
    expect(ran.err).toEqual([
      `error: this backup was made by PaperStack 9.9.0, newer than this one (${paperstackVersion}), so this one can't restore it`,
      'hint: install PaperStack 9.9.0 or newer to restore it.',
    ]);
    const json = await paperstack(['restore', '--check', copy, '--json'], setup.env);
    expect(JSON.parse(json.out[0] ?? '')).toMatchObject({ ok: true, canRestore: false });
    expect(json.err).toEqual([expect.stringContaining('"code":"backup_newer"')]);
  });

  it('reports a backup of an unknown format as not restorable', async () => {
    const copy = changed('format.tar', (top) => {
      editManifest(top, (manifest) => {
        manifest.format = 2;
        manifest.version = '2.0.0';
      });
    });

    const ran = await paperstack(['restore', '--check', copy], setup.env);

    expect(ran.code).toBe(1);
    expect(ran.err).toEqual([
      `error: this backup has format 2, which PaperStack ${paperstackVersion} doesn't know, so it can't restore it`,
      'hint: install PaperStack 2.0.0 or newer to restore it.',
    ]);
  });

  it('writes nothing and needs neither the api nor the database', async () => {
    const backupsBefore = picture(setup.backupsFolder);
    const storageBefore = picture(harness.storageFolder);
    const auditBefore = await readAuditLog(harness.url, harness.cookie);
    const elsewhere = { ...setup.env, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' };

    const ran = await paperstack(['restore', '--check', good], elsewhere);

    expect(ran.code).toBe(0);
    expect(picture(setup.backupsFolder)).toEqual(backupsBefore);
    expect(picture(harness.storageFolder)).toEqual(storageBefore);
    expect(await readAuditLog(harness.url, harness.cookie)).toEqual(auditBefore);
  });

  it('ends with 3 and names each file a backup carries on its missing-files list', async () => {
    const [row] = await harness.sql(
      `select storage_key from document_versions v join documents d on d.id = v.document_id where d.title = 'Lease'`,
    );
    await rm(join(harness.storageFolder, String(row?.storage_key)));
    expect((await paperstack(['backup'], setup.env)).code).toBe(3);
    const made = backupsIn(setup.backupsFolder).find((file) => file !== good) ?? '';

    const ran = await paperstack(['restore', '--check', made], setup.env);

    expect(ran.code).toBe(3);
    expect(ran.out.at(-1)).toBe('Backup OK: 7 entries match their checksums.');
    expect(ran.err).toEqual([
      'warning: the file of version 1 of "Lease" is missing',
      'warning: 1 file was missing or damaged when the backup was made; missing-files.json in the backup lists it.',
    ]);
    const json = await paperstack(['restore', '--check', made, '--json'], setup.env);
    expect(json.code).toBe(3);
    expect(JSON.parse(json.out[0] ?? '')).toMatchObject({
      ok: true,
      missingFiles: [expect.objectContaining({ kind: 'version', problem: 'missing' })],
    });
  });
});
