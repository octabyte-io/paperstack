// OCR's two catch-up commands, "Read documents not read yet" and "Read again in the current
// languages", on the SDK's test environment with the real `tesseract`: each picks exactly its set
// of current versions when pressed, and reads each one as a person asked for it, in the languages
// saved as its item starts; and its "Read with OCR" list action, which reads just the selected
// documents the same way.
import type { PluginJobCode } from '@octabyte-io/paperstack-plugin-sdk';
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { brokenJpg, germanLetterJpg, receiptPicture, textPdf } from '@paperstack/config/test-files';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { ocrStatuses } from './data/ocr-statuses.js';
import { found, runOcr, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

const english = { languages: ['eng'], autoOcr: true };
const englishAutoOff = { languages: ['eng'], autoOcr: false };

const png = async (ps: TestEnvironment, name = 'receipt.png') =>
  upload(ps, await receiptPicture('png'), name, 'image/png');

/**
 * A library with a document of each OCR status, made as it happens for real, OCR installed off:
 * one uploaded before it was on (Not read yet), one while Auto OCR was off, one Done in English, one
 * Failed as a broken file, a typed PDF Skipped as already having text, and one Failed because its
 * ticked language (Greek) isn't installed. The settings end as English, Auto OCR on.
 */
async function library(ps: TestEnvironment) {
  const notRead = await png(ps);
  await ps.plugin.enable();
  await ps.plugin.saveSettings(englishAutoOff);
  const autoOff = await png(ps);
  await ps.settle();
  await ps.plugin.saveSettings(english);
  const done = await png(ps);
  const broken = await upload(ps, brokenJpg(), 'broken.jpg', 'image/jpeg');
  const hasText = await upload(ps, textPdf(), 'Invoice.pdf', 'application/pdf');
  await ps.settle();
  await ps.plugin.saveSettings({ languages: ['ell'], autoOcr: true });
  const missing = await png(ps);
  await ps.settle();
  await ps.plugin.saveSettings(english);

  expect(await statusOf(ps, notRead)).toMatchObject({ status: 'not_read' });
  expect(await statusOf(ps, autoOff)).toMatchObject({ status: 'skipped', reason: 'auto_ocr_off' });
  expect(await statusOf(ps, done)).toMatchObject({ status: 'done', languages: ['eng'] });
  expect(await statusOf(ps, broken)).toMatchObject({ status: 'failed', reason: 'file_unreadable' });
  expect(await statusOf(ps, hasText)).toMatchObject({ status: 'skipped', reason: 'has_text' });
  expect(await statusOf(ps, missing)).toMatchObject({
    status: 'failed',
    reason: 'language_missing',
  });
  return { notRead, autoOff, done, broken, hasText, missing };
}

/** The documents among a "Read documents" run's items, in order: the rest are their pages. */
const documentsOf = (items: readonly string[] = []) => items.filter((item) => !item.includes(':'));

/** Presses command `key` and works its run: answers the documents it listed, sorted. */
async function pressed(ps: TestEnvironment, key: string): Promise<string[]> {
  const before = ps.jobRuns().length;
  await ps.plugin.pressCommand(key);
  await ps.settle();
  const run = ps.jobRuns()[before];
  expect(run).toMatchObject({ job: 'read-documents', startedBy: { name: 'Omar Ali' } });
  return documentsOf(run?.items).toSorted();
}

/** Writes the languages document `id`'s version 1 was read in as `languages`. */
const readIn = (ps: TestEnvironment, id: string, languages: string[]) =>
  ps.db
    .update(ocrStatuses)
    .set({ languages })
    .where(and(eq(ocrStatuses.documentId, id), eq(ocrStatuses.versionNumber, 1)));

describe('OCR’s Read documents not read yet', slow, () => {
  it('reads exactly the documents Not read yet and those skipped while Auto OCR was off', async () => {
    await using ps = await startOcr({ enabled: false });
    const { notRead, autoOff, done, broken, hasText, missing } = await library(ps);

    expect(await pressed(ps, 'read-not-read')).toEqual([notRead, autoOff].toSorted());

    for (const id of [notRead, autoOff]) {
      expect(await statusOf(ps, id)).toMatchObject({
        status: 'done',
        languages: ['eng'],
        asked: true,
      });
    }
    expect(await statusOf(ps, broken)).toMatchObject({ status: 'failed' });
    expect(await statusOf(ps, hasText)).toMatchObject({ status: 'skipped', reason: 'has_text' });
    expect(await statusOf(ps, missing)).toMatchObject({ status: 'failed' });
    expect(await statusOf(ps, done)).toMatchObject({ status: 'done', asked: false });
    expect((await found(ps, 'Starbucks')).toSorted()).toEqual([notRead, autoOff, done].toSorted());
  });

  it('reads nothing when pressed again, every document being read already', async () => {
    await using ps = await startOcr({ enabled: false });
    await png(ps);
    await ps.plugin.enable();
    await pressed(ps, 'read-not-read');

    expect(await pressed(ps, 'read-not-read')).toEqual([]);
  });

  it('picks no document in the trash, older version, file OCR doesn’t read or document hidden from plugins', async () => {
    await using ps = await startOcr({ enabled: false });
    const notRead = await png(ps);
    const trashed = await png(ps);
    await ps.person.documents.moveToTrash({ path: { id: trashed } });
    const hidden = await png(ps);
    await ps.person.access.setDocumentLimited({ path: { id: hidden }, body: { limited: true } });
    const notes = new File(['Shopping list'], 'Notes.txt', { type: 'text/plain' });
    await ps.person.documents.upload({ body: { file: notes } });
    const newer = await png(ps);
    await ps.plugin.enable();
    const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
      type: 'image/jpeg',
    });
    await ps.person.versions.add({ path: { id: newer }, body: { file } });
    await runOcr(ps, newer);
    await ps.settle();

    expect(await pressed(ps, 'read-not-read')).toEqual([notRead]);
  });
});

