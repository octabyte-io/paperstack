import { Readable } from 'node:stream';
import { orderTiff, textPdf } from '@paperstack/config/test-files';
import { describe, expect, it } from 'vitest';
import { checkFileType } from './file-type-check.js';
import { defaultAllowedTypes } from './known-types.js';

describe('checkFileType', () => {
  it('types files checked at the same moment each by its own bytes', async () => {
    const tiff = await orderTiff();
    const pdf = textPdf();
    const types = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 === 0
          ? checkFileType(Readable.from([tiff]), 'Order.tiff', defaultAllowedTypes)
          : checkFileType(Readable.from([pdf]), 'Typed invoice.pdf', defaultAllowedTypes),
      ),
    );
    expect(types.map(({ mimeType }) => mimeType)).toEqual(
      Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 'image/tiff' : 'application/pdf')),
    );
  });
});
