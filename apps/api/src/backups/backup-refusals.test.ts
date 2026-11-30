import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backupSetup, backupsIn, putFile, readBackup } from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { FaultyStorage } from '../testing/faulty-storage.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

/** A size as the command prints it. */
const size = String.raw`\d+(\.\d)? (bytes|KB|MB|GB)`;

describe('paperstack backup streaming, refusing and stopping', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let setup: ReturnType<typeof backupSetup>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql('update organizations set logo_id = null');
    setup = backupSetup(harness.databaseUrl, harness.storageFolder);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads two PDFs, one with a thumbnail of `thumbnailBytes`, and a plugin file. */
  async function fill(thumbnailBytes = 100) {
    for (const [name, bytes] of [
      ['Lease.pdf', 2000],
      ['Invoice.pdf', 1000],
    ] as const) {
      const answer = await harness.upload([filePart(name, realPdf(bytes), 'application/pdf')]);
      expect(answer.status).toBe(201);
    }
    const [row] = await harness.sql('select storage_key from document_versions limit 1');
    const key = String(row?.storage_key);
    putFile(harness.storageFolder, `${key}-thumbnail`, Buffer.alloc(thumbnailBytes, 7));
    await harness.sql(
      `update document_versions set thumbnail_key = storage_key || '-thumbnail' where storage_key = $1`,
      [key],
    );
    putFile(setup.pluginsFolder, 'hello/manifest.json', '{"name":"hello"}');
  }

  /** The entries of a backup with its top folder's name taken out. */
  const layoutOf = (entries: string[]) =>
    entries.map((entry) => entry.slice(entries[0]?.length ?? 0));

  it('streams the same tar to stdout with --output -, nothing else on stdout and no file left', async () => {
    await fill();
    const toFile = await paperstack(['backup'], setup.env);
    expect(toFile.code).toBe(0);
    const [file = ''] = backupsIn(setup.backupsFolder);
    const fromFile = readBackup(join(setup.backupsFolder, file));

    const ran = await paperstack(['backup', '--output', '-'], setup.env);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([]);
    expect(ran.err).toEqual([
      expect.stringMatching(
        new RegExp(`^Backup sent to standard output: paperstack-backup-.*\\.tar \\(${size}\\)\\.$`),
      ),
    ]);
    expect(backupsIn(setup.backupsFolder)).toEqual([file]);
    const streamed = join(setup.backupsFolder, '..', 'streamed.tar');
    writeFileSync(streamed, ran.outBytes ?? Buffer.alloc(0));
    const fromStdout = readBackup(streamed);
    expect(layoutOf(fromStdout.entries)).toEqual(layoutOf(fromFile.entries));
    expect(fromStdout.text('plugins/hello/manifest.json')).toBe('{"name":"hello"}');
  });

  it('refuses --output - with --json, and --output with anything but -, as wrong usage', async () => {
    expect(await paperstack(['backup', '--output', '-', '--json'], setup.env)).toEqual({
      code: 2,
      out: [],
      err: [
        JSON.stringify({
          code: 'wrong_usage',
          detail: "--output - and --json can't go together: standard output holds the backup.",
        }),
      ],
    });
    expect(await paperstack(['backup', '--output', 'backup.tar'], setup.env)).toEqual({
      code: 2,
      out: [],
      err: [
        'error: --output takes only -, for standard output.',
        'Run `paperstack backup --help` to see how to use it.',
      ],
    });
    expect(existsSync(setup.backupsFolder)).toBe(false);
  });

  it('refuses with no_room when the backups folder has less room than the size estimate', async () => {
    await fill();

    const ran = await paperstack(['backup'], setup.env, { backupsRoom: 1000 });

    expect(ran.code).toBe(1);
    expect(ran.out).toEqual([]);
    expect(ran.err).toEqual([
      expect.stringMatching(
        new RegExp(
          `^error: the backups folder ${setup.backupsFolder} has 1000 bytes free, too little for this backup \\(about ${size}\\)$`,
        ),
      ),
      'hint: free up room on its disk, or send the backup elsewhere with --output -, then run the backup again.',
    ]);
    expect(backupsIn(setup.backupsFolder)).toEqual([]);
  });

  it('skips the room check with --output -', async () => {
    await fill();

    const ran = await paperstack(['backup', '--output', '-'], setup.env, { backupsRoom: 1000 });

    expect(ran.code).toBe(0);
    expect(existsSync(setup.backupsFolder)).toBe(false);
  });

  it('streams with --output - though the backups folder is not writable, writing nothing there', async () => {
    await fill();
    const notAFolder = join(setup.backupsFolder, '..', 'backups-file');
    writeFileSync(notAFolder, '');

    const ran = await paperstack(['backup', '--output', '-'], {
      ...setup.env,
      BACKUPS_PATH: notAFolder,
    });

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([expect.stringMatching(/^Backup sent to standard output: /)]);
    const streamed = join(setup.backupsFolder, '..', 'streamed-unwritable.tar');
    writeFileSync(streamed, ran.outBytes ?? Buffer.alloc(0));
    expect(readBackup(streamed).entries.some((entry) => entry.endsWith('/database.dump'))).toBe(
      true,
    );
    expect(existsSync(setup.backupsFolder)).toBe(false);
  });

  it('deletes the .partial and exits 1 when the disk fills partway', async () => {
    // The thumbnail's bytes aren't known to the database, so the estimate leaves them out.
    await fill(4 * 1024 * 1024);

    const ran = await paperstack(['backup'], setup.env, { backupsRoom: 2 * 1024 * 1024 });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        `error: the backups folder ${setup.backupsFolder} ran out of room while the backup was written; no backup written`,
        'hint: free up room on its disk, then run the backup again.',
      ],
    });
    expect(backupsIn(setup.backupsFolder)).toEqual([]);
  });

  it('stops with storage_unreachable when storage fails mid-backup, deleting the .partial', async () => {
    await fill();
    const storage = new FaultyStorage(harness.storageFolder);
    storage.downloadFailure = new Error('connect ECONNREFUSED 10.0.0.9:3900');

    const ran = await paperstack(['backup'], setup.env, { storage });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        "error: the storage couldn't be reached while its files were copied (connect ECONNREFUSED 10.0.0.9:3900); no backup written",
        'hint: check that the storage is up and the api reaches it, then run the backup again.',
      ],
    });
    expect(backupsIn(setup.backupsFolder)).toEqual([]);
  });

  it('stops on Ctrl+C, deleting the .partial: "stopped; no backup written"', async () => {
    await fill();
    const storage = new WatchedStorage(harness.storageFolder);
    const pause = storage.pauseNextRead();
    const ctrlC = new AbortController();

    const running = paperstack(['backup'], setup.env, { storage, interrupt: ctrlC.signal });
    await pause.reached;
    expect(backupsIn(setup.backupsFolder)).toEqual(
      expect.arrayContaining([expect.stringMatching(/\.tar\.partial$/)]),
    );
    ctrlC.abort();
    const ran = await running;
    pause.resume();

    expect(ran).toEqual({ code: 1, out: [], err: ['error: stopped; no backup written'] });
    expect(backupsIn(setup.backupsFolder)).toEqual([]);
  });

  it('refuses with folder_not_writable when the api can not write the backups folder', async () => {
    const notAFolder = join(setup.backupsFolder, '..', 'backups-file');
    writeFileSync(notAFolder, '');
    const uid = String(process.getuid?.());

    const ran = await paperstack(['backup'], { ...setup.env, BACKUPS_PATH: notAFolder });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        `error: the api can't write the backups folder ${notAFolder} (it runs as uid ${uid})`,
        `hint: make that folder belong to uid ${uid} on the server (sudo chown -R ${uid}:${uid} on it), then run the backup again.`,
      ],
    });
  });

  it('shows live progress per step on the error output at a terminal only, and none under --json', async () => {
    await fill();

    const atTerminal = await paperstack(['backup'], setup.env, { attached: true });

    expect(atTerminal.code).toBe(0);
    const lines = atTerminal.err;
    const at = (pattern: string) => lines.findIndex((line) => new RegExp(pattern).test(line));
    expect(at(`^Copying the database: ${size}$`)).toBeGreaterThanOrEqual(0);
    expect(at(`^Copied the database: ${size} in \\d+\\.\\d s$`)).toBeGreaterThan(
      at('^Copying the database'),
    );
    expect(at(`^Backup size: about ${size}; the backups folder has ${size} free\\.$`)).toBe(
      at('^Copied the database') + 1,
    );
    expect(at(`^Copying stored files: 0 of 3 files, 0 bytes$`)).toBeGreaterThan(at('^Backup size'));
    expect(at(`^Copied stored files: 3 files, ${size} in \\d+\\.\\d s$`)).toBeGreaterThan(
      at('^Copying stored files'),
    );
    expect(
      at(`^Copied the plugins and OCR languages folders: 1 file, ${size} in \\d+\\.\\d s$`),
    ).toBe(lines.length - 1);
    expect(atTerminal.out).toEqual([expect.stringMatching(/^Backup made: /)]);

    expect((await paperstack(['backup'], setup.env)).err).toEqual([]);
    expect((await paperstack(['backup', '--json'], setup.env, { attached: true })).err).toEqual([]);
  });
});
