import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { putInTrash } from '../testing/documents.js';
import { asCookie, builtZip, type Caller, startExport } from '../testing/exports.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// `READ ME.txt` in an export (ADR 0131): plain text with CRLF line ends that explains the ZIP on
// its own: when, by whom and what was exported, what each file is, the counts, what was left out
// and why, and every name the name rule changed. The whole text is pinned by the golden export
// test; this one checks the parts that test masks or doesn't hold.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Today, as the top folder's name ends. */
const today = () => new Date().toISOString().slice(0, 10);

/** `iso` as the read-me writes a moment: `2026-11-07 14:03:12 UTC`. */
const asWritten = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

describe('READ ME.txt in an export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: Caller;
  let clients = '';

  /**
   * Clients, as Ann (the Owner) files it: `a:b?` holding Invoice, invoice and CON, whose names
   * clash or can't be used on Windows; Read only, where Ali may only view, holding Old ledger;
   * Lease, in the trash; and, hidden from Ali, the limited folder `Back room?` holding Plans, and
   * the limited document `Secret: offer?`, both with names the name rule would change.
   */
  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
    const aliPerson = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    ali = asCookie(await signIn(harness.url, aliPerson));
    const call = async (method: string, path: string, body?: object) =>
      JSON.parse((await callApi(harness.url, harness.cookie, method, path, body)).text) as Record<
        string,
        unknown
      >;
    const folder = async (name: string, parentId: string | null) =>
      String((await call('POST', '/api/v1/folders', { name, parentId })).id);
    const upload = async (title: string, folderId: string) =>
      String(
        (
          await harness.upload(
            [filePart(`${title}.txt`, `${title} words`, 'text/plain')],
            `?folder=${folderId}`,
          )
        ).body.id,
      );
    clients = await folder('Clients', null);
    const odd = await folder('a:b?', clients);
    const readOnly = await folder('Read only', clients);
    await upload('Invoice', odd);
    await upload('invoice', odd);
    await upload('CON', odd);
    await upload('Old ledger', readOnly);
    const lease = await upload('Lease', clients);
    await putInTrash(harness.databaseUrl, [lease], harness.owner, '2026-10-01');
    await limitFolder(harness.url, harness.cookie, readOnly, [aliPerson.userId], 'view');
    const backRoom = await folder('Back room?', clients);
    await upload('Plans', backRoom);
    await limitFolder(harness.url, harness.cookie, backRoom, []);
    const secret = await upload('Secret: offer?', clients);
    await limitDocument(harness.url, harness.cookie, secret, []);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Ali's export of Clients with `versions`: the export, and its `READ ME.txt`. */
  async function exported(versions: 'all' | 'current') {
    const started = await startExport(harness.url, ali, {
      scope: 'folder',
      folderId: clients,
      versions,
    });
    const { built, entries } = await builtZip(harness.url, ali, String(started.body.id));
    const top = `PaperStack export - Clients - ${today()}`;
    const textOf = (name: string) =>
      entries.find(({ path }) => path === `${top}/${name}`)?.bytes.toString('utf8') ?? '';
    return { built, entries, readMe: textOf('READ ME.txt'), textOf };
  }

  it('ends every line with CRLF and says when, by whom and what was exported, as of when', async () => {
    const { built, readMe } = await exported('all');

    expect(readMe).not.toBe('');
    expect(readMe.endsWith('\r\n')).toBe(true);
    expect(readMe.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    const lines = readMe.split('\r\n');
    expect(lines).toContain('Format version: 1');
    expect(lines).toContain(
      `Exported by Ali Khan (ali@example.com) on ${asWritten(built.createdAt)}.`,
    );
    expect(lines).toContain('What: the folder "Clients", with every folder inside it.');
    expect(lines).toContain('Versions: all versions of each document.');
    expect(lines).toContain(
      `As of ${asWritten(String(built.asOf))}: changes made in PaperStack after that moment are not in it.`,
    );
    expect(lines).toContain('Documents in files/: 3');
    expect(lines).toContain('Left out: 1 (listed in left out.csv)');
  });

  it('names the version choice of a "Current version only" export', async () => {
    const { readMe } = await exported('current');

    expect(readMe.split('\r\n')).toContain('Versions: only the current version of each document.');
  });

  it('lists each folder and document whose name in the ZIP is cleaned or numbered', async () => {
    const { readMe } = await exported('all');
    const lines = readMe.split('\r\n');
    const changed = lines.slice(lines.indexOf('Changed names'));

    expect(changed).toContain('- Folder "a:b?" in files/Clients/ is named "a-b-".');
    expect(changed).toContain(
      '- Document "invoice" in files/Clients/a-b-/ is named "invoice (2).txt".',
    );
    expect(changed).toContain('- Document "CON" in files/Clients/a-b-/ is named "_CON.txt".');
    expect(changed.join('\n')).not.toContain('"Invoice"');
  });

  it('never names a limited folder or document hidden from the person, nor counts it', async () => {
    const { entries, readMe, textOf } = await exported('all');
    const metadata = ['READ ME.txt', 'documents.csv', 'export.json', 'left out.csv'].map(textOf);

    expect(readMe.split('\r\n')).toContain('Left out: 1 (listed in left out.csv)');
    for (const words of [...metadata, ...entries.map(({ path }) => path)]) {
      for (const hidden of ['Back room', 'Plans', 'Secret']) expect(words).not.toContain(hidden);
    }
  });
});
