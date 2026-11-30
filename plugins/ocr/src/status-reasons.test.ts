// OCR's status and reason for each kind of file it reads, on the SDK's test environment with the
// real Poppler programs, libvips and `tesseract`: how many pages a run read, how many already had
// text, were too big or past the page limit, all said in the version's OCR status row as fixed
// codes, never raw errors.
import type { SpawnOptions } from 'node:child_process';

import {
  brokenJpg,
  contractScanPdf,
  faxTiff,
  hugeHeaderPng,
  lockedPdf,
  mixedPdf,
  orderTiff,
  pagesPdf,
  textPdf,
  tooBigTiff,
  withHugeTiffPage,
} from '@paperstack/config/test-files';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ocrStatuses } from './data/ocr-statuses.js';
import { failedSentence, type Note, noteSentence, skippedSentence } from './status-sentences.js';
import {
  found,
  pluginTextsOf,
  slow,
  startOcr,
  statusOf,
  untilCalled,
  upload,
} from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

/** Each program OCR started: its path and its words. */
const started = vi.hoisted(() => [] as { path: string; args: readonly string[] }[]);

vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (path: string, args: readonly string[], options: SpawnOptions) => {
      started.push({ path, args });
      return real.spawn(path, args, options);
    },
  };
});

await expectTesseract();

beforeEach(() => {
  started.length = 0;
});

/** What OCR's `status` call answers, as far as these tests look. */
interface Answer {
  readonly status: string;
  readonly reason: string | null;
  readonly note: Note | null;
  readonly pages: number | null;
}

/** The status of document `id` and its reason, as the "OCR" section says it in English. */
async function reasonOf(ps: Parameters<typeof statusOf>[0], id: string) {
  const answer = (await statusOf(ps, id)) as unknown as Answer;
  const reason =
    answer.status === 'failed'
      ? failedSentence(answer.reason)
      : answer.status === 'skipped'
        ? skippedSentence(answer.reason)
        : answer.note === null
          ? null
          : (noteSentence(answer.note, 'en') ?? null);
  return { status: answer.status, reason, pages: answer.pages };
}

