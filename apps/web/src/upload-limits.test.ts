import { describe, expect, it } from 'vitest';
import { allowedTypesPhrase, pickerAccept, uploadHint } from './upload-limits';

const MB = 1024 * 1024;

const pdf = { mimeType: 'application/pdf', extensions: ['pdf'] };
const jpg = { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'] };
const png = { mimeType: 'image/png', extensions: ['png'] };
const tiff = { mimeType: 'image/tiff', extensions: ['tiff', 'tif'] };
const markdown = { mimeType: 'text/markdown', extensions: ['md', 'markdown'] };

/** The api's default list: 20 types once aliases are folded. */
const defaultTypes = [
  pdf,
  jpg,
  png,
  { mimeType: 'image/gif', extensions: ['gif'] },
  { mimeType: 'image/webp', extensions: ['webp'] },
  tiff,
  { mimeType: 'image/heic', extensions: ['heic', 'heif'] },
  { mimeType: 'image/bmp', extensions: ['bmp'] },
  { mimeType: 'application/vnd.word', extensions: ['docx'] },
  { mimeType: 'application/vnd.excel', extensions: ['xlsx'] },
  { mimeType: 'application/vnd.powerpoint', extensions: ['pptx'] },
  { mimeType: 'application/msword', extensions: ['doc'] },
  { mimeType: 'application/vnd.ms-excel', extensions: ['xls'] },
  { mimeType: 'application/vnd.ms-powerpoint', extensions: ['ppt'] },
  { mimeType: 'application/vnd.oasis.text', extensions: ['odt'] },
  { mimeType: 'application/vnd.oasis.spreadsheet', extensions: ['ods'] },
  { mimeType: 'application/vnd.oasis.presentation', extensions: ['odp'] },
  { mimeType: 'text/plain', extensions: ['txt'] },
  { mimeType: 'text/csv', extensions: ['csv'] },
  markdown,
];

describe('the allowed types phrase', () => {
  it('names each type once in capitals, aliases folded, in the order the api gives', () => {
    expect(allowedTypesPhrase([pdf, jpg, tiff, markdown, png])).toBe('PDF, JPG, TIFF, MD, PNG');
  });

  it('names a lone type on its own', () => {
    expect(allowedTypesPhrase([pdf])).toBe('PDF');
  });
});

describe('the empty Documents page hint', () => {
  it('names the first 5 types, then how many more, then the size', () => {
    expect(uploadHint({ maxSizeBytes: 100 * MB, allowedTypes: defaultTypes })).toBe(
      'PDF, JPG, PNG, GIF, WEBP and 15 more · up to 100 MB',
    );
  });

  it('names all of up to 5 types', () => {
    expect(uploadHint({ maxSizeBytes: 100 * MB, allowedTypes: [pdf] })).toBe('PDF · up to 100 MB');
    expect(uploadHint({ maxSizeBytes: 5 * MB, allowedTypes: defaultTypes.slice(0, 5) })).toBe(
      'PDF, JPG, PNG, GIF, WEBP · up to 5 MB',
    );
  });

  it('says any file when every type is allowed', () => {
    expect(uploadHint({ maxSizeBytes: 100 * MB, allowedTypes: null })).toBe(
      'Any file · up to 100 MB',
    );
  });
});

describe("the file picker's accept list", () => {
  it('holds every allowed extension and MIME type', () => {
    expect(pickerAccept([pdf, jpg])).toBe('.pdf,application/pdf,.jpg,.jpeg,image/jpeg');
  });

  it('is unset when every type is allowed', () => {
    expect(pickerAccept(null)).toBeUndefined();
  });
});
