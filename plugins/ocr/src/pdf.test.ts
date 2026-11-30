// OCR reading PDFs on the SDK's test environment, with the real Poppler programs (`pdfinfo`,
// `pdftotext`, `pdftoppm`) and `tesseract`: a scanned page is read, a page that already has typed
// text is left alone (unless a person asked), and a PDF that can't be opened fails at once. Every
// program OCR starts is watched, so a test can check what ran and with which words.
import type { SpawnOptions } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PluginJobCode, JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import {
  contractScanPdf,
  giantPagePdf,
  lockedPdf,
  mixedPdf,
  realPdf,
  textPdf,
} from '@paperstack/config/test-files';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { found, pagesOf, pluginTextsOf, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { dpiFor, isEnoughText, pdfPages } from './pdf-pages.js';

/** Each program OCR started: its path, its words and how it was started. */
const started = vi.hoisted(
  () => [] as { path: string; args: readonly string[]; options: SpawnOptions }[],
);

vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (path: string, args: readonly string[], options: SpawnOptions) => {
      started.push({ path, args, options });
      return real.spawn(path, args, options);
    },
  };
});

await expectTesseract();

beforeEach(() => {
  started.length = 0;
});

/** The programs started, by name. */
const ran = (name: string) => started.filter(({ path }) => path.endsWith(`/${name}`));

/** The pages read by `pdftoppm`, in the order drawn. */
const pagesDrawn = () => ran('pdftoppm').map(({ args }) => Number(args[args.indexOf('-f') + 1]));

/** OCR with its "Read text" runs read as a person asked for them. */
const askedFor = (steps: PluginJobCode): PluginJobCode => {
  const asked = (input: JsonValue) => ({ ...(input as object), how: 'asked' });
  return {
    items: (input, ctx) => steps.items?.(asked(input), ctx) ?? Promise.resolve([]),
    run: (item, input, ctx) => steps.run(item, asked(input), ctx),
  };
};

describe('OCR reads a scanned PDF page by page', slow, () => {
  it('lists all 5 pages of Contract-scan.pdf and hands in their words in page order', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-text', items: ['1', '2', '3', '4', '5'], status: 'finished', failedItems: [] },
    ]);
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
    expect(await found(ps, 'Bristol')).toEqual([id]);
    const [handedIn] = await pluginTextsOf(ps, id);
    // Pages 1, 3 and 5 are blank: page 2's words, a blank line, then page 4's.
    expect(handedIn?.text).toMatch(/^Delivery to Bristol\n\nClient: Harrowgate Holdings$/);
    expect(pagesDrawn()).toEqual([1, 2, 3, 4, 5]);
  });

  it('is found by its first pages while later pages are still to be read', async () => {
    const before: Record<string, string[]> = {};
    await using ps = await startOcr({
      readText: (steps) => ({
        ...steps,
        async run(item, input, ctx) {
          if (item === '4') {
            before.Bristol = await found(ps, 'Bristol');
            before.Harrowgate = await found(ps, 'Harrowgate');
          }
          await steps.run(item, input, ctx);
        },
      }),
    });
    const id = await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf');

    await ps.settle();

    expect(before).toEqual({ Bristol: [id], Harrowgate: [] });
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
  });

  it('leaves a typed PDF alone: nothing listed, nothing handed in, no Tesseract', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, textPdf(), 'Invoice.pdf', 'application/pdf');
    // Core's file text, as PaperStack reads it from the PDF.
    ps.setText(id, 'Quarterly report for the year 2026\n\nSigned by the harbourmaster');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ job: 'read-text', items: [], status: 'finished' }]);
    expect(await pluginTextsOf(ps, id)).toEqual([]);
    expect(ran('tesseract')).toEqual([]);
    expect(ran('pdftoppm')).toEqual([]);
    expect(await found(ps, 'harbourmaster')).toEqual([id]);
  });

  it('reads only the scanned page of a mixed PDF, never copying the typed one', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await mixedPdf(), 'Signed contract.pdf', 'application/pdf');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ items: ['2'], status: 'finished', failedItems: [] }]);
    expect(pagesDrawn()).toEqual([2]);
    expect(await pagesOf(ps, id)).toMatchObject([{ page: 2 }]);
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.text).toBe('Client: Harrowgate Holdings');
  });

  it('reads every page of a typed PDF when a person asked for the read', async () => {
    await using ps = await startOcr({ readText: askedFor });
    const id = await upload(ps, textPdf(), 'Invoice.pdf', 'application/pdf');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ items: ['1', '2'], status: 'finished' }]);
    expect(ran('pdftotext')).toEqual([]);
    expect(ran('tesseract')).toHaveLength(2);
    expect(await found(ps, 'harbourmaster')).toEqual([id]);
  });
});