describe('OCR’s status and reason for each sample file', slow, () => {
  it('Contract-scan.pdf: Done, 5 pages', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    await ps.settle();

    expect(await reasonOf(ps, id)).toEqual({ status: 'done', reason: null, pages: 5 });
  });

  it('Order.tiff: Done, 3 pages', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(await reasonOf(ps, id)).toEqual({ status: 'done', reason: null, pages: 3 });
  });

  it('a typed PDF: Skipped “Already has text”, nothing handed in', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, textPdf(), 'Invoice.pdf', 'application/pdf');

    await ps.settle();

    expect(await reasonOf(ps, id)).toMatchObject({
      status: 'skipped',
      reason: 'Already has text.',
    });
    expect(ps.jobRuns()).toMatchObject([{ items: [], status: 'finished' }]);
    expect(await pluginTextsOf(ps, id)).toEqual([]);
  });

  it('a mixed PDF: Done, “Read 1 of 2 pages; 1 already had text”', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await mixedPdf(), 'Signed contract.pdf', 'application/pdf');

    await ps.settle();

    expect(await reasonOf(ps, id)).toEqual({
      status: 'done',
      reason: 'Read 1 of 2 pages; 1 already had text.',
      pages: 1,
    });
  });

  it('a TIFF with a page too big: Done, “Read 2 of 3 pages; 1 page too big”', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await tooBigTiff(), 'too-big.tif', 'image/tiff');

    await ps.settle();

    expect(await reasonOf(ps, id)).toEqual({
      status: 'done',
      reason: 'Read 2 of 3 pages; 1 page too big.',
      pages: 2,
    });
  });

  it('a locked PDF: Failed, “Can’t open the PDF (broken or password-protected)”', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, lockedPdf(), 'Locked.pdf', 'application/pdf');

    await ps.settle();

    expect(await reasonOf(ps, id)).toMatchObject({
      status: 'failed',
      reason: 'Can’t open the PDF (broken or password-protected).',
    });
  });

  it.each([
    ['a broken JPG', () => brokenJpg(), 'image/jpeg'],
    // libvips can't even count the pages of a TIFF whose only page claims 400 megapixels.
    [
      'a TIFF whose one page is huge',
      async () => withHugeTiffPage(await faxTiff(['order']), 1),
      'image/tiff',
    ],
  ])('a file where no page could be read, %s: Failed', async (_name, make, type) => {
    await using ps = await startOcr();
    const id = await upload(ps, await make(), 'scan', type);

    await ps.settle();

    expect(await reasonOf(ps, id)).toMatchObject({
      status: 'failed',
      reason: 'The file couldn’t be opened.',
    });
  });

  it('a file whose every page is too big: Failed, “The page is too big to read”', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await hugeHeaderPng(), 'huge.png', 'image/png');

    await ps.settle();

    expect(await reasonOf(ps, id)).toMatchObject({
      status: 'failed',
      reason: 'The page is too big to read (over 100 megapixels).',
    });
  });

  it('never saves raw error text as a reason or note', async () => {
    await using ps = await startOcr();
    await upload(ps, await tooBigTiff(), 'too-big.tif', 'image/tiff');
    await upload(ps, lockedPdf(), 'Locked.pdf', 'application/pdf');
    await upload(ps, await hugeHeaderPng(), 'huge.png', 'image/png');
    await upload(ps, withHugeTiffPage(await faxTiff(['order']), 1), 'huge.tif', 'image/tiff');

    await ps.settle();

    const rows = await ps.db
      .select({ reason: ocrStatuses.reason, note: ocrStatuses.note })
      .from(ocrStatuses);
    for (const { reason, note } of rows) {
      for (const code of [reason, note]) {
        if (code !== null) expect(code).toMatch(/^[a-z_]+$/);
      }
    }
    expect(rows.map(({ reason }) => String(reason)).toSorted()).toEqual([
      'file_unreadable',
      'null',
      'page_too_big',
      'pdf_unopenable',
    ]);
    expect(rows.map(({ note }) => note)).toContain('some_pages');
  });
});

describe('OCR’s status while a run goes', slow, () => {
  it('is Waiting once the run starts, then Reading… with the page count', async () => {
    let waiting: unknown;
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async items(input, ctx) {
          waiting = await statusOf(ps, (input as { documentId: string }).documentId);
          return steps.items?.(input, ctx) ?? [];
        },
      }),
    });
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    const settled = ps.settle();
    // The listing step's download, then page 1's.
    await untilCalled(ps, new RegExp(`${id}/versions/1/download 200$`), 2);
    const reading = await statusOf(ps, id);
    await settled;

    expect(waiting).toMatchObject({ status: 'waiting', asked: false });
    expect(reading).toMatchObject({ status: 'reading', pages: 5, asked: false });
  });
});

describe('OCR on a file of more than 500 pages', slow, () => {
  it('looks at the first 500 pages only, reading the file in part', async () => {
    await using ps = await startOcr();
    const filler = Array.from({ length: 499 }, (_, at) => ({
      typed: `Filler page ${String(at + 1)} of the delivery records, typed`,
    }));
    const pdf = await pagesPdf([...filler, { scanned: 'bristol' }, { scanned: 'glasgow' }]);
    const id = await upload(ps, pdf, 'Deliveries.pdf', 'application/pdf');

    await ps.settle();

    expect(await found(ps, 'Bristol')).toEqual([id]);
    expect(await found(ps, 'Glasgow')).toEqual([]);
    const pagesTouched = started
      .filter(({ path }) => /\/pdf(totext|toppm)$/.test(path))
      .map(({ args }) => Number(args[args.indexOf('-f') + 1]));
    expect(Math.max(...pagesTouched)).toBe(500);
    expect(pagesTouched).not.toContain(501);
    expect(await reasonOf(ps, id)).toEqual({
      status: 'done',
      reason: 'Read 1 of the first 500 of 501 pages (most is 500); 499 already had text.',
      pages: 1,
    });
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.cut).toBe(false);
    const { cut } = await ps.person.documents.getText({ path: { id } });
    expect(cut).toBe(false);
  }, 240_000);
});
