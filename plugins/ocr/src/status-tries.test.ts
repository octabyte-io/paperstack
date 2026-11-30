// OCR's status when a read keeps failing in a way trying again might help, such as Tesseract
// crashing or going past its time limit, and how a read of many pages keeps one status for the
// whole run. A real `tesseract` can't be made to fail on cue, so here alone the OCR provider is
// swapped for one that throws for its first reads (all of them unless told otherwise) and then
// reads "Words"; the rest is the real thing.
import { orderTiff, receiptPicture } from '@paperstack/config/test-files';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { type Note, noteSentence } from './status-sentences.js';
import { TookTooLong } from './unreadable-image.js';

const failure = vi.hoisted(() => ({
  error: new Error('unset'),
  /** How many reads, from the first, throw `error`. */
  reads: Number.POSITIVE_INFINITY,
  /** How many reads were made so far. */
  made: 0,
}));

vi.mock('./ocr-provider.js', () => ({
  pickProvider: () => ({
    id: 'failing',
    recognize: () => {
      failure.made += 1;
      return failure.made <= failure.reads
        ? Promise.reject(failure.error)
        : Promise.resolve({ text: 'Words', confidence: 1, words: [] });
    },
  }),
}));

beforeEach(() => {
  failure.reads = Number.POSITIVE_INFINITY;
  failure.made = 0;
});

await expectTesseract();

describe('OCR’s status when every try of a read fails', slow, () => {
  it('ends Failed “went wrong” after the 5th try, never showing the raw error', async () => {
    failure.error = new Error('Tesseract crashed reading /var/lib/paperstack/tmp/page-1.png');
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    const answer = await statusOf(ps, id);
    expect(answer).toMatchObject({ status: 'failed', reason: 'went_wrong', finishedAt: null });
    expect(JSON.stringify(answer)).not.toMatch(/crashed|\/var\/lib/);
    // Once to list its page, then once for each of the page's 5 tries.
    const downloads = ps.apiCalls.filter((call) => call.path.endsWith('/download'));
    expect(downloads).toHaveLength(6);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished_with_failures', failedCount: 1 }]);
    // Its log lines name the version by id and the failure by its type only (ids-only rule).
    const failedLines = ps.log.filter((line) => line.message.startsWith('Reading version'));
    expect(failedLines).toHaveLength(5);
    expect(failedLines[0]?.message).toMatch(/^Reading version \S+ failed: an unexpected Error$/);
    expect(JSON.stringify(ps.log)).not.toMatch(/crashed|\/var\/lib/);
  });

  it('ends Failed “took too long” when the last try went past its time limit', async () => {
    failure.error = new TookTooLong('Tesseract took longer than 25 seconds');
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'failed', reason: 'took_too_long' });
  });
});

/** The document a "Read text" run's `input` names. */
const documentOf = (input: unknown) => (input as { documentId: string }).documentId;

describe('OCR’s status for a read of many pages', slow, () => {
  it('gives each page its own 5 tries', async () => {
    failure.error = new Error('Tesseract crashed');
    await using ps = await startOcr();
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'failed', reason: 'went_wrong' });
    // Once to list its 3 pages, then once for each of each page's 5 tries.
    const downloads = ps.apiCalls.filter((call) => call.path.endsWith('/download'));
    expect(downloads).toHaveLength(1 + 3 * 5);
    expect(ps.jobRuns()).toMatchObject([{ failedCount: 3 }]);
  });

  it('is Done only once the last page is read, Reading… while pages are left', async () => {
    failure.reads = 0;
    const seen: unknown[] = [];
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async run(item, input, ctx) {
          await steps.run(item, input, ctx);
          seen.push(((await statusOf(ps, documentOf(input))) as { status: string }).status);
        },
      }),
    });
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(seen).toEqual(['reading', 'reading', 'done']);
    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', pages: 3, hasText: true });
  });

  it('ends Done when only some pages failed, saying how many were read', async () => {
    failure.error = new Error('Tesseract crashed');
    // Page 1's 5 tries fail; pages 2 and 3 are read.
    failure.reads = 5;
    await using ps = await startOcr();
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ failedCount: 1, doneCount: 2 }]);
    const answer = (await statusOf(ps, id)) as unknown as { note: Note };
    expect(answer).toMatchObject({ status: 'done', reason: null, pages: 2 });
    expect(noteSentence(answer.note, 'en')).toBe('Read 2 of 3 pages; 1 page couldn’t be read.');
  });

  it('skips a page still too slow after its last try, and reads the others', async () => {
    failure.error = new TookTooLong('Tesseract took longer than 25 seconds');
    // Page 1's 5 tries take too long; pages 2 and 3 are read.
    failure.reads = 5;
    await using ps = await startOcr();
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      {
        doneCount: 2,
        failedItems: [{ item: '1', error: expect.stringMatching(/too slow to read/) as string }],
      },
    ]);
    const answer = (await statusOf(ps, id)) as unknown as { note: Note };
    expect(answer).toMatchObject({ status: 'done', pages: 2 });
    expect(noteSentence(answer.note, 'en')).toBe('Read 2 of 3 pages; 1 page too slow to read.');
  });
});
