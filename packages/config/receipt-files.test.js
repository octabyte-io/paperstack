import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  brokenJpg,
  hugeHeaderJpg,
  receiptPicture,
  receiptSheetJpg,
  sidewaysReceiptJpg,
} from './test-files.js';

describe('the receipt samples', () => {
  it.each(/** @type {const} */ (['jpg', 'png']))(
    'checks in the receipt as a small %s about 600 pixels wide',
    async (format) => {
      const picture = await receiptPicture(format);

      expect(picture.length).toBeLessThan(20_000);
      expect(await sharp(picture).metadata()).toMatchObject({
        format: format === 'jpg' ? 'jpeg' : 'png',
        width: 600,
      });
    },
  );

  it('stores the sideways receipt turned, with an EXIF orientation that turns it upright', async () => {
    const upright = await sharp(await receiptPicture('jpg')).metadata();
    const sideways = await sharp(await sidewaysReceiptJpg()).metadata();

    expect(sideways).toMatchObject({
      format: 'jpeg',
      orientation: 6,
      width: upright.height,
      height: upright.width,
    });
  });

  it('starts the broken JPG like a JPG, but holds no picture', async () => {
    const broken = brokenJpg();

    expect([...broken.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    await expect(sharp(broken).toBuffer()).rejects.toThrow();
  });

  it('makes a small JPG whose header claims 20,000 x 20,000 pixels', async () => {
    const jpg = await hugeHeaderJpg();

    expect(jpg.length).toBeLessThan(2_000);
    expect(await sharp(jpg, { limitInputPixels: false }).metadata()).toMatchObject({
      format: 'jpeg',
      width: 20_000,
      height: 20_000,
    });
  });

  it('lays the receipt out 7 across in a sheet that OCR reads without shrinking it', async () => {
    const sheet = await receiptSheetJpg(9);

    expect(await sharp(sheet).metadata()).toMatchObject({
      format: 'jpeg',
      width: 3360,
      height: 3483,
    });
  });

  it('makes a sheet with fewer rows shorter, so two sheets never share their bytes', async () => {
    expect(await sharp(await receiptSheetJpg(8)).metadata()).toMatchObject({ height: 3096 });
  });
});