describe('OCR’s Read again in the current languages', slow, () => {
  it('reads exactly the documents Done in other languages and those failed for a missing language', async () => {
    await using ps = await startOcr({ enabled: false });
    const { notRead, autoOff, done, broken, hasText, missing } = await library(ps);
    await ps.plugin.saveSettings({ languages: ['deu', 'eng'], autoOcr: true });
    const sameLanguages = await png(ps);
    await ps.settle();
    // Read in the same languages, kept in another order.
    await readIn(ps, sameLanguages, ['deu', 'eng']);

    expect(await pressed(ps, 'read-again')).toEqual([done, missing].toSorted());

    for (const id of [done, missing]) {
      expect(await statusOf(ps, id)).toMatchObject({
        status: 'done',
        languages: ['eng', 'deu'],
        asked: true,
      });
    }
    expect(await statusOf(ps, notRead)).toMatchObject({ status: 'not_read' });
    expect(await statusOf(ps, autoOff)).toMatchObject({ status: 'skipped' });
    expect(await statusOf(ps, broken)).toMatchObject({ status: 'failed' });
    expect(await statusOf(ps, hasText)).toMatchObject({ status: 'skipped' });
  });

  it('picks no document in the trash, older version, file OCR doesn’t read or document hidden from plugins', async () => {
    await using ps = await startOcr({ settings: english });
    const done = await png(ps);
    const trashed = await png(ps);
    const hidden = await png(ps);
    const newer = await png(ps);
    const notes = new File(['Shopping list'], 'Notes.txt', { type: 'text/plain' });
    await ps.person.documents.upload({ body: { file: notes } });
    await ps.settle();
    await ps.person.documents.moveToTrash({ path: { id: trashed } });
    await ps.person.access.setDocumentLimited({ path: { id: hidden }, body: { limited: true } });
    await ps.plugin.saveSettings({ languages: ['deu', 'eng'], autoOcr: true });
    const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
      type: 'image/jpeg',
    });
    await ps.person.versions.add({ path: { id: newer }, body: { file } });
    await runOcr(ps, newer);
    await ps.settle();

    expect(await pressed(ps, 'read-again')).toEqual([done]);
  });
});

describe('OCR’s catch-up commands as they read', slow, () => {
  it('read while Auto OCR is off, each document in the languages saved as its item starts', async () => {
    let pages = 0;
    const germanAfterFirst = (steps: PluginJobCode): PluginJobCode => ({
      ...steps,
      async run(item, input, ctx) {
        await steps.run(item, input, ctx);
        // Each letter is one page: once the first one's page is read, German is ticked.
        if (item.includes(':')) pages += 1;
        if (pages === 1)
          await ps.plugin.saveSettings({ languages: ['deu', 'eng'], autoOcr: false });
      },
    });
    await using ps = await startOcr({ settings: englishAutoOff, readDocuments: germanAfterFirst });
    await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');
    await upload(ps, await germanLetterJpg(), 'brief 2.jpg', 'image/jpeg');
    await ps.settle();

    await ps.plugin.pressCommand('read-not-read');
    await ps.settle();

    const [first, second] = documentsOf(ps.jobRuns()[0]?.items);
    expect(await statusOf(ps, String(first))).toMatchObject({ status: 'done', languages: ['eng'] });
    expect(await statusOf(ps, String(second))).toMatchObject({
      status: 'done',
      languages: ['eng', 'deu'],
    });
    expect(await found(ps, 'Größe')).toContain(second);
  });

  it('add no upload made during the run, leave each document as it was until its item starts, and leave the rest as they were when stopped', async () => {
    let newUpload = '';
    const seenWaiting: unknown[] = [];
    const stopAfterFirst = (steps: PluginJobCode): PluginJobCode => ({
      ...steps,
      async run(item, input, ctx) {
        const [, second] = documentsOf(ps.jobRuns()[0]?.items);
        if (!item.includes(':')) {
          newUpload = await png(ps, 'new.png');
          await ps.settle();
          seenWaiting.push(await statusOf(ps, String(second)));
        }
        await steps.run(item, input, ctx);
        // The first document's one page was read.
        if (item.includes(':')) await ps.plugin.disable();
      },
    });
    await using ps = await startOcr({ settings: englishAutoOff, readDocuments: stopAfterFirst });
    await png(ps, 'one.png');
    await png(ps, 'two.png');
    await ps.settle();

    await ps.plugin.pressCommand('read-not-read');
    await ps.settle();

    const [run] = ps.jobRuns();
    expect(run).toMatchObject({ status: 'stopped', itemCount: 3, doneCount: 1 });
    expect(run?.items).not.toContain(newUpload);
    expect(seenWaiting).toMatchObject([{ status: 'skipped', reason: 'auto_ocr_off' }]);
    await ps.plugin.enable();
    const [first, second] = documentsOf(run?.items);
    expect(await statusOf(ps, String(first))).toMatchObject({ status: 'done' });
    expect(await statusOf(ps, String(second))).toMatchObject({
      status: 'skipped',
      reason: 'auto_ocr_off',
    });
    expect(await statusOf(ps, newUpload)).toMatchObject({
      status: 'skipped',
      reason: 'auto_ocr_off',
    });
  });
});

