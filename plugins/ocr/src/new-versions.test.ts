// OCR on new versions and restores, on the SDK's test environment with the real Poppler programs
// and `tesseract`: every `version.created` starts an automatic "Read text" run on that version,
// a restore is read again (never copied from the version it came from), older versions' text and
// OCR status stay as they were, and a newer version stops an older version's reading.
import type { HandlerContext, JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { contractScanPdf, lockedPdf, textPdf } from '@paperstack/config/test-files';
import { and, asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { found, pagesOf, pluginTextsOf, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { ocrStatuses } from './data/ocr-statuses.js';

await expectTesseract();

/** A PDF file named `name`, as a person picks it to upload. */
const pdf = (bytes: Uint8Array, name = 'Contract-scan.pdf') =>
  new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

/** Adds `bytes` as a new version of document `id`. */
const addVersion = (ps: TestEnvironment, id: string, bytes: Uint8Array) =>
  ps.person.versions.add({ path: { id }, body: { file: pdf(bytes) } });

/** OCR's status row of version `number` of document `id`, if it has one. */
async function rowOf(ps: TestEnvironment, id: string, number: number) {
  const [row] = await ps.db
    .select()
    .from(ocrStatuses)
    .where(and(eq(ocrStatuses.documentId, id), eq(ocrStatuses.versionNumber, number)));
  return row;
}

/** The version numbers OCR's status rows of document `id` are for, oldest first. */
const rowNumbers = async (ps: TestEnvironment, id: string) =>
  (
    await ps.db
      .select({ number: ocrStatuses.versionNumber })
      .from(ocrStatuses)
      .where(eq(ocrStatuses.documentId, id))
      .orderBy(asc(ocrStatuses.versionNumber))
  ).map(({ number }) => number);

/** The texts plugins handed in for version `number` of document `id`. */
const versionTextsOf = async (ps: TestEnvironment, id: string, number: number) =>
  (await ps.person.versions.getText({ path: { id, number: String(number) } })).pluginTexts;

/** The version number a "Read text" run's input names. */
const numberOf = (input: JsonValue) => (input as { number: number }).number;

/** Each "Read text" run, as the version number it reads, its items and how it ended. */
const runsOf = (ps: TestEnvironment) =>
  ps.jobRuns().map(({ input, items, status }) => ({ number: numberOf(input), items, status }));

/** `ctx`, whose API calls `before` first when it downloads a version's file. */
const downloadingAfter = <C extends HandlerContext>(ctx: C, before: () => Promise<unknown>): C => {
  const versions = new Proxy(ctx.api.versions, {
    get: (target, key, receiver) =>
      key === 'download'
        ? async (...args: Parameters<typeof target.download>) => {
            await before();
            return target.download(...args);
          }
        : (Reflect.get(target, key, receiver) as unknown),
  });
  const api = new Proxy(ctx.api, {
    get: (target, key, receiver) =>
      key === 'versions' ? versions : (Reflect.get(target, key, receiver) as unknown),
  });
  return new Proxy(ctx, {
    get: (target, key, receiver) =>
      key === 'api' ? api : (Reflect.get(target, key, receiver) as unknown),
  });
};

describe('OCR reads each new version on its own', slow, () => {
  it('after version 2 of Contract-scan.pdf, “Glasgow” finds it and “Bristol” doesn’t; version 1’s text and Done row stay', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
    await ps.settle();
    const firstRow = await rowOf(ps, id, 1);
    const [firstText] = await versionTextsOf(ps, id, 1);

    await addVersion(ps, id, await contractScanPdf(2));
    await ps.settle();

    expect(runsOf(ps)).toMatchObject([
      { number: 1, status: 'finished' },
      { number: 2, items: ['1', '2', '3', '4', '5'], status: 'finished' },
    ]);
    expect(await found(ps, 'Glasgow')).toEqual([id]);
    expect(await found(ps, 'Bristol')).toEqual([]);
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.text).toBe('Delivery to Glasgow\n\nClient: Harrowgate Holdings');
    expect(await statusOf(ps, id)).toMatchObject({ versionNumber: 2, status: 'done', pages: 5 });
    expect(firstRow).toMatchObject({ status: 'done', pages: 5 });
    expect(await rowOf(ps, id, 1)).toEqual(firstRow);
    expect(await versionTextsOf(ps, id, 1)).toEqual([firstText]);
    expect(firstText?.text).toBe('Delivery to Bristol\n\nClient: Harrowgate Holdings');
    expect(await pagesOf(ps, id, 1)).toHaveLength(5);
  });

  it('with Auto OCR off, writes a new version Skipped “Auto OCR was off” and starts no run', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
    await ps.settle();
    const firstRow = await rowOf(ps, id, 1);
    await ps.plugin.saveSettings({ languages: ['eng'], autoOcr: false });

    await addVersion(ps, id, await contractScanPdf(2));
    await ps.settle();

    expect(runsOf(ps)).toHaveLength(1);
    expect(await statusOf(ps, id)).toMatchObject({
      versionNumber: 2,
      status: 'skipped',
      reason: 'auto_ocr_off',
    });
    expect(await rowOf(ps, id, 1)).toEqual(firstRow);
    expect(await found(ps, 'Glasgow')).toEqual([]);
  });

  it('a new version of a kind OCR doesn’t read starts nothing', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
    await ps.settle();

    await ps.person.versions.add({
      path: { id },
      body: { file: new File(['Plain notes'], 'notes.txt', { type: 'text/plain' }) },
    });
    await ps.settle();

    expect(runsOf(ps)).toHaveLength(1);
    expect(await rowNumbers(ps, id)).toEqual([1]);
  });
});

