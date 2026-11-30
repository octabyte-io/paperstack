// OCR's catch-up commands and its "Read with OCR" list action read long files whole, each try of
// a job item reading at most one page, so no file outlasts a try's 30-second limit however many
// pages it has (up to the 500 looked at), as the automatic read does. The test environment has no
// time limit, so a try that runs Tesseract more than once is failed here, as the limit would fail
// it on a file long enough; the programs OCR runs are watched to tell.
import type { SpawnOptions } from 'node:child_process';

import type { PluginJobCode } from '@octabyte-io/paperstack-plugin-sdk';
import { contractScanPdf, orderTiff } from '@paperstack/config/test-files';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { found, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

/** How many times OCR ran `tesseract` so far. */
const tesseractRuns = vi.hoisted(() => ({ count: 0 }));

vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (path: string, args: readonly string[], options: SpawnOptions) => {
      if (path.endsWith('tesseract') && !args.includes('--list-langs')) tesseractRuns.count += 1;
      return real.spawn(path, args, options);
    },
  };
});

beforeEach(() => {
  tesseractRuns.count = 0;
});

await expectTesseract();

/**
 * Wraps "Read documents" so a try of an item that read more than one page fails, as one that
 * outlasted its time limit does (its work so far kept, the try thrown).
 */
const onePagePerTry = (steps: PluginJobCode): PluginJobCode => ({
  ...steps,
  async run(item, input, ctx) {
    const before = tesseractRuns.count;
    await steps.run(item, input, ctx);
    if (tesseractRuns.count - before > 1) throw new Error('It took longer than 30 seconds.');
  },
});

const longFiles = async (ps: Awaited<ReturnType<typeof startOcr>>) => ({
  contract: await upload(ps, await contractScanPdf(1), 'Contract-scan.pdf', 'application/pdf'),
  order: await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff'),
});

describe('OCR’s catch-up reads of long files', slow, () => {
  it('reads every page of each selected long file, one page per try, with Read with OCR', async () => {
    await using ps = await startOcr({
      settings: { languages: ['eng'], autoOcr: false },
      readDocuments: onePagePerTry,
    });
    const { contract, order } = await longFiles(ps);
    await ps.settle();

    await ps.plugin.startListAction('read-with-ocr', { documentIds: [contract, order] });
    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-documents', status: 'finished', failedItems: [] },
    ]);
    for (const [id, pages] of [
      [contract, 5],
      [order, 3],
    ] as const) {
      expect(await statusOf(ps, id)).toMatchObject({ status: 'done', pages, asked: true });
    }
    expect(await found(ps, 'Harrowgate')).toEqual([contract]);
    expect(await found(ps, '4471')).toEqual([order]);
  });

  it('reads every page of each long file not read yet, one page per try, with Read documents not read yet', async () => {
    await using ps = await startOcr({ enabled: false, readDocuments: onePagePerTry });
    const { contract, order } = await longFiles(ps);
    await ps.plugin.enable();

    await ps.plugin.pressCommand('read-not-read');
    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-documents', status: 'finished', failedItems: [] },
    ]);
    expect(await statusOf(ps, contract)).toMatchObject({ status: 'done', pages: 5 });
    expect(await statusOf(ps, order)).toMatchObject({ status: 'done', pages: 3 });
    expect(await found(ps, 'Bristol')).toEqual([contract]);
  });
});