describe('OCR’s Read with OCR list action', slow, () => {
  it('reads exactly the selected documents’ current versions, as asked for, in the current languages, while Auto OCR is off', async () => {
    await using ps = await startOcr({ settings: english });
    const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
    const letter = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');
    const newer = await png(ps);
    const left = await png(ps);
    await ps.settle();
    await ps.plugin.saveSettings({ languages: ['eng', 'deu'], autoOcr: false });
    const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
      type: 'image/jpeg',
    });
    await ps.person.versions.add({ path: { id: newer }, body: { file } });
    await ps.settle();
    expect(await statusOf(ps, newer)).toMatchObject({ status: 'skipped', reason: 'auto_ocr_off' });

    const run = await ps.plugin.startListAction('read-with-ocr', {
      documentIds: [letter, newer],
      by: member,
    });
    await ps.settle();

    expect(ps.jobRuns().filter((each) => each.job === 'read-documents')).toMatchObject([
      {
        id: run.id,
        startedHow: 'list_action',
        startedBy: { name: 'Max Mill' },
        input: {},
        items: [letter, `${letter}:1:1`, newer, `${newer}:2:1`],
        status: 'finished',
        doneCount: 4,
      },
    ]);
    for (const id of [letter, newer]) {
      expect(await statusOf(ps, id)).toMatchObject({
        status: 'done',
        languages: ['eng', 'deu'],
        asked: true,
      });
    }
    expect(await statusOf(ps, left)).toMatchObject({
      status: 'done',
      languages: ['eng'],
      asked: false,
    });
    expect(await found(ps, 'Größe')).toEqual([letter]);
    expect(ps.apiCalls.filter((call) => call.path === '/api/v1/documents')).toEqual([]);
  });

  it('leaves a selected file of a type OCR doesn’t read as it is, with no status of its own, whatever the languages', async () => {
    await using ps = await startOcr({ settings: { languages: ['pol'], autoOcr: true } });
    const receipt = await png(ps);
    const notes = new File(['Shopping list'], 'Notes.txt', { type: 'text/plain' });
    const { id: text } = await ps.person.documents.upload({ body: { file: notes } });
    await ps.settle();

    await ps.plugin.startListAction('read-with-ocr', { documentIds: [receipt, text] });
    await ps.settle();

    expect(ps.jobRuns().filter((each) => each.job === 'read-documents')).toMatchObject([
      { failedItems: [{ item: receipt, error: expect.stringContaining('pol') as string }] },
    ]);
    expect(await statusOf(ps, receipt)).toMatchObject({
      status: 'failed',
      reason: 'language_missing',
    });
    expect(await statusOf(ps, text)).toMatchObject({ status: 'skipped', reason: 'not_supported' });
    expect(await ps.db.select().from(ocrStatuses).where(eq(ocrStatuses.documentId, text))).toEqual(
      [],
    );
  });

  it('is refused to a Viewer, past 1,000 documents and on a document plugins can’t see, starting nothing', async () => {
    await using ps = await startOcr({ settings: english });
    const viewer = await ps.addPerson({ name: 'Vera Vance', role: 'viewer' });
    const receipt = await png(ps);
    const hidden = await png(ps);
    await ps.person.access.setDocumentLimited({ path: { id: hidden }, body: { limited: true } });
    await ps.settle();
    const before = ps.jobRuns().length;

    await expect(
      ps.plugin.startListAction('read-with-ocr', { documentIds: [receipt], by: viewer }),
    ).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    await expect(
      ps.plugin.startListAction('read-with-ocr', {
        documentIds: Array.from({ length: 1001 }, () => crypto.randomUUID()),
      }),
    ).rejects.toMatchObject({ status: 400, code: 'validation_failed' });
    await expect(
      ps.plugin.startListAction('read-with-ocr', { documentIds: [receipt, hidden] }),
    ).rejects.toMatchObject({ status: 404, code: 'document_not_found' });
    expect(ps.jobRuns()).toHaveLength(before);
  });
});
