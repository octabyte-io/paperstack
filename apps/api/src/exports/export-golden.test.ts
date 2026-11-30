import { readFile, writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { bearer } from '../testing/access-tokens.js';
import { putInTrash } from '../testing/documents.js';
import {
  asCookie,
  builtZip,
  type Caller,
  type ReadEntry,
  sha256Of,
  startExport,
} from '../testing/exports.js';
import { valueCalls } from '../testing/fields.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText } from '../testing/plugin-texts.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// The golden export (ADR 0131): one small fixed organization exported, its whole path list and
// its four metadata files compared byte for byte with the expected files in `golden/`, with only
// ids and the moments of this run masked. Any change to the archive's format fails here. After a
// change made on purpose, write the expected files again with `UPDATE_GOLDEN=1 vitest run
// src/exports/export-golden.test.ts`, and read the diff.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** The expected files, beside this test. */
const golden = (name: string) => new URL(`golden/${name}`, import.meta.url);

/** One version as the api's history answers it. */
interface HistoryVersion {
  number: number;
  sha256: string;
}

/** The parts of `export.json` this test reads. */
interface ExportJson {
  documents: { id: string; versions: { number: number; path: string; sha256: string }[] }[];
}

/** An id, as masked. */
const anyId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;

/** A moment as the metadata files write it: ISO 8601 in UTC, or `2026-11-07 14:03:12 UTC`. */
const anyMoment = /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z| \d{2}:\d{2}:\d{2} UTC)/gu;

/** A day, as the top folder's name ends. */
const anyDay = /\d{4}-\d{2}-\d{2}/gu;

