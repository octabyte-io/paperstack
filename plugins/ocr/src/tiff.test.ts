// OCR reads every page of a TIFF (a fax, or a copier's multi-page scan) on the SDK's test
// environment, with the real `vipsheader`, `vips`, `vipsthumbnail` and `tesseract`. The programs OCR
// runs are watched as they run, so a test can check what each was given.
import type { SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { faxTiff, orderTiff, sidewaysOrderTiff, tooBigTiff } from '@paperstack/config/test-files';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { found, pagesOf, pluginTextsOf, slow, startOcr, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { readImageHeader } from './image-header.js';
import { pageKindOf } from './pages.js';

/** Every program OCR ran, as the path it ran and what it was given, oldest first. */
const ran = vi.hoisted(() => [] as { path: string; args: readonly string[] }[]);

vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (path: string, args: readonly string[], options: SpawnOptions) => {
      ran.push({ path, args });
      return real.spawn(path, args, options);
    },
  };
});

beforeEach(() => {
  ran.length = 0;
});

await expectTesseract();

/** The libvips programs run on a TIFF, by name, each with what it was given. */
const vipsRuns = () =>
  ran
    .filter(({ path }) => /\/vips(header)?$/.test(path))
    .map(({ path, args }) => ({ name: path.split('/').at(-1), path, args }));

describe('OCR reads every page of a TIFF', slow, () => {
  it('lists all 3 pages of Order.tiff, a fax, and finds it by "4471" on page 2', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await orderTiff(), 'Order.tiff', 'image/tiff');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      { job: 'read-text', items: ['1', '2', '3'], status: 'finished', failedItems: [] },
    ]);
    expect(await found(ps, '4471')).toEqual([id]);
    expect(await pagesOf(ps, id)).toMatchObject([
      { page: 1, text: '' },
      { page: 2, text: expect.stringContaining('Order 4471') as string },
      { page: 3, text: '' },
    ]);
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.text.trim()).toBe('Order 4471');
  });
});

describe('OCR reads a TIFF page by page', slow, () => {
  it('stretches a 204 x 98 DPI fax page back to its right shape before reading it', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await faxTiff(['order']), 'fax.tif', 'image/tiff');

    await ps.settle();

    expect(await found(ps, '4471')).toEqual([id]);
    const resize = vipsRuns().find(({ args }) => args[0] === 'resize');
    // Across as it is, down stretched by 204 / 98, about 2.08.
    expect(resize?.args).toEqual([
      'resize',
      expect.stringMatching(/\/version\[page=0\]$/) as string,
      expect.stringMatching(/\.v$/) as string,
      '1',
      '--vscale',
      expect.stringMatching(/^2\.08/) as string,
    ]);
  });

  it('draws a fax page the shape of the postcard it was', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ocr-fax-'));
    let drawn: Uint8Array | undefined;
    try {
      const file = join(folder, 'version');
      await writeFile(file, await faxTiff(['order']));
      drawn = await pageKindOf('image/tiff')?.drawPage(file, 1, AbortSignal.timeout(20_000));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    const { width, height } = readImageHeader(drawn ?? new Uint8Array());
    // The fax page is 1189 x 405; stretched down, it is a postcard's shape again (1748 x 1240).
    expect(width).toBe(1189);
    expect(width / height).toBeCloseTo(1748 / 1240, 1);
  });

  it('reads a single-page TIFF like a photo', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await faxTiff(['harrowgate']), 'scan.tif', 'image/tiff');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ items: ['1'], status: 'finished' }]);
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
  });

  it('reads a TIFF page with a rotation tag the right way up', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await sidewaysOrderTiff(), 'sideways.tif', 'image/tiff');

    await ps.settle();

    expect(await found(ps, '4471')).toEqual([id]);
  });

  it('refuses a page claiming over 100 megapixels before decoding it, and reads the others', async () => {
    await using ps = await startOcr();
    const id = await upload(ps, await tooBigTiff(), 'too-big.tif', 'image/tiff');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([
      {
        items: ['1', '2', '3'],
        status: 'finished_with_failures',
        doneCount: 2,
        failedItems: [{ item: '2', error: expect.stringMatching(/100 megapixels/) as string }],
      },
    ]);
    // Page 2's header was read, and nothing but its header.
    const page2 = vipsRuns().filter(({ args }) => args.some((arg) => arg.endsWith('[page=1]')));
    expect(page2).toEqual([
      { name: 'vipsheader', path: expect.any(String) as string, args: ['-a', page2[0]?.args[1]] },
    ]);
    expect(await pagesOf(ps, id)).toMatchObject([{ page: 1 }, { page: 3 }]);
    expect(await found(ps, 'Harrowgate')).toEqual([id]);
    expect(await found(ps, '4471')).toEqual([id]);
    const [handedIn] = await pluginTextsOf(ps, id);
    expect(handedIn?.text).toMatch(/Harrowgate[\s\S]*\n\n[\s\S]*Order 4471/);
  });
});

describe('OCR runs libvips on a TIFF safely', slow, () => {
  it('by a fixed path, with only the temp file it downloaded on the command line', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ocr-name-'));
    const marker = join(folder, 'ran');
    try {
      await using ps = await startOcr();
      const name = `fax $(touch ${marker}); touch ${marker}.tif`;
      const id = await upload(ps, await orderTiff(), name, 'image/tiff');

      await ps.settle();

      expect(await found(ps, '4471')).toEqual([id]);
      expect(existsSync(marker)).toBe(false);
      const runs = vipsRuns();
      expect(new Set(runs.map(({ name: program }) => program))).toEqual(
        new Set(['vipsheader', 'vips']),
      );
      for (const { path, args } of runs) {
        expect(path).toMatch(/^\/(usr\/bin|usr\/local\/bin|opt\/homebrew\/bin)\/vips(header)?$/);
        expect(args.join(' ')).not.toContain('fax');
        expect(args.join(' ')).not.toContain(marker);
      }
      // Every file named is one OCR made, in a try's own temp folder.
      const files = runs.flatMap(({ args }) => args.filter((arg) => arg.startsWith('/')));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        expect(file).toMatch(new RegExp(`^${join(tmpdir(), 'paperstack-ocr')}/\\d+/try-`));
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
