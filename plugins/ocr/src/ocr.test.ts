// OCR's tests, on the SDK's test environment with the real `tesseract` and `vipsthumbnail`: upload
// an image, settle, and check what search finds, what OCR handed in and how its job runs ended.
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PaperStackEvent } from '@octabyte-io/paperstack-plugin-sdk';
import {
  brokenJpg,
  hugeHeaderJpg,
  hugeHeaderPng,
  receiptPicture,
  sidewaysReceiptJpg,
  solidPng,
  textFile,
} from '@paperstack/config/test-files';
import { describe, expect, it } from 'vitest';

import {
  callsOf,
  found,
  pluginTextsOf,
  slow,
  startOcr,
  untilCalled,
  upload,
} from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

describe('OCR reads new images', slow, () => {
  it.each([
    ['jpg', 'image/jpeg'],
    ['png', 'image/png'],
  ] as const)('makes an uploaded receipt.%s findable by its words', async (format, type) => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture(format), `receipt.${format}`, type);

    await ps.settle();

    expect(await found(ps, 'Starbucks')).toEqual([id]);
    expect(await found(ps, 'total')).toEqual([id]);
    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-text', status: 'finished', itemCount: 1, doneCount: 1, failedItems: [] },
    ]);
  });

  it('reads a sideways photo the right way up, by its EXIF orientation', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await sidewaysReceiptJpg(), 'IMG_2041.jpg', 'image/jpeg');

    await ps.settle();

    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('reads the version that was uploaded, by its number: listed, then read as its one page once checked still current', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(callsOf(ps)).toEqual([
      `GET /api/v1/documents/${id} 200`,
      `GET /api/v1/documents/${id}/versions/1/download 200`,
      `GET /api/v1/documents/${id} 200`,
      `GET /api/v1/documents/${id}/versions/1/download 200`,
      `PUT /api/v1/documents/${id}/versions/1/plugin-text 200`,
    ]);
  });

  it('starts an automatic read of the new version, which its run’s input says', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      {
        job: 'read-text',
        startedHow: 'event',
        input: { documentId: id, number: 1, how: 'automatic' },
      },
    ]);
  });

  it('starts one run for an event delivered twice, found by its version', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const again = createdEvent(id);

    await Promise.all([ps.sendEvent(again), ps.sendEvent(again)]);

    expect(ps.jobRuns()).toMatchObject([
      { input: { documentId: id }, status: 'finished' },
      { input: { documentId: id, versionId: again.data.versionId }, status: 'finished' },
    ]);
  });
});

describe('OCR goes by the detected type, never the file name', slow, () => {
  it('starts no run for a type it doesn’t read, and logs nothing', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, textFile('txt'), 'Scan.txt', 'text/plain');

    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
    expect(callsOf(ps)).toEqual([`GET /api/v1/documents/${id} 200`]);
    expect(ps.log).toEqual([]);
  });

  it('reads a PNG named .pdf', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.pdf', 'image/png');

    await ps.settle();

    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('reads an image whose file name is a shell command, running nothing it names', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ocr-name-'));
    const marker = join(folder, 'ran');
    try {
      await using ps = await startOcr();
      const name = `receipt $(touch ${marker}); touch ${marker}.png`;
      const id = await upload(ps, await receiptPicture('png'), name, 'image/png');

      await ps.settle();

      expect(await found(ps, 'Starbucks')).toEqual([id]);
      expect(existsSync(marker)).toBe(false);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('starts no run for a file named .png that isn’t one', async () => {
    await using ps = await startOcr();
    await upload(ps, textFile('txt'), 'photo.png', 'text/plain');

    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
  });
});

describe('OCR when an image has no words or can’t be read', slow, () => {
  it('ends a blank image done, handing nothing in, and logs that it found no words', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await solidPng(600, 400, '#ffffff'), 'blank.png', 'image/png');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', doneCount: 1, failedItems: [] }]);
    expect(await pluginTextsOf(ps, id)).toEqual([]);
    // Ids only, never the file's name.
    const message = `No words found in version 1 of document ${id}`;
    expect(ps.log).toEqual([{ level: 'info', message }]);
  });

  it.each([
    ['a broken JPG', brokenJpg, 'image/jpeg', /can’t be read as an image/],
    ['a JPG whose header says over 100 megapixels', hugeHeaderJpg, 'image/jpeg', /100 megapixels/],
    ['a PNG whose header says over 100 megapixels', hugeHeaderPng, 'image/png', /100 megapixels/],
  ])('fails %s at once, with a reason', async (_name, make, type, reason) => {
    await using ps = await startOcr();
    const id = await upload(ps, await make(), 'scan', type);

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      {
        status: 'finished_with_failures',
        failedCount: 1,
        failedItems: [{ error: expect.stringMatching(reason) as string }],
      },
    ]);
    // Once to list its page, once for the page's one try.
    const downloads = callsOf(ps).filter((call) => call.includes('/download'));
    expect(downloads).toEqual([
      `GET /api/v1/documents/${id}/versions/1/download 200`,
      `GET /api/v1/documents/${id}/versions/1/download 200`,
    ]);
  });
});

describe('OCR when PaperStack refuses', slow, () => {
  it('ends done when the document went to the trash while it read the image', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    const settled = ps.settle();
    // Its listing step's download, then its page's.
    await untilCalled(ps, /\/download 200$/, 2);
    await ps.person.documents.moveToTrash({ path: { id } });
    await settled;

    expect(callsOf(ps).at(-1)).toBe(`PUT /api/v1/documents/${id}/versions/1/plugin-text 404`);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', doneCount: 1, failedItems: [] }]);
  });

  it('starts nothing for a document that went to the trash before it was heard of', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.person.documents.moveToTrash({ path: { id } });

    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
    expect(ps.failedEvents).toEqual([]);
  });

  it('fails the item at once without documents:write', async () => {
    await using ps = await startOcr({ scopes: ['documents:read'] });
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      { failedItems: [{ error: expect.stringContaining('documents:write') as string }] },
    ]);
  });
});

/** A `document.created` event for document `id`, as PaperStack would send it again. */
function createdEvent(id: string): PaperStackEvent<'document.created', 1> {
  return {
    id: crypto.randomUUID(),
    name: 'document.created',
    version: 1,
    happenedAt: new Date().toISOString(),
    organizationId: crypto.randomUUID(),
    doer: { kind: 'person', userId: crypto.randomUUID(), pluginName: null },
    subject: { kind: 'document', id },
    auditEntryId: null,
    data: { versionId: crypto.randomUUID(), folderId: null },
  };
}
