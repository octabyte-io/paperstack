// OCR's `run-ocr` call ("Run OCR" in its section), on the SDK's test environment with the real
// `tesseract` and `vipsthumbnail`: a person asks OCR to read the document's current version again,
// and the call answers the new status at once while the read runs in the background.
import type { PluginJobCode, JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { receiptPicture, solidPng, wordFile } from '@paperstack/config/test-files';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { ocrStatuses } from './data/ocr-statuses.js';
import { pageTexts } from './data/page-texts.js';
import type { SkippedReason } from './status-codes.js';
import { UnreadableImage } from './unreadable-image.js';
import { found, pluginTextsOf, runOcr, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Whether a "Read text" run's input says a person asked for it. */
const asked = (input: JsonValue) => (input as { how?: string }).how === 'asked';

/** The version a run reads, as OCR keeps its pages' words. */
const versionOf = (input: JsonValue) => {
  const { documentId, number } = input as { documentId: string; number: number };
  return { documentId, versionNumber: number };
};

/**
 * "Read text" steps that, on an automatic read only, stand in for a second page reading `words`,
 * so the first read's text holds a word the asked-for read never finds.
 */
const firstReadAlsoFinds =
  (words: string) =>
  (steps: PluginJobCode): PluginJobCode => ({
    ...steps,
    async items(input, ctx) {
      const items = (await steps.items?.(input, ctx)) ?? [];
      if (!asked(input)) {
        await ctx.db.insert(pageTexts).values({ ...versionOf(input), page: 2, text: words });
      }
      return items;
    },
  });

/** OCR's status row of document `id`, as kept. */
const rowOf = async (ps: TestEnvironment, id: string) => {
  const [row] = await ps.db.select().from(ocrStatuses).where(eq(ocrStatuses.documentId, id));
  return row;
};

/** Writes document `id`'s version 1 as skipped for `reason`, as an automatic read that skips it writes it. */
const markSkipped = (ps: TestEnvironment, id: string, reason: SkippedReason) =>
  ps.db
    .update(ocrStatuses)
    .set({ status: 'skipped', reason })
    .where(eq(ocrStatuses.documentId, id));

describe('OCR’s Run OCR call', slow, () => {
  it('answers Waiting at once for a Member, asked for, then Done after the read', async () => {
    await using ps = await startOcr();
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });
    const id = await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');
    await ps.settle();

    const answer = await runOcr(ps, id, omar);

    expect(answer).toMatchObject({ status: 'waiting', asked: true, canRun: true, hasText: true });
    await ps.settle();
    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', asked: true, hasText: true });
    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-text', input: { how: 'automatic' }, status: 'finished' },
      { job: 'read-text', input: { documentId: id, number: 1, how: 'asked' }, status: 'finished' },
    ]);
  });

  it('reads a version OCR never read', async () => {
    await using ps = await startOcr({ enabled: false });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.plugin.enable();

    expect(await runOcr(ps, id)).toMatchObject({ status: 'waiting', asked: true });
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', hasText: true });
    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it.each<SkippedReason>(['has_text', 'auto_ocr_off'])(
    'reads a file skipped as %s',
    async (reason) => {
      await using ps = await startOcr();
      const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
      await ps.settle();
      await markSkipped(ps, id, reason);

      expect(await runOcr(ps, id)).toMatchObject({ status: 'waiting', reason: null });
      await ps.settle();

      expect(await statusOf(ps, id)).toMatchObject({ status: 'done', reason: null });
    },
  );

  it.each<[SkippedReason, string]>([
    ['too_big', 'The file is too big.'],
    ['too_many_pages', 'The file has too many pages.'],
  ])(
    'refuses a file skipped as %s with its sentence, starting nothing',
    async (reason, sentence) => {
      await using ps = await startOcr();
      const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
      await ps.settle();
      await markSkipped(ps, id, reason);
      const before = await rowOf(ps, id);

      await expect(runOcr(ps, id)).rejects.toMatchObject({
        code: 'plugin_call_failed',
        detail: sentence,
      });
      expect(await rowOf(ps, id)).toEqual(before);
      expect(ps.jobRuns()).toHaveLength(1);
    },
  );

  it('refuses a kind of file OCR never reads, starting nothing', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, wordFile(), 'Letter.docx', docx);
    await ps.settle();

    await expect(runOcr(ps, id)).rejects.toMatchObject({
      detail: 'OCR doesn’t read this kind of file.',
    });
    expect(ps.jobRuns()).toEqual([]);
    expect(await ps.db.select().from(ocrStatuses)).toEqual([]);
  });

  it('joins the run already waiting on a second press: one run reads', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();

    await runOcr(ps, id);
    expect(await runOcr(ps, id)).toMatchObject({ status: 'waiting' });
    await ps.settle();

    expect(ps.jobRuns().filter((run) => asked(run.input))).toHaveLength(1);
    expect(await statusOf(ps, id)).toMatchObject({ status: 'done' });
  });

  it('answers “Too many runs waiting” and leaves the row as it was', async () => {
    await using ps = await startOcr({
      runOcr: (call) => (facts, ctx) =>
        call(facts, {
          ...ctx,
          jobs: { start: () => Promise.reject(new Error('Too many runs waiting')) },
        }),
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const before = await rowOf(ps, id);

    await expect(runOcr(ps, id)).rejects.toMatchObject({
      detail: 'Too many runs waiting, try again later',
    });
    expect(await rowOf(ps, id)).toEqual(before);
  });

  it('answers “Too many runs waiting” and writes no row for a version OCR never read', async () => {
    await using ps = await startOcr({
      enabled: false,
      runOcr: (call) => (facts, ctx) =>
        call(facts, {
          ...ctx,
          jobs: { start: () => Promise.reject(new Error('Too many runs waiting')) },
        }),
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.plugin.enable();

    await expect(runOcr(ps, id)).rejects.toMatchObject({
      detail: 'Too many runs waiting, try again later',
    });
    expect(await ps.db.select().from(ocrStatuses)).toEqual([]);
  });
});

describe('OCR’s text while it reads again', slow, () => {
  it('keeps the earlier words findable while waiting, and replaces them once read', async () => {
    await using ps = await startOcr({ readText: firstReadAlsoFinds('Harrowgate') });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();

    await runOcr(ps, id);
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
    await ps.settle();

    expect(await found(ps, 'Harrowgate')).toEqual([]);
    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('keeps the earlier words when the new read fails', async () => {
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        run: (item, input, ctx) =>
          steps.run(item, input, asked(input) ? { ...ctx, api: failingDownloads(ctx.api) } : ctx),
      }),
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();

    await runOcr(ps, id);
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'failed', hasText: true });
    expect(await found(ps, 'Starbucks')).toEqual([id]);
  });

  it('clears the earlier words, from the section and from search, when the new read finds none', async () => {
    await using ps = await startOcr({ readText: firstReadAlsoFinds('Harrowgate') });
    const id = await upload(ps, await solidPng(600, 400, '#ffffff'), 'blank.png', 'image/png');
    await ps.settle();
    expect(await statusOf(ps, id)).toMatchObject({ hasText: true });

    await runOcr(ps, id);
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', hasText: false });
    expect(await found(ps, 'Harrowgate')).toEqual([]);
    expect(await pluginTextsOf(ps, id)).toMatchObject([{ plugin: 'ocr', text: '' }]);
  });
});

