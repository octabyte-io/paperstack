// OCR's temp folders, on the SDK's test environment with the real `tesseract` and `vipsthumbnail`:
// each try downloads the version into a folder of its own, under one folder per plugin process,
// and nothing is left once the try ends; folders a crashed process left are cleared when the
// plugin's code loads, as a plugin process starts.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { brokenJpg, receiptPicture } from '@paperstack/config/test-files';
import { describe, expect, it, vi } from 'vitest';

import { callsOf, slow, startOcr, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';

await expectTesseract();

/** Where OCR keeps the temp folders of each plugin process, a folder per process id. */
const tempPlace = join(tmpdir(), 'paperstack-ocr');

/** The temp folders this process's tries have now. */
const tryFolders = async () =>
  readdir(join(tempPlace, String(process.pid))).catch(() => [] as string[]);

describe('OCR’s temp folders', slow, () => {
  it('downloads each try into a folder of its own, gone once the try is done', async () => {
    await using ps = await startOcr();
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    const seen = new Set<string>();

    const settled = ps.settle();
    // The page's try reads for a second or so after its download.
    await vi.waitFor(
      async () => {
        expect(callsOf(ps).filter((call) => call.includes('/download 200'))).toHaveLength(2);
        for (const folder of await tryFolders()) seen.add(folder);
        expect(seen.size).toBeGreaterThan(0);
      },
      { timeout: 30_000, interval: 1 },
    );
    await settled;

    expect(ps.jobRuns()).toMatchObject([{ status: 'finished' }]);
    expect(await tryFolders()).toEqual([]);
  });

  it('leaves no folder behind when a try fails', async () => {
    await using ps = await startOcr();
    await upload(ps, brokenJpg(), 'broken.jpg', 'image/jpeg');

    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ status: 'finished_with_failures', failedCount: 1 }]);
    expect(await tryFolders()).toEqual([]);
  });

  it('clears the folders of a crashed plugin process as its code loads, never a live one’s', async () => {
    const crashed = spawnSync(process.execPath, ['-e', '']).pid;
    const crashedTry = join(tempPlace, String(crashed), 'try-left');
    const liveTry = join(tempPlace, String(process.ppid), 'try-live');
    await mkdir(crashedTry, { recursive: true });
    await writeFile(join(crashedTry, 'version'), 'a scan');
    await mkdir(liveTry, { recursive: true });
    try {
      vi.resetModules();
      await import('./index.js');

      expect(existsSync(join(tempPlace, String(crashed)))).toBe(false);
      expect(existsSync(liveTry)).toBe(true);
    } finally {
      await rm(liveTry, { recursive: true, force: true });
    }
  });
});
