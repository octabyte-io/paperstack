import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { asCookie, getExport, listExports, readZip } from '../testing/exports.js';
import { errno } from '../testing/faulty-storage.js';
import { runCommand } from '../testing/fake-terminal.js';
import { callApi } from '../testing/folder-access.js';
import { testDoorSocket } from '../testing/test-api-env.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

// What `paperstack export` gives scripts (ADR 0150): where the ZIP goes (`--output`), `--json`,
// Ctrl+C, and its exit codes, against the real api and worker through the local-only door. Acme
// Docs has Sara Khan (Admin), who files Letters (holding Letter) and Scans (holding Broken scan,
// whose stored file is damaged on purpose, and Good scan).

const sara = 'sara@example.com';
const today = () => new Date().toISOString().slice(0, 10);
const zipName = (scope: string) => `PaperStack export - ${scope} - ${today()}.zip`;
const apiNotRunning =
  'the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …';

describe('paperstack export output choices, Ctrl+C and exit codes', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let apiStorage: WatchedStorage | undefined;
  let workerStorage: WatchedStorage;
  let saraCookie: string;
  let env: NodeJS.ProcessEnv;
  let backups: string;
  let elsewhere: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    harness = await startUploadHarness({
      makeStorage: (folder) => (apiStorage = new WatchedStorage(folder)),
    });
    workerStorage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({
      ...harness,
      storage: workerStorage,
      exportTimings: { firstRetryMs: 50 },
    });
    const saraPerson = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Sara Khan',
      email: sara,
    });
    saraCookie = await signIn(harness.url, saraPerson);
    const folder = async (name: string) => {
      const answer = await callApi(harness.url, saraCookie, 'POST', '/api/v1/folders', {
        name,
        parentId: null,
      });
      return (JSON.parse(answer.text) as { id: string }).id;
    };
    ids.letters = await folder('Letters');
    await harness.upload([filePart('Letter.pdf', realPdf(6001))], `?folder=${ids.letters}`);
    ids.scans = await folder('Scans');
    const broken = await harness.upload(
      [filePart('Broken scan.pdf', realPdf(6002))],
      `?folder=${ids.scans}`,
    );
    await harness.upload([filePart('Good scan.pdf', realPdf(6003))], `?folder=${ids.scans}`);
    const [version] = await harness.sql(
      'select storage_key from document_versions where document_id = $1',
      [String(broken.body.id)],
    );
    // The same size, other bytes: its SHA-256 no longer matches.
    const stored = join(harness.storageFolder, String(version?.storage_key));
    writeFileSync(stored, Buffer.alloc(statSync(stored).size, 7));
    backups = mkdtempSync(join(inject('storageFolders'), 'export-backups-'));
    elsewhere = mkdtempSync(join(inject('storageFolders'), 'export-elsewhere-'));
    env = { ...harness.commandEnv, BACKUPS_PATH: backups };
  });

  afterEach(() => {
    apiStorage?.unwatch();
    workerStorage.unwatch();
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const paperstack = (args: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['export', '--as', sara, ...args], env, setup);

  /** Sara's own exports, as her Exports list shows them, newest first. */
  const saraExports = async () =>
    (await listExports(harness.url, asCookie(saraCookie))).body.items as Record<string, unknown>[];

  /** The paths of the files in `zip`, below its top folder. */
  const filesIn = async (zip: Buffer) =>
    (await readZip(zip))
      .map(({ path }) => path.slice(path.indexOf('/') + 1))
      .filter((path) => path.startsWith('files/') && !path.endsWith('/'));

  it('saves the ZIP as the file --output names, as .partial until complete, mode 0600, replacing one already there', async () => {
    const file = join(elsewhere, 'letters.zip');
    writeFileSync(file, 'an older export');
    const paused = apiStorage?.pauseNextRead();
    const running = paperstack(['--folder', 'Letters', '--output', file]);
    await paused?.reached;
    expect(readdirSync(elsewhere).sort()).toEqual(['letters.zip', 'letters.zip.partial']);
    paused?.resume();
    const ran = await running;

    expect(ran).toEqual({
      code: 0,
      out: [
        expect.stringMatching(
          new RegExp(`^Export ready: ${file} \\(1 document, 0 left out, [\\d.]+ KB\\)$`),
        ),
      ],
      err: [],
    });
    expect(readdirSync(elsewhere)).toEqual(['letters.zip']);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await filesIn(readFileSync(file))).toEqual(['files/Letters/Letter.pdf']);
    expect(readdirSync(backups)).toEqual([]);
  });

  it('never replaces a ZIP of the same name in the backups folder: the next one is numbered', async () => {
    const first = await paperstack(['--folder', 'Letters']);
    const second = await paperstack(['--folder', 'Letters']);

    const numbered = zipName('Letters').replace(/\.zip$/, ' (2).zip');
    expect(first.out).toEqual([expect.stringContaining(join(backups, zipName('Letters')))]);
    expect(second.out).toEqual([expect.stringContaining(`${join(backups, numbered)} (`)]);
    expect(readdirSync(backups).sort()).toEqual([zipName('Letters'), numbered].sort());
  });

  it('sends the ZIP to standard output with --output -, its last line on the error output', async () => {
    const ran = await paperstack(['--folder', ids.letters ?? '', '--output', '-']);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([]);
    expect(ran.err).toEqual([
      expect.stringMatching(
        new RegExp(
          `^Export ready: sent to standard output as ${zipName('Letters')} \\(1 document, 0 left out, [\\d.]+ KB\\)$`,
        ),
      ),
    ]);
    expect(await filesIn(ran.outBytes ?? Buffer.alloc(0))).toEqual(['files/Letters/Letter.pdf']);
    expect(await saraExports()).toEqual([]);
  });

  it('prints only the api’s body for the export with --json', async () => {
    const ran = await paperstack(['--folder', 'Letters', '--keep', '--json']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out).toHaveLength(1);
    const printed = JSON.parse(ran.out[0] ?? '') as Record<string, unknown>;
    const stored = await getExport(harness.url, asCookie(saraCookie), String(printed.id));
    expect(printed).toEqual(stored.body);
    expect(printed).toMatchObject({ state: 'ready', documentCount: 1, leftOutCount: 0 });
  });

  it('gives each usage mistake its own error line and exit 2, starting nothing', async () => {
    const before = await saraExports();
    const folder = join(elsewhere, 'a-folder');
    mkdirSync(folder);
    const nowhere = join(elsewhere, 'no-such-folder', 'export.zip');
    const both = await paperstack(['--folder', 'Letters', '--output', '-', '--json']);

    expect(both).toEqual({
      code: 2,
      out: [],
      err: [
        JSON.stringify({
          code: 'wrong_usage',
          detail: "--output - and --json can't go together: standard output holds the ZIP.",
        }),
      ],
    });
    const mistakes: [string[], string][] = [
      [
        ['--folder', 'Letters', '--output'],
        '--output needs the file to save the ZIP as, or - for standard output.',
      ],
      [
        ['--folder', 'Letters', '--output', folder],
        `--output ${folder} is a folder: name the file to save the ZIP as.`,
      ],
      [
        ['--folder', 'Letters', '--output', nowhere],
        `--output's folder ${join(elsewhere, 'no-such-folder')} doesn't exist.`,
      ],
    ];
    for (const [args, line] of mistakes) {
      const ran = await paperstack(args);

      expect(ran.code).toBe(2);
      expect(ran.out).toEqual([]);
      expect(ran.err[0]).toBe(`error: ${line}`);
    }
    expect(await saraExports()).toEqual(before);
  });

  it('exits 3 when a file is missing or damaged, naming its document by title, into a file or to standard output', async () => {
    const saved = await paperstack(['--folder', 'Scans']);

    expect(saved.code).toBe(3);
    expect(saved.out).toEqual([
      expect.stringMatching(/^Export ready: .*Scans - .*\.zip \(1 document, 1 left out, /),
    ]);
    expect(saved.err).toEqual([
      'warning: "Broken scan" isn’t in the ZIP: its file is missing or damaged',
      'warning: Export incomplete: 1 file missing, damaged or deleted while it ran (left out.csv in the ZIP lists it).',
    ]);

    const sent = await paperstack(['--folder', 'Scans', '--output', '-']);

    expect(sent.code).toBe(3);
    expect(sent.err.slice(1)).toEqual(saved.err);
    expect(await filesIn(sent.outBytes ?? Buffer.alloc(0))).toEqual(['files/Scans/Good scan.pdf']);

    const json = await paperstack(['--folder', 'Scans', '--json']);

    // Standard output stays the export's JSON alone; the titles still go to the error output.
    expect(json.code).toBe(3);
    expect(JSON.parse(json.out.join('\n'))).toMatchObject({ state: 'ready', leftOutCount: 1 });
    expect(json.err).toEqual(saved.err);
  });

  it('exits 1 with one error line when the export fails', async () => {
    workerStorage.beforeDownload = () => Promise.reject(errno('ECONNREFUSED'));

    const ran = await paperstack(['--folder', 'Letters']);

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: ['error: the export failed: storage could not be reached.'],
    });
  });

  it('cancels the export on Ctrl+C while it builds', async () => {
    const paused = workerStorage.pauseNextRead();
    const ctrlC = new AbortController();
    const running = paperstack(['--folder', 'Letters'], { interrupt: ctrlC.signal });
    await paused.reached;
    ctrlC.abort();
    const ran = await running;
    paused.resume();

    expect(ran).toEqual({ code: 1, out: [], err: ['error: stopped; the export was cancelled.'] });
    const [cancelled] = await saraExports();
    expect(cancelled).toMatchObject({ state: 'cancelled', origin: 'command_line' });
  });

  it('deletes the .partial on Ctrl+C while it downloads, leaving the export ready', async () => {
    const before = readdirSync(backups);
    const paused = apiStorage?.pauseNextRead();
    const ctrlC = new AbortController();
    const running = paperstack(['--folder', 'Letters'], { interrupt: ctrlC.signal });
    await paused?.reached;
    ctrlC.abort();
    const ran = await running;
    paused?.resume();

    const [kept] = await saraExports();
    expect(kept).toMatchObject({ state: 'ready', origin: 'command_line' });
    const until = String(kept?.keepUntil);
    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        `error: stopped; the download was deleted. The export stays ready in the Exports list until ${until.slice(0, 10)} ${until.slice(11, 16)} UTC.`,
      ],
    });
    expect(readdirSync(backups)).toEqual(before);
  });

  it('refuses with api_not_running, as in the worker’s container, with the api stopped or under run --rm', async () => {
    const ran = await runCommand(['export', '--as', sara, '--folder', 'Letters'], {
      LOCAL_DOOR_SOCKET: testDoorSocket(),
      BACKUPS_PATH: backups,
    });

    expect(ran).toEqual({ code: 1, out: [], err: [`error: ${apiNotRunning}`] });
    expect(existsSync(join(backups, `${zipName('Letters')}.partial`))).toBe(false);
  });
});