describe('the golden export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: Caller;
  let clients = '';
  /** When this run started: moments from then on are this run's, and masked. */
  const started = Date.now() - 60_000;

  /** `text` with ids and this run's moments and days masked; any other moment or day is kept. */
  const masked = (text: string) => {
    const now = () => Date.now() + 60_000;
    const ofThisRun = (moment: string) => {
      const at = Date.parse(moment.replace(' UTC', 'Z').replace(' ', 'T'));
      return at >= started && at <= now();
    };
    return text
      .replaceAll(anyId, '<id>')
      .replaceAll(anyMoment, (moment) => (ofThisRun(moment) ? '<moment>' : moment))
      .replaceAll(anyDay, (day) => {
        const dayStart = Date.parse(`${day}T00:00:00.000Z`);
        const ofRun = dayStart + 86_400_000 > started && dayStart <= now();
        return ofRun ? '<day>' : day;
      });
  };

  /** The api's answer to `method path` as the Owner (or `caller`), as JSON. */
  const call = async (method: string, path: string, body?: object, caller?: Caller) => {
    const answer = caller
      ? await fetch(`${harness.url}${path}`, {
          method,
          headers: { ...caller, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }).then(async (response) => ({ text: await response.text() }))
      : await callApi(harness.url, harness.cookie, method, path, body);
    return (answer.text ? JSON.parse(answer.text) : {}) as Record<string, unknown>;
  };

  /** Waits until the worker has read version `number` of document `id`'s file. */
  const readByWorker = async (id: string, number: number) => {
    for (let tries = 0; tries < 300; tries++) {
      const text = await call('GET', `/api/v1/documents/${id}/versions/${String(number)}/text`);
      if (text.state !== 'not_read_yet') return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Version ${String(number)} of ${id} was not read within 30 seconds.`);
  };

  /** Uploads a plain text file `fileName` holding `words` into `folderId`, its words read. */
  const upload = async (fileName: string, folderId: string, words: string) => {
    const answer = await harness.upload(
      [filePart(fileName, words, 'text/plain')],
      `?folder=${folderId}`,
    );
    const id = String(answer.body.id);
    await readByWorker(id, 1);
    return id;
  };

  /**
   * Clients, as Ann (the Owner) files it: Facture été with 3 versions (the second with a Change
   * note, the third restored from the first), two tags and a value of every field type; in
   * Taxes, `Q1: totals?` (a title Windows can't use) with OCR's plugin text and the tag OCR put
   * on it; an empty Archive; Read only, where Ali may only view, holding Old ledger; and Lease,
   * in the trash. Ali exports Clients with every version.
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
    const ocr = bearer(await addPluginToken(harness, { name: 'ocr' }));
    const folder = async (name: string, parentId: string | null) =>
      String((await call('POST', '/api/v1/folders', { name, parentId })).id);
    clients = await folder('Clients', null);
    const taxes = await folder('Taxes', clients);
    await folder('Archive', clients);
    const readOnly = await folder('Read only', clients);

    const facture = await upload('Facture été.txt', clients, 'Facture du mois de mars');
    await harness.addVersion(facture, [
      { name: 'changeNote', body: 'Signée' },
      filePart('scan 2.txt', 'Facture signée', 'text/plain'),
    ]);
    await readByWorker(facture, 2);
    await harness.restoreVersion(facture, 1);
    await readByWorker(facture, 3);
    const totals = await upload('totals.txt', taxes, 'Totals of the first quarter');
    await call('PATCH', `/api/v1/documents/${totals}`, { title: 'Q1: totals?' });
    const handed = await handInText(harness.url, totals, 'STAMPED: paid in full', {
      headers: ocr,
    });
    expect(handed.status).toBe(200);
    await upload('Old ledger.txt', readOnly, 'Ledger of 1999');
    await limitFolder(harness.url, harness.cookie, readOnly, [aliPerson.userId], 'view');
    const lease = await upload('Lease.txt', clients, 'Lease of the office');
    await putInTrash(harness.databaseUrl, [lease], harness.owner, '2026-10-01');

    const values = valueCalls(harness);
    const notes = await values.addField('Notes', 'text');
    const amount = await values.addField('Amount', 'number');
    const owners = await values.addField('Owners', 'user', { allowMultiple: true });
    const status = await values.addField('Status', 'select');
    const kinds = await values.addField('Kinds', 'multi_select');
    const due = await values.addField('Due', 'date');
    const metAt = await values.addField('Met at', 'date_time');
    const site = await values.addField('Site', 'link');
    const paid = await values.addField('Paid', 'yes_no');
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
    const tag = async (name: string, color: string) =>
      String((await call('POST', '/api/v1/tags', { name, color })).id);
    for (const [name, color] of [
      ['Zürich', 'teal'],
      ['alpha', 'amber'],
    ] as const) {
      await call('PUT', `/api/v1/documents/${facture}/tags/${await tag(name, color)}`);
    }
    await call('PATCH', `/api/v1/documents/${facture}`, { description: 'Payée en août' });
    // What a plugin writes into PaperStack's own records is exported like any other metadata.
    await call('PUT', `/api/v1/documents/${totals}/tags/${await tag('Scanned', 'blue')}`, {}, ocr);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Ali's export of Clients: its top folder and its entries. */
  async function exported() {
    const answer = await startExport(harness.url, ali, {
      scope: 'folder',
      folderId: clients,
      versions: 'all',
    });
    const { built, entries } = await builtZip(harness.url, ali, String(answer.body.id));
    expect(built.state).toBe('ready');
    const top = entries[0]?.path ?? '';
    return { top, entries };
  }

  /** The expected file `name`, or, with `UPDATE_GOLDEN=1`, `actual` written as it. */
  const expectedOf = async (name: string, actual: string) => {
    if (process.env.UPDATE_GOLDEN === '1') await writeFile(golden(name), actual);
    return readFile(golden(name), 'utf8');
  };

  /** Entry `name` (inside the top folder) of `entries`, as text with ids and moments masked. */
  const maskedEntry = (entries: readonly ReadEntry[], top: string, name: string) =>
    masked(entries.find(({ path }) => path === `${top}${name}`)?.bytes.toString('utf8') ?? '');

  it('holds exactly the expected paths and metadata files', async () => {
    const { top, entries } = await exported();
    const paths = `${entries.map(({ path }) => masked(path)).join('\n')}\n`;

    expect(paths).toBe(await expectedOf('paths.txt', paths));
    for (const name of ['documents.csv', 'export.json', 'left out.csv', 'READ ME.txt']) {
      const actual = maskedEntry(entries, top, name);
      expect(actual, name).toBe(await expectedOf(name, actual));
    }
  });

  it('gives every file the SHA-256 of its stored version and of export.json', async () => {
    const { top, entries } = await exported();
    const json = JSON.parse(
      entries.find(({ path }) => path === `${top}export.json`)?.bytes.toString('utf8') ?? '{}',
    ) as ExportJson;
    const files = entries.filter(
      ({ path }) => path.startsWith(`${top}files/`) && !path.endsWith('/'),
    );
    const listed = json.documents.flatMap(({ id, versions }) =>
      versions.map((version) => ({ id, ...version })),
    );

    expect(files.map(({ path }) => path).toSorted()).toEqual(
      listed.map(({ path }) => `${top}${path}`).toSorted(),
    );
    for (const version of listed) {
      const file = files.find(({ path }) => path === `${top}${version.path}`);
      const history = (await call('GET', `/api/v1/documents/${version.id}/versions`))
        .items as HistoryVersion[];
      const stored = history.find(({ number }) => number === version.number);
      expect(file && sha256Of(file.bytes)).toBe(version.sha256);
      expect(stored?.sha256).toBe(version.sha256);
    }
  });
});
