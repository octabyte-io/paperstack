import { describe, expect, it } from 'vitest';
import { canPreview, previewKind, previewTypes } from './preview-rule.js';

describe('the preview rule', () => {
  it.each(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'])(
    'previews %s',
    (mimeType) => {
      expect(canPreview(mimeType)).toBe(true);
    },
  );

  it.each([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/gif',
    'image/tiff',
    'image/svg+xml',
    'text/csv',
    'text/markdown',
    'text/html',
    'application/octet-stream',
    'text/plain; charset=utf-8',
    'APPLICATION/PDF',
    '',
  ])('has no preview for %j', (mimeType) => {
    expect(canPreview(mimeType)).toBe(false);
    expect(previewKind(mimeType)).toBeUndefined();
  });

  it.each([
    ['application/pdf', 'pdf'],
    ['image/jpeg', 'image'],
    ['image/png', 'image'],
    ['image/webp', 'image'],
    ['text/plain', 'text'],
  ])('draws %s as %s', (mimeType, kind) => {
    expect(previewKind(mimeType)).toBe(kind);
  });

  it('lists the five previewable types', () => {
    expect(previewTypes).toEqual([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'text/plain',
    ]);
  });
});
