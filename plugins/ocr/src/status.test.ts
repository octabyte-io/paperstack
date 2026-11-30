// OCR's `status` call, on the SDK's test environment with the real `tesseract` and `vipsthumbnail`:
// the OCR status of a document's current version, as its "OCR" section reads it, asked as a person.
import { brokenJpg, receiptPicture, solidPng, wordFile } from '@paperstack/config/test-files';
import { describe, expect, it, vi } from 'vitest';

import { ocrStatuses } from './data/ocr-statuses.js';
import { slow, startOcr, statusOf, untilCalled, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** An ISO date and time, as the status answers its times. */
const isoTime = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string;

describe('OCR’s status call', slow, () => {
  it('answers Not read yet for a version OCR never read', async () => {
    await using ps = await startOcr({ enabled: false });
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.plugin.enable();

    expect(await statusOf(ps, id)).toEqual({
      versionId: null,
      versionNumber: 1,
      status: 'not_read',
      reason: null,
      missingLanguages: [],
      note: null,
      languages: [],
      pages: null,
      at: null,
      finishedAt: null,
      asked: false,
      justAdded: true,
      hasText: false,
      canRun: true,
    });
  });

  it('answers Not read yet, no longer just added, a minute after the upload', async () => {
    await using ps = await startOcr({ enabled: false });
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.plugin.enable();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    try {
      expect(await statusOf(ps, id)).toMatchObject({ status: 'not_read', justAdded: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers a new version just added as just added, while its read may yet start', async () => {
    await using ps = await startOcr({ enabled: false });
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    try {
      const file = new File([new Uint8Array(await receiptPicture('png'))], 'receipt.png', {
        type: 'image/png',
      });
      await ps.person.versions.add({ path: { id }, body: { file } });
      await ps.plugin.enable();

      expect(await statusOf(ps, id)).toMatchObject({
        versionNumber: 2,
        status: 'not_read',
        justAdded: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers Waiting while the read is queued, and Reading… while it runs', async () => {
    await using ps = await startOcr();
    const first = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    const second = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    const settled = ps.settle();
    // Its listing step's download, then its page's.
    await untilCalled(ps, new RegExp(`${first}/versions/1/download 200$`), 2);
    const [reading, waiting] = [await statusOf(ps, first), await statusOf(ps, second)];
    await settled;

    expect(reading).toMatchObject({ status: 'reading', asked: false, at: isoTime });
    expect(waiting).toMatchObject({ status: 'waiting', reason: null, finishedAt: null });
  });

  it('answers Done after the read, with its language, one page and its words', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(await statusOf(ps, id)).toEqual({
      versionId: expect.any(String) as string,
      versionNumber: 1,
      status: 'done',
      reason: null,
      missingLanguages: [],
      note: null,
      languages: ['eng'],
      pages: 1,
      at: isoTime,
      finishedAt: isoTime,
      asked: false,
      justAdded: false,
      hasText: true,
      canRun: true,
    });
  });

  it('answers Done with no text when the image has no words', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await solidPng(600, 400, '#ffffff'), 'blank.png', 'image/png');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', hasText: false });
  });

  it('answers Skipped “not supported” for a kind of file OCR never reads, writing no row', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, wordFile(), 'Letter.docx', docx);

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({
      versionNumber: 1,
      status: 'skipped',
      reason: 'not_supported',
      canRun: false,
    });
    expect(await ps.db.select().from(ocrStatuses)).toEqual([]);
  });

  it('answers Failed with a reason for a broken file, never the raw error', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, brokenJpg(), 'scan.jpg', 'image/jpeg');

    await ps.settle();

    const answer = await statusOf(ps, id);
    expect(answer).toMatchObject({ status: 'failed', reason: 'file_unreadable', canRun: true });
    expect(JSON.stringify(answer)).not.toMatch(/vipsthumbnail|Tesseract|can’t be read/);
  });

  it('switches to a new version’s own status, read on its own', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
      type: 'image/jpeg',
    });

    await ps.person.versions.add({ path: { id }, body: { file } });

    expect(await statusOf(ps, id)).toMatchObject({
      versionId: null,
      versionNumber: 2,
      status: 'not_read',
      justAdded: true,
    });
    await ps.settle();
    expect(await statusOf(ps, id)).toMatchObject({ versionNumber: 2, status: 'done', pages: 1 });
  });
});

describe('who OCR’s status call answers', slow, () => {
  it('refuses a document the person can’t see, or one limited away from plugins, as an unknown one', async () => {
    await using ps = await startOcr();
    const member = await ps.addPerson({ name: 'Omar Ali', role: 'member' });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    const notFound = { status: 404, code: 'document_not_found' };

    await expect(statusOf(ps, id, member)).rejects.toMatchObject(notFound);
    await expect(statusOf(ps, id)).rejects.toMatchObject(notFound);
    await expect(statusOf(ps, crypto.randomUUID())).rejects.toMatchObject(notFound);
  });

  it('writes no audit entry', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const before = await ps.person.auditLog.list({});

    await statusOf(ps, id);
    await statusOf(ps, id);

    expect(await ps.person.auditLog.list({})).toEqual(before);
  });
});

describe('OCR’s status rows', slow, () => {
  it('are gone once the document is deleted for good', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    const kept = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.settle();

    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id } });
    await ps.settle();

    const rows = await ps.db.select({ documentId: ocrStatuses.documentId }).from(ocrStatuses);
    expect(rows).toEqual([{ documentId: kept }]);
  });

  it('stay when the document went to the trash while it was read, and say so once it is back', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
      type: 'image/jpeg',
    });
    await ps.person.versions.add({ path: { id }, body: { file } });

    const settled = ps.settle();
    // Version 2's listing step's download, then its page's.
    await untilCalled(ps, /\/versions\/2\/download 200$/, 2);
    await ps.person.documents.moveToTrash({ path: { id } });
    await settled;
    await ps.person.trash.restoreDocument({ path: { id } });

    expect(await statusOf(ps, id)).toMatchObject({
      versionNumber: 2,
      status: 'skipped',
      reason: 'document_gone',
      canRun: true,
    });
    // The status call answers the current version only: version 1's row is read where it is kept.
    const rows = await ps.db
      .select({ number: ocrStatuses.versionNumber, status: ocrStatuses.status })
      .from(ocrStatuses);
    expect(rows.toSorted((a, b) => a.number - b.number)).toEqual([
      { number: 1, status: 'done' },
      { number: 2, status: 'skipped' },
    ]);
  });
});