describe('who OCR’s Run OCR call answers', slow, () => {
  it('refuses a Viewer with 403 not_allowed, changing nothing', async () => {
    await using ps = await startOcr();
    const vera = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    const before = await rowOf(ps, id);

    await expect(runOcr(ps, id, vera)).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    expect(await rowOf(ps, id)).toEqual(before);
    expect(ps.jobRuns()).toHaveLength(1);
  });

  it('refuses a Member with only View on the document through its folder, changing nothing', async () => {
    await using ps = await startOcr();
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });
    const { user } = await omar.me.get();
    const folder = await ps.person.folders.create({ body: { name: 'Receipts', parentId: null } });
    await ps.person.access.setFolderPerson({
      path: { id: folder.id, userId: user.id },
      body: { level: 'view' },
    });
    const file = new File([new Uint8Array(await receiptPicture('png'))], 'receipt.png', {
      type: 'image/png',
    });
    const { id } = await ps.person.documents.upload({
      query: { folder: folder.id },
      body: { file },
    });
    await ps.settle();
    const before = await rowOf(ps, id);

    expect(await statusOf(ps, id, omar)).toMatchObject({ status: 'done' });
    await expect(runOcr(ps, id, omar)).rejects.toMatchObject({ code: 'document_not_found' });
    expect(await rowOf(ps, id)).toEqual(before);
    expect(ps.jobRuns()).toHaveLength(1);
  });

  it('refuses a document the person can’t see, or one limited away from plugins, as an unknown one', async () => {
    await using ps = await startOcr();
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    const before = await rowOf(ps, id);
    const notFound = { status: 404, code: 'document_not_found' };

    await expect(runOcr(ps, id, omar)).rejects.toMatchObject(notFound);
    await expect(runOcr(ps, id)).rejects.toMatchObject(notFound);
    await expect(runOcr(ps, crypto.randomUUID())).rejects.toMatchObject(notFound);
    expect(await rowOf(ps, id)).toEqual(before);
    expect(ps.jobRuns()).toHaveLength(1);
  });
});

/** `api` whose version downloads fail as a file no program can open. */
function failingDownloads<T extends object>(api: T): T {
  return new Proxy(api, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (key !== 'versions') return value;
      return new Proxy(value as object, {
        get(versions, name) {
          if (name === 'download') {
            return () => Promise.reject(new UnreadableImage('The file can’t be read as an image'));
          }
          return Reflect.get(versions, name, versions) as unknown;
        },
      });
    },
  });
}