describe('OCR reads a restored version again', slow, () => {
  it('reads the restore of a version it read, never copying its text or status', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
    await ps.settle();
    await addVersion(ps, id, await contractScanPdf(2));
    await ps.settle();
    const firstRow = await rowOf(ps, id, 1);

    await ps.person.versions.restore({ path: { id, number: '1' } });
    await ps.settle();

    expect(runsOf(ps).at(-1)).toEqual({
      number: 3,
      items: ['1', '2', '3', '4', '5'],
      status: 'finished',
    });
    expect(await found(ps, 'Bristol')).toEqual([id]);
    expect(await found(ps, 'Glasgow')).toEqual([]);
    expect(await pagesOf(ps, id, 3)).toHaveLength(5);
    const restored = await rowOf(ps, id, 3);
    expect(restored).toMatchObject({ status: 'done', pages: 5, asked: false });
    expect(restored?.versionId).not.toBe(firstRow?.versionId);
    expect(restored?.finishedAt?.getTime()).toBeGreaterThan(firstRow?.finishedAt?.getTime() ?? 0);
    expect(await rowOf(ps, id, 1)).toEqual(firstRow);
  });

  it('reads the restore of a version it never read', async () => {
    await using ps = await startOcr({ enabled: false });
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
    await addVersion(ps, id, await contractScanPdf(2));
    await ps.settle();
    await ps.plugin.enable();

    await ps.person.versions.restore({ path: { id, number: '1' } });
    await ps.settle();

    expect(runsOf(ps)).toMatchObject([{ number: 3, status: 'finished' }]);
    expect(await rowNumbers(ps, id)).toEqual([3]);
    expect(await statusOf(ps, id)).toMatchObject({ versionNumber: 3, status: 'done', pages: 5 });
    expect(await found(ps, 'Bristol')).toEqual([id]);
  });

  it.each([
    ['failed', { languages: ['ell'], autoOcr: true }, 'failed', 'language_missing'],
    ['was skipped', { languages: ['eng'], autoOcr: false }, 'skipped', 'auto_ocr_off'],
  ])(
    'reads the restore of a version whose read %s, with today’s settings',
    async (_how, settingsThen, status, reason) => {
      await using ps = await startOcr();
      await ps.plugin.saveSettings(settingsThen);
      const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');
      await ps.settle();
      const firstRow = await rowOf(ps, id, 1);
      expect(firstRow).toMatchObject({ status, reason });
      await ps.plugin.saveSettings({ languages: ['eng'], autoOcr: true });
      await addVersion(ps, id, await contractScanPdf(2));
      await ps.settle();

      await ps.person.versions.restore({ path: { id, number: '1' } });
      await ps.settle();

      expect(await statusOf(ps, id)).toMatchObject({ versionNumber: 3, status: 'done', pages: 5 });
      expect(await found(ps, 'Bristol')).toEqual([id]);
      expect(await rowOf(ps, id, 1)).toEqual(firstRow);
    },
  );

  it.each([
    ['failed', lockedPdf, 'failed', 'pdf_unopenable'],
    ['skipped', textPdf, 'skipped', 'has_text'],
  ])(
    'reads the restore of a version whose read %s, again from its file',
    async (_how, make, status, reason) => {
      await using ps = await startOcr();
      const id = await upload(ps, make(), 'Contract-scan.pdf', 'application/pdf');
      await ps.settle();
      const firstRow = await rowOf(ps, id, 1);
      expect(firstRow).toMatchObject({ status, reason });
      await addVersion(ps, id, await contractScanPdf(2));
      await ps.settle();

      await ps.person.versions.restore({ path: { id, number: '1' } });
      await ps.settle();

      expect(runsOf(ps).map(({ number }) => number)).toEqual([1, 2, 3]);
      const restored = await rowOf(ps, id, 3);
      expect(restored).toMatchObject({ status, reason });
      expect(restored?.versionId).not.toBe(firstRow?.versionId);
      expect(await rowOf(ps, id, 1)).toEqual(firstRow);
      expect(await pluginTextsOf(ps, id)).toEqual([]);
      expect(await found(ps, 'Glasgow')).toEqual([]);
    },
  );
});

