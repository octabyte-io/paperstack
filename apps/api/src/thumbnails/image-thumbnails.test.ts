import {
  sidewaysJpg,
  transparentPng,
  twoFrameGif,
  twoFrameWebp,
  twoPageTiff,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { startTestWorker, uploadAndLookAtThumbnail } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('the worker makes an image thumbnail', () => {
  let harness: Harness;
  let worker: RunningWorker;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const thumbnailOf = (name: string, picture: Buffer, type: string) =>
    uploadAndLookAtThumbnail(harness, name, picture, type);

  it('turns a sideways JPG upright, fitting 200 x 200 with its shape kept', async () => {
    const look = await thumbnailOf('Photo.jpg', await sidewaysJpg(), 'image/jpeg');

    expect(look.format).toBe('webp');
    expect(look.height).toBe(200);
    expect(look.width).toBeGreaterThanOrEqual(133);
    expect(look.width).toBeLessThanOrEqual(134);
    expect(look.colourAt(look.width - 5, 5)).toBe('red');
    expect(look.colourAt(5, 5)).toBe('blue');
    expect(look.colourAt(look.width - 5, look.height - 5)).toBe('blue');
  });

  it('fills a transparent PNG with white and never enlarges a small one', async () => {
    const look = await thumbnailOf('Clear.png', await transparentPng(), 'image/png');

    expect(look).toMatchObject({ format: 'webp', width: 120, height: 80 });
    expect(look.colourAt(60, 40)).toBe('white');
  });

  it('shows the first frame of an animated GIF', async () => {
    const look = await thumbnailOf('Moving.gif', await twoFrameGif(), 'image/gif');

    expect(look).toMatchObject({ format: 'webp', width: 200, height: 100 });
    expect(look.colourAt(100, 50)).toBe('red');
  });

  it('shows the first frame of an animated WebP', async () => {
    const look = await thumbnailOf('Moving.webp', await twoFrameWebp(), 'image/webp');

    expect(look).toMatchObject({ format: 'webp', width: 200, height: 100 });
    expect(look.colourAt(100, 50)).toBe('red');
  });

  it('shows the first page of a TIFF of two pages', async () => {
    const look = await thumbnailOf('Scan.tiff', await twoPageTiff(), 'image/tiff');

    expect(look).toMatchObject({ format: 'webp', width: 100, height: 200 });
    expect(look.colourAt(50, 100)).toBe('green');
  });
});
