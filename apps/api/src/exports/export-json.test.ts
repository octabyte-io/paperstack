import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { asCookie, builtZip, type Caller, sha256Of, startExport } from '../testing/exports.js';
import { putFailedFileText, putFileText } from '../testing/file-texts.js';
import { valueCalls } from '../testing/fields.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// `export.json` in an export (ADR 0131): the same data as `documents.csv` and `left out.csv`, typed
// for tools that check or import the export. Every expected value is written out here, or read
// from the api's own answers.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Today, as the top folder's name ends. */
const today = () => new Date().toISOString().slice(0, 10);

/** One version as the api's history answers it. */
interface HistoryVersion {
  number: number;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

/** A document as the api answers it. */
interface Viewed {
  fileName: string;
}

/** The parts of `export.json` this test reads. */
interface ExportJson {
  startedAt: string;
  asOf: string;
  documents: {
    title: string;
    versions: { number: number; path: string; sizeBytes: number; sha256: string }[];
  }[];
  leftOut: { title: string; folder: string; reason: string }[];
}

describe('export.json in an export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: Caller;
  /** Ids by name: folders, documents, fields. */
  const ids: Record<string, string> = {};

  /** The api's answer to `method path` as the Owner, as JSON. */
  const call = async (method: string, path: string, body?: object) =>
    JSON.parse((await callApi(harness.url, harness.cookie, method, path, body)).text) as Record<
      string,
      unknown
    >;

  /** Waits until the worker has read version `number` of document `id`'s file. */
  const readByWorker = async (id: string, number: number) => {
    for (let tries = 0; tries < 300; tries++) {
      const text = await call('GET', `/api/v1/documents/${id}/versions/${String(number)}/text`);
      if (text.state !== 'not_read_yet') return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Version ${String(number)} of ${id} was not read within 30 seconds.`);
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
    const [row] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = 1',
      [id],
    );
    const version = String(row?.id);
    await queryTestDatabase(
      harness.databaseUrl,
      "delete from document_version_texts where version_id = $1 and source = 'file'",
      [version],
    );
    return version;
  };

  /**
   * Clients, as Ann (the Owner) files it: Facture été with 3 versions (the second with a Change
   * note, the third restored from the first), two tags and every field filled in; Blank read with
   * no words, Broken that could not be read, Photo not read yet; Secret, limited to Sara only; and
   * Read only, where Ali may only view, holding Old ledger.
   */
  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
    const { organizationId } = harness.owner;
    const aliPerson = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    const sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Kim',
      email: 'sara@example.com',
    });
    ali = asCookie(await signIn(harness.url, aliPerson));
    const folder = async (name: string, parentId: string | null) =>
      String((await call('POST', '/api/v1/folders', { name, parentId })).id);
    const clients = await folder('Clients', null);
    const readOnly = await folder('Read only', clients);
    ids.Clients = clients;

    const facture = await upload('Facture été', clients, 'Facture du mois de mars');
    await harness.addVersion(facture, [
      { name: 'changeNote', body: 'Signée' },
      filePart('scan 2.txt', 'Facture signée', 'text/plain'),
    ]);
    await readByWorker(facture, 2);
    await harness.restoreVersion(facture, 1);
    await readByWorker(facture, 3);
    const blank = await upload('Blank', clients, 'for now');
    await putFileText(harness.databaseUrl, await forgetFileText(blank), '');
    const broken = await upload('Broken', clients, 'not for long');
    await putFailedFileText(harness.databaseUrl, await forgetFileText(broken));
    const photo = await upload('Photo', clients, 'soon forgotten');
    await forgetFileText(photo);
    const secret = await upload('Secret', clients, 'Only for Sara');
    await limitDocument(harness.url, harness.cookie, secret, [
      { userId: sara.userId, level: 'delete' },
    ]);
    await upload('Old ledger', readOnly, 'Ledger of 1999');
    await limitFolder(harness.url, harness.cookie, readOnly, [aliPerson.userId], 'view');

    const values = valueCalls(harness);
    const field = async (name: string, type: string, settings: object = {}) => {
      const id = await values.addField(name, type, settings);
      ids[name] = id;
      return id;
    };
    const notes = await field('Notes', 'text');
    const amount = await field('Amount', 'number');
    const owners = await field('Owners', 'user', { allowMultiple: true });
    const status = await field('Status', 'select');
    const kinds = await field('Kinds', 'multi_select');
    const due = await field('Due', 'date');
    const metAt = await field('Met at', 'date_time');
    const site = await field('Site', 'link');
    const paid = await field('Paid', 'yes_no');
    const option = async (fieldId: string, name: string, color: string) =>
      String((await call('POST', `/api/v1/fields/${fieldId}/options`, { name, color })).id);
    const open = await option(status, 'Ouvert', 'green');
    await option(status, 'Fermé', 'gray');
    const bill = await option(kinds, 'Bill', 'blue');
    const tax = await option(kinds, 'Tax', 'red');
    await values.set(facture, notes, 'À payer');
    await values.set(facture, amount, '1234.50');
    await values.set(facture, owners, [sara.userId, aliPerson.userId]);
    await values.set(facture, status, open);
    await values.tick('PUT', facture, kinds, tax);
    await values.tick('PUT', facture, kinds, bill);
    await values.set(facture, due, '2026-03-12');
    await values.set(facture, metAt, '2026-03-12T10:30+01:00');
    await values.set(facture, site, 'https://acme.com/docs');
    await values.set(facture, paid, false);
    for (const [name, color] of [
      ['Zürich', 'teal'],
      ['alpha', 'amber'],
      ['unused', 'pink'],
    ] as const) {
      const tag = String((await call('POST', '/api/v1/tags', { name, color })).id);
      if (name !== 'unused') await call('PUT', `/api/v1/documents/${facture}/tags/${tag}`);
    }
    await call('PATCH', `/api/v1/documents/${facture}`, { description: 'Payée en août' });
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Document `title`'s history as the api answers it, oldest first. */
  const historyOf = async (title: string) => {
    const page = await call('GET', `/api/v1/documents/${String(ids[title])}/versions`);
    return (page.items as HistoryVersion[]).toReversed();
  };

  /** A document's file name, as the api answers it. */
  const fileNameOf = async (title: string) =>
    ((await call('GET', `/api/v1/documents/${String(ids[title])}`)) as unknown as Viewed).fileName;

  /** Ali's export of Clients with `versions`: the export, its entries, and its `export.json`. */
  async function exported(versions: 'all' | 'current') {
    const started = await startExport(harness.url, ali, {
      scope: 'folder',
      folderId: ids.Clients,
      versions,
    });
    const { built, entries } = await builtZip(harness.url, ali, String(started.body.id));
    const top = `PaperStack export - Clients - ${today()}`;
    const json = entries.find(({ path }) => path === `${top}/export.json`);
    return { top, built, entries, json: json?.bytes.toString('utf8') ?? '' };
  }

  /** What Ann is named by in the export, as uploader. */
  const ann = { name: 'Ann Lee', email: 'Ann@Example.com' };

  /** A version of a plain text upload as `export.json` lists it, from the api's history. */
  const versionOf = (
    version: HistoryVersion,
    fields: { fileName: string; path: string; changeNote?: string; restoredFrom?: number | null },
    text: { texts: string[]; noText: string | null },
  ) => ({
    number: version.number,
    fileName: fields.fileName,
    changeNote: fields.changeNote ?? '',
    restoredFrom: fields.restoredFrom ?? null,
    sizeBytes: version.sizeBytes,
    sha256: version.sha256,
    uploadedBy: ann,
    uploadedAt: version.createdAt,
    path: fields.path,
    ...text,
  });

  /** A one-version document with no values or tags, as `export.json` lists it. */
  const plainDocument = async (title: string, noText: string) => {
    const [version] = await historyOf(title);
    if (!version) throw new Error(`No history for ${title}.`);
    return {
      id: ids[title],
      title,
      fileName: await fileNameOf(title),
      description: '',
      folder: 'Clients',
      tags: [],
      values: [],
      versionCount: 1,
      versions: [
        versionOf(
          version,
          { fileName: `${title}.txt`, path: `files/Clients/${title}.txt` },
          { texts: [], noText },
        ),
      ],
    };
  };

  it('holds the export, the tags, the fields and every document and version, typed', async () => {
    const { built, json } = await exported('all');
    const [first, second, third] = await historyOf('Facture été');
    if (!first || !second || !third) throw new Error('Facture été has fewer than 3 versions.');
    const facture = 'files/Clients/Facture été';
    const text = (name: string) => [`text/Clients/${name}.txt - file text.txt`];

    expect(JSON.parse(json)).toEqual({
      formatVersion: 1,
      startedAt: built.createdAt,
      asOf: built.asOf,
      startedBy: { name: 'Ali Khan', email: 'ali@example.com' },
      scope: 'folder',
      name: 'Clients',
      versions: 'all',
      tags: [
        { name: 'alpha', color: 'amber' },
        { name: 'unused', color: 'pink' },
        { name: 'Zürich', color: 'teal' },
      ],
      fields: [
        { id: ids.Notes, name: 'Notes', type: 'text' },
        { id: ids.Amount, name: 'Amount', type: 'number' },
        { id: ids.Owners, name: 'Owners', type: 'user' },
        {
          id: ids.Status,
          name: 'Status',
          type: 'select',
          options: [
            { name: 'Ouvert', color: 'green' },
            { name: 'Fermé', color: 'gray' },
          ],
        },
        {
          id: ids.Kinds,
          name: 'Kinds',
          type: 'multi_select',
          options: [
            { name: 'Bill', color: 'blue' },
            { name: 'Tax', color: 'red' },
          ],
        },
        { id: ids.Due, name: 'Due', type: 'date' },
        { id: ids['Met at'], name: 'Met at', type: 'date_time' },
        { id: ids.Site, name: 'Site', type: 'link' },
        { id: ids.Paid, name: 'Paid', type: 'yes_no' },
      ],
      documents: [
        {
          id: ids['Facture été'],
          title: 'Facture été',
          fileName: await fileNameOf('Facture été'),
          description: 'Payée en août',
          folder: 'Clients',
          tags: ['alpha', 'Zürich'],
          values: [
            { field: 'Notes', value: 'À payer' },
            { field: 'Amount', value: '1234.50' },
            {
              field: 'Owners',
              value: [
                { name: 'Sara Kim', email: 'sara@example.com' },
                { name: 'Ali Khan', email: 'ali@example.com' },
              ],
            },
            { field: 'Status', value: 'Ouvert' },
            { field: 'Kinds', value: ['Bill', 'Tax'] },
            { field: 'Due', value: '2026-03-12' },
            { field: 'Met at', value: '2026-03-12T09:30:00.000Z' },
            { field: 'Site', value: 'https://acme.com/docs' },
            { field: 'Paid', value: false },
          ],
          versionCount: 3,
          versions: [
            versionOf(
              first,
              { fileName: 'Facture été.txt', path: `${facture} (version 1).txt` },
              { texts: text('Facture été (version 1)'), noText: null },
            ),
            versionOf(
              second,
              {
                fileName: 'scan 2.txt',
                path: `${facture} (version 2).txt`,
                changeNote: 'Signée',
              },
              { texts: text('Facture été (version 2)'), noText: null },
            ),
            versionOf(
              third,
              { fileName: 'Facture été.txt', path: `${facture}.txt`, restoredFrom: 1 },
              { texts: text('Facture été'), noText: null },
            ),
          ],
        },
        await plainDocument('Blank', 'no_words'),
        await plainDocument('Broken', 'could_not_be_read'),
        await plainDocument('Photo', 'not_read_yet'),
      ],
      leftOut: [{ title: 'Old ledger', folder: 'Clients/Read only', reason: 'view_only' }],
    });
  });

  it('gives each version the size and SHA-256 of its file in the ZIP and of the stored version', async () => {
    const { top, entries, json } = await exported('all');
    const bytes = new Map(entries.map((entry) => [entry.path, entry.bytes]));
    const parsed = JSON.parse(json) as ExportJson;
    const listed = parsed.documents.flatMap(({ title, versions }) =>
      versions.map((version) => ({ title, ...version })),
    );

    expect(listed).toHaveLength(6);
    for (const version of listed) {
      const file = bytes.get(`${top}/${version.path}`) ?? Buffer.alloc(0);
      const stored = (await historyOf(version.title)).find(
        (each) => each.number === version.number,
      );
      expect(version.sizeBytes).toBe(file.length);
      expect(version.sha256).toBe(sha256Of(file));
      expect(stored).toMatchObject({ sizeBytes: version.sizeBytes, sha256: version.sha256 });
    }
  });

  it('lists only the current version with "Current version only", still counting every version', async () => {
    const { json } = await exported('current');
    const parsed = JSON.parse(json) as ExportJson & {
      versions: string;
      documents: { versionCount: number; versions: { path: string }[] }[];
    };

    expect(parsed.versions).toBe('current');
    expect(parsed.documents[0]).toMatchObject({
      title: 'Facture été',
      versionCount: 3,
      versions: [{ number: 3, path: 'files/Clients/Facture été.txt' }],
    });
  });

  it('lists what left out.csv lists, and never names a document hidden from the person', async () => {
    const { top, entries, json } = await exported('all');
    const csv = entries.find(({ path }) => path === `${top}/left out.csv`);
    const rows = (csv?.bytes.toString('utf8') ?? '')
      .replace('﻿', '')
      .split('\r\n')
      .filter((line) => line !== '')
      .slice(1)
      .map((line) => line.split(',').map((cell) => cell.slice(1, -1)));

    expect(rows).toEqual([['Old ledger', 'Clients/Read only', 'You may only view it']]);
    expect((JSON.parse(json) as ExportJson).leftOut).toEqual([
      { title: 'Old ledger', folder: 'Clients/Read only', reason: 'view_only' },
    ]);
    expect(json).not.toContain('Secret');
    expect(json).not.toContain(String(ids.Secret));
  });
});
