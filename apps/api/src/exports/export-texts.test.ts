import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../database/database.js';
import { SightService } from '../sight/sight.service.js';
import type { RunningWorker } from '../start-worker.js';
import { bearer } from '../testing/access-tokens.js';
import { asCookie, builtZip, type Caller, startExport } from '../testing/exports.js';
import { putFailedFileText, putFileText } from '../testing/file-texts.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText } from '../testing/plugin-texts.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { readExportPicture } from './export-picture.js';

// The words of each exported version under `text/` (ADR 0131): its file text and each plugin text
// as UTF-8 files beside where its file sits in `files/`, none for a version with no words.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Today, as the top folder's name ends. */
const today = () => new Date().toISOString().slice(0, 10);

/** A version's words as the api answers them. */
interface TextAnswer {
  state: string;
  text: string;
  pluginTexts: { plugin: string; text: string }[];
}

describe('the words of each version in an export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: Caller;
  let ocr: string;
  /** The documents, by title. */
  const ids: Record<string, string> = {};

  /** Version `number` of document `id`'s words, as the Owner reads them through the api. */
  const textOf = async (id: string, number: number): Promise<TextAnswer> => {
    const answer = await callApi(
      harness.url,
      harness.cookie,
      'GET',
      `/api/v1/documents/${id}/versions/${String(number)}/text`,
    );
    return JSON.parse(answer.text) as TextAnswer;
  };

  /** Waits until the worker has read version `number` of document `id`'s file. */
  const readByWorker = async (id: string, number: number) => {
    for (let tries = 0; tries < 300; tries++) {
      if ((await textOf(id, number)).state !== 'not_read_yet') return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Version ${String(number)} of ${id} was not read within 30 seconds.`);
  };

  /** The id of version `number` of document `id`. */
  const versionId = async (id: string, number: number) => {
    const [row] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = $2',
      [id, number],
    );
    return String(row?.id);
  };

  /** Uploads a plain text file holding `words` as `title` into `folderId`, its words read. */
  const upload = async (title: string, folderId: string, words: string) => {
    const answer = await harness.upload(
      [filePart(`${title}.txt`, words, 'text/plain')],
      `?folder=${folderId}`,
    );
    const id = String(answer.body.id);
    ids[title] = id;
    await readByWorker(id, 1);
    return id;
  };

  /** Forgets the worker read document `id`'s file, as if it never had; answers its version's id. */
  const forgetFileText = async (id: string) => {
    const version = await versionId(id, 1);
    await queryTestDatabase(
      harness.databaseUrl,
      "delete from document_version_texts where version_id = $1 and source = 'file'",
      [version],
    );
    return version;
  };

  /** Hands in `words` as OCR's plugin text for version `number` of document `id`. */
  const putOcrText = async (id: string, words: string, number = 1) => {
    const answer = await handInText(harness.url, id, words, {
      number: String(number),
      headers: bearer(ocr),
    });
    expect(answer.status).toBe(200);
  };

  /**
   * Clients, as Ann (the Owner) files it: Lease with 2 versions, each with file text and OCR text;
   * Photo with OCR text only, its file not read yet; Blank read with no words; Broken that could
   * not be read; and Read only, where Ali may only view, holding Old ledger with file text.
   */
  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
    const { organizationId } = harness.owner;
    const aliPerson = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    ali = asCookie(await signIn(harness.url, aliPerson));
    ocr = await addPluginToken(harness, { name: 'ocr', scopes: ['documents:write'] });
    const folder = async (name: string, parentId: string | null) => {
      const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
        name,
        parentId,
      });
      return (JSON.parse(answer.text) as { id: string }).id;
    };
    const clients = await folder('Clients', null);
    const readOnly = await folder('Read only', clients);

    const lease = await upload('Lease', clients, 'Lease for the harbour office, Zürich – 2026');
    await harness.addVersion(lease, [
      filePart('lease-2.txt', 'Lease renewed: café on the quay 😀', 'text/plain'),
    ]);
    await readByWorker(lease, 2);
    await putOcrText(lease, 'HARBOUR OFFICE stamp', 1);
    await putOcrText(lease, 'RENEWED stamp ✓', 2);
    const photo = await upload('Photo', clients, 'soon gone');
    await forgetFileText(photo);
    await putOcrText(photo, 'Receipt 4.50 EUR');
    const blank = await upload('Blank', clients, 'for now');
    await putFileText(harness.databaseUrl, await forgetFileText(blank), '');
    const broken = await upload('Broken', clients, 'not for long');
    await putFailedFileText(harness.databaseUrl, await forgetFileText(broken));
    await upload('Old ledger', readOnly, 'Ledger of 1999');

    await limitFolder(harness.url, harness.cookie, readOnly, [aliPerson.userId], 'view');
    ids.clients = clients;
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  it('writes each version’s file text and plugin text under text/ beside its file, as the api holds them', async () => {
    const started = await startExport(harness.url, ali, {
      scope: 'folder',
      folderId: ids.clients,
      versions: 'all',
    });
    const { built, entries } = await builtZip(harness.url, ali, String(started.body.id));
    const top = `PaperStack export - Clients - ${today()}`;
    const lease = String(ids.Lease);
    const photo = String(ids.Photo);
    const [current, older, photoText] = [
      await textOf(lease, 2),
      await textOf(lease, 1),
      await textOf(photo, 1),
    ];

    expect(built).toMatchObject({ state: 'ready', documentCount: 4, leftOutCount: 1 });
    expect(entries.map(({ path }) => path)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Read only/`,
      `${top}/text/`,
      `${top}/text/Clients/`,
      `${top}/text/Clients/Read only/`,
      `${top}/files/Clients/Lease.txt`,
      `${top}/text/Clients/Lease.txt - file text.txt`,
      `${top}/text/Clients/Lease.txt - ocr.txt`,
      `${top}/files/Clients/Lease (version 1).txt`,
      `${top}/text/Clients/Lease (version 1).txt - file text.txt`,
      `${top}/text/Clients/Lease (version 1).txt - ocr.txt`,
      `${top}/files/Clients/Photo.txt`,
      `${top}/text/Clients/Photo.txt - ocr.txt`,
      `${top}/files/Clients/Blank.txt`,
      `${top}/files/Clients/Broken.txt`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    const written = new Map(entries.map(({ path, bytes }) => [path, bytes]));
    const inText = (name: string) => written.get(`${top}/text/Clients/${name}`);
    expect(inText('Lease.txt - file text.txt')).toEqual(Buffer.from(current.text, 'utf8'));
    expect(inText('Lease.txt - ocr.txt')).toEqual(
      Buffer.from(current.pluginTexts[0]?.text ?? '?', 'utf8'),
    );
    expect(inText('Lease (version 1).txt - file text.txt')).toEqual(
      Buffer.from(older.text, 'utf8'),
    );
    expect(inText('Lease (version 1).txt - ocr.txt')).toEqual(
      Buffer.from(older.pluginTexts[0]?.text ?? '?', 'utf8'),
    );
    expect(inText('Photo.txt - ocr.txt')).toEqual(
      Buffer.from(photoText.pluginTexts[0]?.text ?? '?', 'utf8'),
    );
    expect(inText('Lease.txt - file text.txt')?.toString('utf8')).toBe(
      'Lease renewed: café on the quay 😀',
    );
    expect(inText('Lease.txt - ocr.txt')?.toString('utf8')).toBe('RENEWED stamp ✓');
    // Nothing of the View-only document under text/, not even its words elsewhere.
    expect(entries.some(({ bytes }) => bytes.toString('utf8').includes('Ledger of 1999'))).toBe(
      false,
    );
  });

  it('leaves out older versions’ text with "Current version only"', async () => {
    const started = await startExport(harness.url, ali, {
      scope: 'folder',
      folderId: ids.clients,
      versions: 'current',
    });
    const { entries } = await builtZip(harness.url, ali, String(started.body.id));
    const texts = entries.map(({ path }) => path).filter((path) => path.includes('/text/'));

    expect(texts.map((path) => path.split('/text/')[1])).toEqual([
      '',
      'Clients/',
      'Clients/Read only/',
      'Clients/Lease.txt - file text.txt',
      'Clients/Lease.txt - ocr.txt',
      'Clients/Photo.txt - ocr.txt',
    ]);
  });

  it('keeps on the frozen picture why a version has no text', async () => {
    const database = harness.api.get(Database);
    const { organizationId, membershipId } = harness.owner;
    const sights = await harness.api
      .get(SightService)
      .ofEach(organizationId, [{ membershipId, role: 'owner' }]);
    const sight = sights.get(membershipId);
    if (!sight) throw new Error('No sight for the Owner.');
    const picture = await readExportPicture(
      database.db,
      sight,
      { scope: 'folder', folderId: String(ids.clients), organizationId, versions: 'all' },
      new Date(),
    );
    const byTitle = new Map(
      picture.documents.map((document) => [
        document.title,
        document.versions.map(({ texts, noText }) => ({ texts, noText })),
      ]),
    );

    expect(Object.fromEntries(byTitle)).toEqual({
      Lease: [
        { texts: [{ plugin: null }, { plugin: 'ocr' }], noText: null },
        { texts: [{ plugin: null }, { plugin: 'ocr' }], noText: null },
      ],
      Photo: [{ texts: [{ plugin: 'ocr' }], noText: null }],
      Blank: [{ texts: [], noText: 'no_words' }],
      Broken: [{ texts: [], noText: 'could_not_be_read' }],
      'Old ledger': [{ texts: [{ plugin: null }], noText: null }],
    });

    await queryTestDatabase(
      harness.databaseUrl,
      "delete from document_version_texts where version_id = $1 and source = 'plugin'",
      [await versionId(String(ids.Photo), 1)],
    );
    const again = await readExportPicture(
      database.db,
      sight,
      { scope: 'folder', folderId: String(ids.clients), organizationId, versions: 'current' },
      new Date(),
    );
    expect(again.documents.find(({ title }) => title === 'Photo')?.versions).toMatchObject([
      { texts: [], noText: 'not_read_yet' },
    ]);
  });
});
