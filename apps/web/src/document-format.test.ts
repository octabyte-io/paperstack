import { describe, expect, it } from 'vitest';
import { formatSize, typeName } from './document-format';

describe('a file size for people', () => {
  it('reads like 512 B, 284 KB, 1.2 MB and 100 MB', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(284 * 1024)).toBe('284 KB');
    expect(formatSize(1.2 * 1024 * 1024)).toBe('1.2 MB');
    expect(formatSize(100 * 1024 * 1024)).toBe('100 MB');
  });

  it('steps up at 1024, keeps one decimal at most and drops a trailing .0', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(1023)).toBe('1023 B');
    expect(formatSize(1024)).toBe('1 KB');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(1_258_291)).toBe('1.2 MB');
    expect(formatSize(3 * 1024 ** 3)).toBe('3 GB');
    expect(formatSize(2.25 * 1024 ** 3)).toBe('2.3 GB');
  });

  it('moves up a unit when rounding reaches 1024', () => {
    expect(formatSize(1024 * 1024 - 1)).toBe('1 MB');
  });
});

describe('a friendly type name from a MIME type', () => {
  it('names PDF, Word, Excel, JPG image and PNG image files', () => {
    expect(typeName('application/pdf')).toBe('PDF');
    expect(
      typeName('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ).toBe('Word');
    expect(typeName('application/msword')).toBe('Word');
    expect(typeName('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe(
      'Excel',
    );
    expect(typeName('application/vnd.ms-excel')).toBe('Excel');
    expect(typeName('image/jpeg')).toBe('JPG image');
    expect(typeName('image/png')).toBe('PNG image');
  });

  it('calls everything else a File', () => {
    expect(typeName('application/octet-stream')).toBe('File');
    expect(typeName('text/plain')).toBe('File');
    expect(typeName('constructor')).toBe('File');
  });
});
