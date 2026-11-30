import { readFile } from 'node:fs/promises';
import { largeTextFile, textFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { type Look, lookAt } from '../testing/pictures.js';
import { startTestWorker, uploadAndLookAtThumbnail } from '../testing/test-worker.js';
import {
  openThumbnailQueue,
  runThumbnailJob,
  type ThumbnailQueue,
} from '../testing/thumbnail-queue.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

/** How many of the picture's pixels in rows `top` to `bottom` (not included) look black. */
function blackPixels(look: Look, top: number, bottom: number): number {
  let count = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < look.width; x++) if (look.colourAt(x, y) === 'black') count++;
  }
  return count;
}

/**
 * Expects a white portrait page in A4 shape fitting 200 x 200 (about 141 x 200), mostly white,
 * with dark text in its top part and nothing written in its bottom half.
 */
function expectTextPage(look: Look): void {
  expect(look.format).toBe('webp');
  expect(look.height).toBe(200);
  expect(look.width).toBeGreaterThanOrEqual(140);
  expect(look.width).toBeLessThanOrEqual(142);
  expect(blackPixels(look, 0, 50)).toBeGreaterThan(20);
  expect(blackPixels(look, 100, 200)).toBe(0);
  expect(blackPixels(look, 0, 200)).toBeLessThan((look.width * 200) / 10);
  expect(look.colourAt(look.width - 3, 3)).toBe('white');
  expect(look.colourAt(3, look.height - 3)).toBe('white');
}

describe('the worker makes a text thumbnail', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: ThumbnailQueue;

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage });
    queue = openThumbnailQueue(harness.queuePrefix);
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  it.each([
    ['Notes.txt', 'txt', 'text/plain'],
    ['Spending.csv', 'csv', 'text/csv'],
    ['Meeting.md', 'md', 'text/markdown'],
  ] as const)('draws the first lines of %s on a small white page', async (name, kind, type) => {
    expectTextPage(await uploadAndLookAtThumbnail(harness, name, textFile(kind), type));
  });

  it('reads only the first 64 KB of a large text file', async () => {
    const size = 20 * 1024 * 1024;
    const version = await addStoredVersion(harness, 'text/plain', largeTextFile(size));
    storage.unwatch();

    await runThumbnailJob(queue, version.versionId);

    expect(storage.bytesRead).toBeGreaterThanOrEqual(64 * 1024);
    expect(storage.bytesRead).toBeLessThan(1024 * 1024);
    const thumbnail = await readFile(`${harness.storageFolder}/${version.thumbnailKey}`);
    const look = await lookAt(thumbnail);
    expect(look.format).toBe('webp');
    expect(blackPixels(look, 0, 50)).toBeGreaterThan(20);
  });
});
