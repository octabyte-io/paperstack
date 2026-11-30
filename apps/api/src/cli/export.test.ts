import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { readAuditLog } from '../testing/audit.js';
import { runCommand } from '../testing/fake-terminal.js';
import { asCookie, getExport, listExports, readZip } from '../testing/exports.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

// `paperstack export` against the real api and worker, through the api's local-only door, saving
// into a backups folder of its own. Acme Docs has Ann Lee (Owner), Sara Khan (Admin) and Mo Diaz
// (Member). Ann files Clients, holding Acme with Contract (2 versions), and Invoice at the top;
// she also keeps a Projects folder limited to nobody, beside the Projects Mo made, so the Owner
// and Admins see two folders named Projects.

const sara = 'sara@example.com';
const mo = 'mo@example.com';
const today = () => new Date().toISOString().slice(0, 10);
const zipName = (scope: string) => `PaperStack export - ${scope} - ${today()}.zip`;

describe('paperstack export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let storage: WatchedStorage | undefined;
  let saraCookie: string;
  let env: NodeJS.ProcessEnv;
  let backups: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    harness = await startUploadHarness({
      makeStorage: (folder) => (storage = new WatchedStorage(folder)),
    });
    worker = await startTestWorker(harness);
    const saraPerson = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Sara Khan',
      email: sara,
    });
    const moPerson = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    saraCookie = await signIn(harness.url, saraPerson);
    const moCookie = await signIn(harness.url, moPerson);
    const folder = async (cookie: string, name: string, parentId: string | null = null) => {
      const answer = await callApi(harness.url, cookie, 'POST', '/api/v1/folders', {
        name,
        parentId,
      });
      if (answer.status !== 201) throw new Error(`Making ${name} answered ${answer.text}`);
      return (JSON.parse(answer.text) as { id: string }).id;
    };
    ids.clients = await folder(harness.cookie, 'Clients');
    ids.acme = await folder(harness.cookie, 'Acme', ids.clients);
    const contract = await harness.upload(
      [filePart('Contract.pdf', realPdf(2001))],
      `?folder=${ids.acme}`,
    );
    await harness.addVersion(String(contract.body.id), [filePart('Contract.pdf', realPdf(2002))]);
    await harness.upload([filePart('Invoice.pdf', realPdf(2003))]);
    ids.annProjects = await folder(harness.cookie, 'Projects');
    await limitFolder(harness.url, harness.cookie, ids.annProjects, []);
    ids.moProjects = await folder(moCookie, 'Projects');
    backups = mkdtempSync(join(inject('storageFolders'), 'export-backups-'));
    env = { ...harness.commandEnv, BACKUPS_PATH: backups };
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const paperstack = (args: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['export', ...args], env, setup);

  /** The paths in the ZIP saved as `name` in the backups folder. */
  const pathsIn = async (name: string) =>
    (await readZip(readFileSync(join(backups, name)))).map(({ path }) => path);

  /** Sara's own exports, as her Exports list shows them. */
  const saraExports = async () =>
    (await listExports(harness.url, asCookie(saraCookie))).body.items as Record<string, unknown>[];

  it('saves a folder named by its path into the backups folder, as .partial until complete, then mode 0600, and deletes the stored copy', async () => {
    const name = zipName('Acme');
    const paused = storage?.pauseNextRead();
    const running = paperstack(['--as', sara, '--folder', 'clients/Acme']);
    await paused?.reached;
    // The api is about to send the ZIP: only the unfinished file is there.
    expect(readdirSync(backups)).toEqual([`${name}.partial`]);
    paused?.resume();
    const ran = await running;

    expect(ran).toEqual({
      code: 0,
      out: [
        expect.stringMatching(
          new RegExp(
            `^Export ready: ${join(backups, name)} \\(1 document, 0 left out, [\\d.]+ KB\\)$`,
          ),
        ),
      ],
      err: [],
    });
    expect(readdirSync(backups)).toEqual([name]);
    expect(statSync(join(backups, name)).mode & 0o777).toBe(0o600);
    const top = `PaperStack export - Acme - ${today()}`;
    expect(await pathsIn(name)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Acme/`,
      `${top}/text/`,
      `${top}/text/Acme/`,
      `${top}/files/Acme/Contract.pdf`,
      `${top}/files/Acme/Contract (version 1).pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    // Without --keep the stored copy is gone, an ordinary export.deleted.
    expect(await saraExports()).toEqual([]);
    const entries = await readAuditLog(harness.url, harness.cookie, 'activity=export.deleted');
    expect(entries).toHaveLength(1);
  });

  it('marks every audit entry as from the command line, done by the person --as names', async () => {
    const entries = (await readAuditLog(harness.url, harness.cookie)).filter(({ activity }) =>
      activity.startsWith('export.'),
    );

    expect(entries.map(({ activity }) => activity)).toEqual([
      'export.deleted',
      'export.downloaded',
      'export.started',
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        doer: { kind: 'person', email: sara },
        fromCommandLine: true,
        ip: null,
        userAgent: null,
      });
    }
  });

  it('saves a folder named by its id with --current-only, and keeps the stored copy ready with --keep, from the command line', async () => {
    const name = zipName('Clients');
    const ran = await paperstack([
      '--as',
      sara,
      '--folder',
      ids.clients ?? '',
      '--current-only',
      '--keep',
    ]);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([
      expect.stringMatching(
        new RegExp(`^Export ready: ${join(backups, name)} \\(1 document, 0 left out, `),
      ),
    ]);
    const top = `PaperStack export - Clients - ${today()}`;
    expect((await pathsIn(name)).filter((path) => path.includes('/files/'))).toEqual([
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Acme/`,
      `${top}/files/Clients/Acme/Contract.pdf`,
    ]);
    const [kept] = await saraExports();
    expect(kept).toMatchObject({ state: 'ready', origin: 'command_line', versions: 'current' });
    expect((await getExport(harness.url, asCookie(saraCookie), String(kept?.id))).status).toBe(200);
  });

  it('saves the whole organization for an Admin', async () => {
    const name = zipName('Acme Docs');
    const ran = await paperstack(['--as', sara, '--organization']);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([
      expect.stringMatching(
        new RegExp(`^Export ready: ${join(backups, name)} \\(2 documents, 0 left out, `),
      ),
    ]);
    const top = `PaperStack export - Acme Docs - ${today()}`;
    expect((await pathsIn(name)).filter((path) => path.includes('/files/'))).toEqual([
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Acme/`,
      `${top}/files/Projects/`,
      `${top}/files/Projects (2)/`,
      `${top}/files/Clients/Acme/Contract.pdf`,
      `${top}/files/Clients/Acme/Contract (version 1).pdf`,
      `${top}/files/Invoice.pdf`,
    ]);
  });

  it('refuses a path two folders the person sees have, listing both ids, and starts nothing', async () => {
    const before = await saraExports();
    const ran = await paperstack(['--as', sara, '--folder', 'Projects']);

    const both = [ids.annProjects, ids.moProjects].sort();
    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        `error: 2 folders you can see have the path Projects: ${both.join(', ')}. Name the one to export by its id.`,
      ],
    });
    expect(await saraExports()).toEqual(before);
  });

  it('reads the path as the person sees the folders: Mo sees one Projects', async () => {
    const ran = await paperstack(['--as', mo, '--folder', '/Projects/']);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual([
      expect.stringMatching(/^Export ready: .*Projects - .*\.zip \(0 documents, 0 left out, /),
    ]);
  });

  it('refuses a path no folder the person sees has, with the web’s code', async () => {
    const ran = await paperstack(['--as', mo, '--folder', 'Clients/Nowhere', '--json']);

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        JSON.stringify({
          code: 'folder_not_found',
          detail: 'No folder you can see has the path Clients/Nowhere.',
        }),
      ],
    });
  });

  it('refuses --organization for a Member with the web’s one error line', async () => {
    const ran = await paperstack(['--as', mo, '--organization']);

    expect(ran).toEqual({ code: 1, out: [], err: ["error: Your role doesn't allow this."] });
  });

  it('needs exactly one of --organization and --folder', async () => {
    for (const args of [
      ['--as', sara],
      ['--as', sara, '--organization', '--folder', 'Clients'],
    ]) {
      const ran = await paperstack(args);

      expect(ran).toEqual({
        code: 2,
        out: [],
        err: [
          'error: Say what to export with --organization or --folder <path or id>, one of them.',
          'Run `paperstack export --help` to see how to use it.',
        ],
      });
    }
  });

  it('refuses a backups folder the api can not write, naming the uid it runs as, and starts nothing', async () => {
    const notAFolder = join(backups, '..', `${String(Date.now())}-not-a-folder`);
    writeFileSync(notAFolder, '');
    const uid = String(process.getuid?.());
    const before = await saraExports();

    const ran = await runCommand(['export', '--as', sara, '--organization'], {
      ...env,
      BACKUPS_PATH: notAFolder,
    });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        `error: the api can't write the backups folder ${notAFolder} (it runs as uid ${uid})`,
        `hint: make that folder belong to uid ${uid} on the server (sudo chown -R ${uid}:${uid} on it), then run the export again.`,
      ],
    });
    expect(await saraExports()).toEqual(before);
  });

  it('shows one updating progress line at a terminal only', async () => {
    const atTerminal = await paperstack(['--as', mo, '--folder', ids.moProjects ?? ''], {
      attached: true,
    });

    expect(atTerminal.code).toBe(0);
    expect(atTerminal.err[0]).toBe('Waiting to start');
    expect(atTerminal.err.at(-1)).toMatch(/^Downloading… [\d.]+ of [\d.]+ (bytes|KB)$/);
    expect(atTerminal.err.every((line) => /^(Waiting|Building|Downloading)/.test(line))).toBe(true);
  });
});
