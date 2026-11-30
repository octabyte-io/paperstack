import { describe, expect, it } from 'vitest';
import { notPlainAt } from './plain-json.js';

describe('plain JSON', () => {
  it('takes text, finite numbers, true or false, null, lists and plain objects', () => {
    expect(
      notPlainAt({ a: ['x', 1, true, null, { b: Object.create(null) as object }] }, 'answer'),
    ).toBe(undefined);
  });

  it('names where a value stops being plain JSON', () => {
    expect(notPlainAt({ list: [1, { when: new Date() }] }, 'answer')).toBe('answer.list[1].when');
    expect(notPlainAt({ gone: undefined }, 'input')).toBe('input.gone');
    expect(notPlainAt(Number.NaN, 'answer')).toBe('answer');
  });
});