describe('A newer version stops an older reading', slow, () => {
  it('reads no more pages of version 1, which is Skipped “A newer version was added” and keeps its text', async () => {
    let id = '';
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async run(item, input, ctx) {
          await steps.run(item, input, ctx);
          // Version 2 is added once page 2 of version 1 has been read.
          if (numberOf(input) === 1 && item === '2') {
            await addVersion(ps, id, await contractScanPdf(2));
          }
        },
      }),
    });
    id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    await ps.settle();

    expect(await pagesOf(ps, id, 1)).toMatchObject([{ page: 1 }, { page: 2 }]);
    expect(await rowOf(ps, id, 1)).toMatchObject({
      status: 'skipped',
      reason: 'newer_version',
    });
    expect(await versionTextsOf(ps, id, 1)).toMatchObject([{ text: 'Delivery to Bristol' }]);
    expect(runsOf(ps)).toMatchObject([
      { number: 1, status: 'finished' },
      { number: 2, status: 'finished' },
    ]);
    expect(await statusOf(ps, id)).toMatchObject({ versionNumber: 2, status: 'done', pages: 5 });
    expect(await found(ps, 'Glasgow')).toEqual([id]);
    expect(await found(ps, 'Bristol')).toEqual([]);
  });

  it('lets a page already being read finish, reading that exact version even once it is no longer current', async () => {
    let id = '';
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        // Version 2 is added after page 2 of version 1 was checked current, as it downloads.
        run: (item, input, ctx) =>
          steps.run(
            item,
            input,
            numberOf(input) === 1 && item === '2'
              ? downloadingAfter(ctx, async () => addVersion(ps, id, await contractScanPdf(2)))
              : ctx,
          ),
      }),
    });
    id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    await ps.settle();

    expect(await pagesOf(ps, id, 1)).toMatchObject([
      { page: 1 },
      { page: 2, text: 'Delivery to Bristol' },
    ]);
    expect(await versionTextsOf(ps, id, 1)).toMatchObject([{ text: 'Delivery to Bristol' }]);
    expect(await rowOf(ps, id, 1)).toMatchObject({ status: 'skipped', reason: 'newer_version' });
    expect(await found(ps, 'Glasgow')).toEqual([id]);
  });
});