describe('OCR on a PDF that can’t be opened', slow, () => {
  it.each([
    ['locked by a password', lockedPdf],
    ['broken', () => realPdf(2_000)],
  ])('fails the run of a PDF %s at once, trying no password', async (_name, make) => {
    await using ps = await startOcr();
    const id = await upload(ps, make(), 'Locked.pdf', 'application/pdf');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      {
        status: 'failed',
        problem: expect.stringContaining(
          'Can’t open the PDF (broken or password-protected)',
        ) as string,
      },
    ]);
    // Opened once, by the listing step: never tried again, never with a password.
    expect(started.map(({ path }) => path)).toEqual(['/usr/bin/pdfinfo']);
    expect(started.flatMap(({ args }) => args).filter((arg) => /pw$/.test(arg))).toEqual([]);
    expect(await statusOf(ps, id)).toMatchObject({ status: 'failed', reason: 'pdf_unopenable' });
  });
});

describe('OCR’s Poppler programs', slow, () => {
  it('run by fixed path with no shell, given the temp file, never the document’s name', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ocr-pdf-name-'));
    const marker = join(folder, 'ran');
    try {
      await using ps = await startOcr();
      const name = `contract $(touch ${marker}); touch ${marker}.pdf`;
      const id = await upload(ps, await mixedPdf(), name, 'application/pdf');

      await ps.settle();

      expect(await found(ps, 'Harrowgate')).toEqual([id]);
      const poppler = started.filter(({ path }) => /\/pdf(info|totext|toppm)$/.test(path));
      expect(new Set(poppler.map(({ path }) => path))).toEqual(
        new Set(['/usr/bin/pdfinfo', '/usr/bin/pdftotext', '/usr/bin/pdftoppm']),
      );
      const tempFile = new RegExp(`^${join(tmpdir(), 'paperstack-ocr')}/\\d+/try-[^/]+/version$`);
      for (const { args, options } of poppler) {
        expect(options.shell).toBe(false);
        expect(args.filter((arg) => arg.startsWith('/'))).toEqual([
          expect.stringMatching(tempFile) as string,
        ]);
        expect(args.join(' ')).not.toContain('contract');
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe('Drawing a PDF page', slow, () => {
  /** Draws page 1 of `pdf` as OCR does, and answers the picture's width and height in pixels. */
  async function drawn(pdf: Uint8Array) {
    const folder = await mkdtemp(join(tmpdir(), 'ocr-draw-'));
    try {
      await writeFile(join(folder, 'version'), pdf);
      const png = Buffer.from(
        await pdfPages.drawPage(join(folder, 'version'), 1, AbortSignal.timeout(20_000)),
      );
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  it('caps the long side at 3,500 px when the page claims to be giant', async () => {
    const { width, height } = await drawn(giantPagePdf());

    // 14,173 by 842 points: about 5 metres wide.
    expect(width).toBe(3_500);
    expect(height).toBeLessThan(210);
  });

  it('draws a small page at 300 DPI, never more', async () => {
    // Contract-scan.pdf's page is a postcard, 1,748 x 1,240 pixels at 300 DPI.
    const { width, height } = await drawn(await contractScanPdf(1));

    expect({ width, height }).toEqual({ width: 1_748, height: 1_240 });
  });

  // Asked of the DPI choice itself, an exception to testing from the outside: no A4 sample PDF exists,
  // and the two drawings above prove the choice reaches the picture.
  it('lowers the DPI of an A4 page, 3,509 px tall at 300 DPI, to fit 3,500 px', () => {
    expect(dpiFor(595, 842)).toBeLessThan(300);
    expect(Math.ceil((842 * dpiFor(595, 842)) / 72)).toBeLessThanOrEqual(3_500);
    expect(dpiFor(100, 50)).toBe(300);
  });
});

// Asked of the letter count itself, an exception to testing from the outside: a PDF per edge case
// would cost a Poppler run each, and the PDF tests above prove the check reaches the run.
describe('A page already has text', () => {
  it('when its typed text holds at least 20 letters or digits, spaces and punctuation aside', () => {
    expect(isEnoughText('Quarterly report, 2026!')).toBe(false);
    expect(isEnoughText('Quarterly report for 2026')).toBe(true);
    expect(isEnoughText('Page 3')).toBe(false);
    expect(isEnoughText('— Scanned with an app — Page 12 / 40 —')).toBe(true);
    expect(isEnoughText('. . . . . . . . . . . . . . . . . . . . . . 1')).toBe(false);
  });
});
