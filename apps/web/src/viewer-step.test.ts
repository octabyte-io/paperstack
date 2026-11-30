import { describe, expect, it } from 'vitest';
import { viewerKey } from '@/viewer-step';

describe('the viewer’s previous/next keys', () => {
  const plain = {
    key: 'ArrowRight',
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
  };
  const middle = { buttons: true, typing: false, menuOpen: false, previous: true, next: true };

  it.each([
    ['ArrowLeft', 'previous'],
    ['ArrowRight', 'next'],
    ['ArrowUp', undefined],
    ['ArrowDown', undefined],
    ['PageDown', undefined],
    [' ', undefined],
    ['Escape', undefined],
  ] as const)('%s steps to %s', (key, step) => {
    expect(viewerKey({ ...plain, key }, middle)).toBe(step);
  });

  it.each(['ctrlKey', 'altKey', 'metaKey', 'shiftKey'] as const)(
    'leaves the arrows alone with %s held',
    (modifier) => {
      expect(viewerKey({ ...plain, key: 'ArrowLeft', [modifier]: true }, middle)).toBeUndefined();
      expect(viewerKey({ ...plain, [modifier]: true }, middle)).toBeUndefined();
    },
  );

  it.each([
    ['typing in a field', { typing: true }],
    ['a menu or picker is open', { menuOpen: true }],
    ['the buttons are hidden', { buttons: false }],
  ] as const)('does nothing while %s', (_, place) => {
    expect(viewerKey({ ...plain, key: 'ArrowLeft' }, { ...middle, ...place })).toBeUndefined();
    expect(viewerKey(plain, { ...middle, ...place })).toBeUndefined();
  });

  it('goes no further back at the first document, and on from it', () => {
    const first = { ...middle, previous: false };

    expect(viewerKey({ ...plain, key: 'ArrowLeft' }, first)).toBeUndefined();
    expect(viewerKey(plain, first)).toBe('next');
  });

  it('goes no further on at the true end, and back from it', () => {
    const last = { ...middle, next: false };

    expect(viewerKey(plain, last)).toBeUndefined();
    expect(viewerKey({ ...plain, key: 'ArrowLeft' }, last)).toBe('previous');
  });
});
