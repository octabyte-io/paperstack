// OCR's "Read text" job, page by page, on the SDK's test environment with the real `tesseract` and
// `vipsthumbnail`. A JPG or PNG is one page, so where a test needs a version of more pages it wraps
// the job's steps to save the other pages' words as OCR saves them, standing in for pages read by
// earlier items of the same run.
import type { JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import { receiptPicture } from '@paperstack/config/test-files';
import { describe, expect, it } from 'vitest';

import { callsOf, found, pagesOf, pluginTextsOf, slow, startOcr, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { pageTexts } from './data/page-texts.js';

await expectTesseract();

/** The version a run reads, as OCR keeps its pages' words. */
const versionOf = (input: JsonValue) => {
  const { documentId, number } = input as { documentId: string; number: number };
  return { documentId, versionNumber: number };
};

/** The parts of a plugin text, split at its blank lines. */
const partsOf = (text: string | undefined) => (text ?? '').split('\n\n');

describe('OCR’s Read text job, page by page', slow, () => {
  it('lists one page for a PNG, and keeps its words as that version’s page 1', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ job: 'read-text', items: ['1'], status: 'finished' }]);
    const pages = await pagesOf(ps, id);
    expect(pages).toMatchObject([
      { page: 1, text: expect.stringContaining('Starbucks') as string },
    ]);
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.text).toBe(pages[0]?.text);
  });

  it('hands in every page read so far, in page order with a blank line between, a failed page missing', async () => {
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async items(input, ctx) {
          const items = (await steps.items?.(input, ctx)) ?? [];
          // Pages 4 and 2 were read before page 1; page 3 failed, so it has no words kept.
          await ctx.db.insert(pageTexts).values([
            { ...versionOf(input), page: 4, text: 'Order 4471' },
            { ...versionOf(input), page: 2, text: 'Delivery to Bristol' },
          ]);
          return items;
        },
      }),
    });
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    await ps.settle();

    const [handedIn] = await pluginTextsOf(ps, id);
    const parts = partsOf(handedIn?.text);
    expect(parts.slice(-2)).toEqual(['Delivery to Bristol', 'Order 4471']);
    expect(parts.slice(0, -2).join('\n\n')).toContain('Starbucks');
    expect(await found(ps, '4471')).toEqual([id]);
  });

  it('replaces the words of an earlier read of the version', async () => {
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async items(input, ctx) {
          await ctx.db.insert(pageTexts).values([
            { ...versionOf(input), page: 1, text: 'Glasgow' },
            { ...versionOf(input), page: 2, text: 'Harrowgate' },
          ]);
          return (await steps.items?.(input, ctx)) ?? [];
        },
      }),
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(await pagesOf(ps, id)).toMatchObject([
      { page: 1, text: expect.stringContaining('Starbucks') as string },
    ]);
    expect(await found(ps, 'Harrowgate')).toEqual([]);
    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('after a restart in the middle of a page, reads that page again and keeps the pages done', async () => {
    let tries = 0;
    await using ps = await startOcr({
      readText: (steps) => ({
        async items(input, ctx) {
          const items = (await steps.items?.(input, ctx)) ?? [];
          // Page 2 was read and handed in before the plugin process restarted.
          await ctx.db
            .insert(pageTexts)
            .values({ ...versionOf(input), page: 2, text: 'Delivery to Bristol' });
          return items;
        },
        async run(item, input, ctx) {
          tries += 1;
          if (tries === 1) throw new Error('The plugin process restarted');
          await steps.run(item, input, ctx);
        },
      }),
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', doneCount: 1, failedItems: [] }]);
    expect(await pagesOf(ps, id)).toMatchObject([
      { page: 1, text: expect.stringContaining('Starbucks') as string },
      { page: 2, text: 'Delivery to Bristol' },
    ]);
    expect(await found(ps, 'Bristol')).toEqual([id]);
    expect(callsOf(ps).filter((call) => call.includes('plugin-text'))).toHaveLength(1);
  });
});

describe('OCR’s page words', slow, () => {
  it('are gone once the document is deleted for good, while another’s stay', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    const kept = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.settle();

    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id } });
    await ps.settle();

    expect(await pagesOf(ps, id)).toEqual([]);
    expect(await pagesOf(ps, kept)).toMatchObject([{ page: 1 }]);
  });
});
