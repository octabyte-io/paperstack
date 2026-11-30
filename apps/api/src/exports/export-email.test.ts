import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { readAuditLog } from '../testing/audit.js';
import { asCookie, startFolderExport, waitForExport } from '../testing/exports.js';
import { runCommand } from '../testing/fake-terminal.js';
import { errno } from '../testing/faulty-storage.js';
import { callApi } from '../testing/folder-access.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { mailEnv } from '../testing/password-resets.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { TestClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, type Person, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** The moment every export here is started and built at: the api's and the worker's clock. */
const now = new Date('2026-11-04T09:12:00.000Z');

// Ali Khan, a Member of Acme Docs, exports the Clients folder and leaves. When the export is ready,
// or has failed, PaperStack emails him a link to his Exports page, never to the file; there is no
// email while email isn't set up, nor for an export started on the server's command line.
describe('the email when an export is ready or failed', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let mailpit: TestMailpit;
  let url: string;
  let ali: Person & { cookie: string };
  let clients: string;
  const logger = new RecordingLogger();
  const backups = mkdtempSync(join(inject('storageFolders'), 'export-email-backups-'));

  beforeAll(async () => {
    const clock = new TestClock();
    clock.set(now);
    [harness, mailpit] = await Promise.all([
      startUploadHarness({ clock, logger }),
      startTestMailpit(),
    ]);
    url = harness.url;
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({
      ...harness,
      storage,
      clock,
      exportTimings: { firstRetryMs: 50 },
      // In one process the last app started logs every line: the api's land here too.
      logger,
    });
    const folder = await callApi(url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Clients',
      parentId: null,
    });
    clients = (JSON.parse(folder.text) as { id: string }).id;
    await harness.upload([filePart('Invoice.pdf', realPdf(3001))], `?folder=${clients}`);
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    ali = { ...person, cookie: await signIn(url, person) };
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
    await mailpit.stop();
  });

  /** Ali's export of Clients, waited for until it is over; answers its id. */
  async function exportClients(): Promise<string> {
    const started = await startFolderExport(url, asCookie(ali.cookie), clients);
    const id = String(started.body.id);
    await waitForExport(url, asCookie(ali.cookie), id);
    return id;
  }

  /** The newest email to Ali whose text holds `words`, waiting (up to 10 s) for it to come. */
  const emailToAli = (words: string) =>
    vi.waitFor(
      async () => {
        const email = await mailpit.latestTo(ali.email);
        if (!email?.Text.includes(words)) throw new Error(`No email to Ali saying "${words}" yet`);
        return email;
      },
      { timeout: 10_000, interval: 100 },
    );

  /** Waits (up to 10 s) until the api has dealt with export `id` without an email, for `why`. */
  const toldWithoutEmail = (id: string, why: string) =>
    vi.waitFor(
      () => {
        const line = `Export ${id} is ready: no email, ${why}`;
        if (!logger.from('Exports').some(({ message }) => message === line))
          throw new Error(`Export ${id} not dealt with yet`);
      },
      { timeout: 10_000, interval: 100 },
    );

  // First: the harness's api starts with email off.
  it('sends nothing while email is not set up, nor once it is set up later', async () => {
    await toldWithoutEmail(await exportClients(), 'email is not set up');
    ({ url } = await harness.restartApi(mailEnv(mailpit)));
    // The next export's email shows email now works.
    await exportClients();
    await emailToAli('is ready');

    expect(await mailpit.countTo(ali.email)).toBe(1);
  });

  it('emails the starter once when the export is ready, with its keep-until date and a link to the Exports page', async () => {
    await mailpit.clear();

    await exportClients();
    const email = await emailToAli('is ready');

    expect(email.From).toEqual({ Name: 'Acme Docs', Address: 'paperstack@example.com' });
    expect(email.Subject).toBe('Your export of "Clients" is ready');
    expect(email.Text).toContain('Your export of "Clients" is ready to download.');
    expect(email.Text).toContain('It is kept until 11 November 2026, 09:12 UTC, then deleted.');
    expect(email.Text).toContain('Open your exports:\nhttps://docs.example.com/exports\n');
    expect(email.Text).not.toContain('/download');
    expect(email.HTML).toContain('href="https://docs.example.com/exports"');
    expect(await mailpit.countTo(ali.email)).toBe(1);
  });

  it('emails the starter once when the export failed, with the problem and the same link', async () => {
    await mailpit.clear();
    // Every try's ZIP is stored, then storage says it is full.
    storage.afterUpload = (key) =>
      key.startsWith('exports/') ? Promise.reject(errno('ENOSPC')) : Promise.resolve();

    try {
      await exportClients();
    } finally {
      storage.unwatch();
    }
    const email = await emailToAli('failed');

    expect(email.Subject).toBe('Your export of "Clients" failed');
    expect(email.Text).toContain('Your export of "Clients" failed: storage is full.');
    expect(email.Text).toContain('Start a new export to try again.');
    expect(email.Text).toContain('Open your exports:\nhttps://docs.example.com/exports\n');
    expect(await mailpit.countTo(ali.email)).toBe(1);
  });

  it('sends nothing for an export started on the command line', async () => {
    await mailpit.clear();
    const ran = await runCommand(['export', '--as', ali.email, '--folder', 'Clients'], {
      ...harness.commandEnv,
      BACKUPS_PATH: backups,
    });
    expect(ran.code).toBe(0);
    const [started] = await readAuditLog(url, harness.cookie, 'activity=export.started');
    const id = String(started?.details.export);
    await toldWithoutEmail(id, 'started on the command line');
    // The next export's email is sent after anything the earlier one would have had.
    await exportClients();
    await emailToAli('is ready');

    expect(await mailpit.countTo(ali.email)).toBe(1);
  });
});
