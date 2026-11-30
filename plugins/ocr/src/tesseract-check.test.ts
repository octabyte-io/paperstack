import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { expectTesseract } from '../testing/tesseract.js';
import { programPath } from './programs.js';

describe('the Tesseract check', () => {
  it('passes on this computer, which must have tesseract, its English data and vipsthumbnail', async () => {
    await expect(expectTesseract()).resolves.toBeUndefined();
  });

  it('names what to install when the programs are missing', async () => {
    await expect(expectTesseract(['/nowhere'])).rejects.toThrow(
      /tesseract, its English data and libvips' vipsthumbnail: install them \(apk add tesseract-ocr tesseract-ocr-data-eng vips-tools/,
    );
  });

  it('names what to install when only vipsthumbnail is missing', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'tesseract-'));
    try {
      await symlink(await programPath('tesseract'), join(folder, 'tesseract'));

      await expect(expectTesseract([folder])).rejects.toThrow(/install them/);
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});
