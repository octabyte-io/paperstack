import { twoPagePdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { expectPoppler } from '../testing/poppler.js';
import { startTestWorker, uploadAndLookAtThumbnail } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// Without Poppler this whole file fails, saying what to install; it is never skipped.
await expectPoppler();

describe('the worker makes a PDF thumbnail', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  it('shows page 1 of a two-page PDF, fitting 200 x 200 in its A4 shape', async () => {
    const look = await uploadAndLookAtThumbnail(
      harness,
      'Letter.pdf',
      twoPagePdf(),
      'application/pdf',
    );

    expect(look.format).toBe('webp');
    expect(look.height).toBe(200);
    expect(look.width).toBeGreaterThanOrEqual(140);
    expect(look.width).toBeLessThanOrEqual(142);
    expect(look.colourAt(Math.floor(look.width / 2), 100)).toBe('red');
    expect(look.colourAt(3, 3)).toBe('red');
    expect(look.colourAt(look.width - 3, look.height - 3)).toBe('red');
  });
});
