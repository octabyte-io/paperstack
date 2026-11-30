import { contractScanPdf, orderTiff, receiptPicture } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  roomyPluginTimings,
  shortJobTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { searchCalls } from '../testing/search.js';
import { expectTesseract } from '../testing/tesseract.js';
import { filePart } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// The built official OCR plugin as an admin would drop it in: the real api and worker run it in its
// own process, where it reads a new JPG or PNG with the real `tesseract` and `vipsthumbnail` and
// hands the words in as its plugin text (ADR 0114), which search then finds. Ali's scans too: the
// scanned Contract-scan.pdf is found by "Harrowgate", the fax Order.tiff by "4471", and once
// version 2 of the contract is uploaded "Glasgow" finds it and "Bristol" no longer does. A Member's
// "Run OCR" reads it again, logged as theirs, while the text it hands in is logged as the plugin's.

await expectTesseract();

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 100 });

/** A job run as the plugin's page lists it. */
interface Run {
  id: string;
  state: string;
}

describe('the OCR plugin on the real stack', () => {
  const folder = TestPluginsFolder.make();
  /** A copy of OCR on a server where its programs aren't installed. */
  const withoutPrograms = 'ocr-without-programs';
  let stack: PluginStack;
  /** The receipt read while OCR was on. */
  let readReceipt: string;
  /** Contract-scan.pdf, read while OCR was on. */
  let contract: string;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addOcr();
    await folder.addOcr(withoutPrograms, { withoutPrograms: true });
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      // A try that failed waits a minute before the next, so an item ending failed sooner was
      // never tried again.
      jobTimings: shortJobTimings({ firstRetryMs: 60_000, itemLimitMs: 30_000 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Uploads receipt `name` (the checked-in receipt as a JPG or PNG); answers its document id. */
  const uploadReceipt = async (name: string, format: 'jpg' | 'png') => {
    const answer = await stack.upload([
      filePart(name, await receiptPicture(format), `image/${format === 'jpg' ? 'jpeg' : 'png'}`),
    ]);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  };

  /** The ids of the documents found by `words`, in any order. */
  const found = async (words: string) => (await searchCalls(stack).find(words)).sort();

  /** Plugin `name`'s runs its event handlers started, once there is one and all have ended. */
  const endedEventRuns = (name: string) =>
    waitUntil(async () => {
      const { body } = await callPlugin(stack.url, stack.cookie, 'GET', `${name}/runs`);
      const runs = (body.eventRunDays as { runs: Run[] }[]).flatMap((day) => day.runs);
      expect(runs).not.toHaveLength(0);
      expect(body.liveRuns).toEqual([]);
      return runs;
    });

  it('reads a new JPG once turned on, so search finds it by a word printed in it and highlights it', async () => {
    await steps.turnOn('ocr', ['documents:write']);

    readReceipt = await uploadReceipt('receipt.jpg', 'jpg');

    await waitUntil(async () => {
      expect(await found('Starbucks')).toEqual([readReceipt]);
    });
    const { body } = await searchCalls(stack).search('q=Starbucks');
    const parts = (body.items?.[0]?.snippet as { parts: { text: string; match: boolean }[] }[])[0]
      ?.parts;
    expect(parts).toContainEqual({
      text: expect.stringMatching(/^starbucks$/i) as unknown,
      match: true,
    });
  });

  it('reads the scanned pages of Contract-scan.pdf, so search finds it by a word on page 4 and highlights it', async () => {
    const answer = await stack.upload([
      filePart('Contract-scan.pdf', await contractScanPdf(1), 'application/pdf'),
    ]);
    expect(answer.status).toBe(201);
    contract = String(answer.body.id);

    await waitUntil(async () => {
      expect(await found('Harrowgate')).toEqual([contract]);
    });
    const { body } = await searchCalls(stack).search('q=Harrowgate');
    const parts = (body.items?.[0]?.snippet as { parts: { text: string; match: boolean }[] }[])[0]
      ?.parts;
    expect(parts).toContainEqual({
      text: expect.stringMatching(/^harrowgate$/i) as unknown,
      match: true,
    });
  });

  it('reads every page of the fax Order.tiff, so search finds it by "4471" on page 2', async () => {
    const answer = await stack.upload([filePart('Order.tiff', await orderTiff(), 'image/tiff')]);
    expect(answer.status).toBe(201);
    const order = String(answer.body.id);

    await waitUntil(async () => {
      expect(await found('4471')).toEqual([order]);
    });
  });

  it('reads version 2 of Contract-scan.pdf, so "Glasgow" finds it and "Bristol" no longer does', async () => {
    await waitUntil(async () => {
      expect(await found('Bristol')).toEqual([contract]);
    });

    const added = await stack.addVersion(contract, [
      filePart('Contract-scan.pdf', await contractScanPdf(2), 'application/pdf'),
    ]);
    expect(added.status).toBe(201);

    await waitUntil(async () => {
      expect(await found('Glasgow')).toEqual([contract]);
    });
    // Only the current version's words are searched: version 1's "Bristol" no longer finds it.
    expect(await found('Bristol')).toEqual([]);
    await waitUntil(async () => {
      expect(await found('Harrowgate')).toEqual([contract]);
    });
  });

  /** Runs OCR's call `call` on document `documentId` as `cookie`'s holder: its status and body. */
  async function runCall(cookie: string, call: string, documentId: string) {
    const response = await fetch(`${stack.url}/api/v1/plugin-calls/ocr/${call}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentId }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** The audit entries about document `documentId`, newest first. */
  const entriesOn = async (documentId: string) =>
    (await readAuditLog(stack.url, stack.cookie)).filter(
      ({ subject }) => subject.id === documentId,
    );

  it('reads the receipt again on a Member’s Run OCR, logged as theirs, the text it hands in as OCR’s; a Viewer’s is refused', async () => {
    const omar = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar.ocr@example.com',
    });
    const omarCookie = await signIn(stack.url, omar);
    const viewerCookie = await signIn(
      stack.url,
      await addPerson(stack.databaseUrl, stack.owner.organizationId, 'viewer'),
    );
    // Words an earlier read kept, so the new read's hand-in changes them.
    await stack.sql(
      `update document_version_texts set body = 'Harrowgate' where source = 'plugin'
       and version_id in (select id from document_versions where document_id = $1)`,
      [readReceipt],
    );
    const before = await entriesOn(readReceipt);

    expect(await runCall(viewerCookie, 'run-ocr', readReceipt)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await runCall(omarCookie, 'run-ocr', readReceipt)).toMatchObject({
      status: 200,
      body: { answer: { status: 'waiting', asked: true } },
    });
    await waitUntil(async () => {
      expect(await runCall(omarCookie, 'status', readReceipt)).toMatchObject({
        body: { answer: { status: 'done', asked: true } },
      });
    });

    // Newest first, beside its downloads: the plugin's hand-in after the person's press; the
    // status calls logged nothing.
    const entries = await entriesOn(readReceipt);
    const added = entries.slice(0, entries.length - before.length);
    expect(added.filter(({ activity }) => activity !== 'version.downloaded')).toEqual([
      expect.objectContaining({
        activity: 'version.text_saved',
        doer: expect.objectContaining({ kind: 'plugin', name: 'OCR' }) as unknown,
      }),
      expect.objectContaining({
        activity: 'plugin.call_run',
        doer: expect.objectContaining({
          kind: 'person',
          userId: omar.userId,
          name: 'Omar Ali',
        }) as unknown,
        subject: { kind: 'document', id: readReceipt, name: 'receipt' },
        details: { plugin: 'ocr', pluginName: 'OCR', call: 'run-ocr', label: 'Run OCR' },
      }),
    ]);
  });

  it('fails the item at once, saying what to install, on a server without its programs', async () => {
    await steps.turnOn(withoutPrograms, ['documents:write']);

    await uploadReceipt('receipt.png', 'png');

    const [run] = await endedEventRuns(withoutPrograms);
    const { body } = await callPlugin(
      stack.url,
      stack.cookie,
      'GET',
      `${withoutPrograms}/runs/${String(run?.id)}`,
    );
    expect(body).toMatchObject({
      jobLabel: 'Read text',
      state: 'finished_with_failures',
      itemCount: 1,
      failedCount: 1,
      failedItems: [
        {
          error: expect.stringMatching(
            /^(tesseract|vipsthumbnail) was not found .* Install it with: apk add tesseract-ocr/,
          ) as unknown,
        },
      ],
    });
  });

  it('reads no new upload once turned off, while the one read before is still found', async () => {
    await steps.turnOff('ocr');
    const runsBefore = await endedEventRuns(withoutPrograms);

    const second = await uploadReceipt('second-receipt.jpg', 'jpg');

    // The copy still on fails its item for the new upload: by then the worker read its event.
    await waitUntil(async () => {
      expect(await endedEventRuns(withoutPrograms)).toHaveLength(runsBefore.length + 1);
    });
    expect(await steps.lineOf('document.uploaded', second, 'plugin:ocr')).toBeUndefined();
    const foundNow = await found('Starbucks');
    expect(foundNow).toContain(readReceipt);
    expect(foundNow).not.toContain(second);
  });
});
